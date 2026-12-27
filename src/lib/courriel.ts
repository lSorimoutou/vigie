// Les e-mails d'alerte. Le mot de passe d'envoi reste ici, côté serveur : etatComplet() ne le renvoie jamais.
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createTransport } from 'nodemailer';
import { NIVEAUX } from './alertes.ts';
import {
  type AppareilBase,
  appareils,
  DELAI_INJOIGNABLE,
  ecrireReglage,
  lieux,
  lireReglage,
  Refus,
  transaction,
} from './base.ts';
import { enfermer, sortir } from './coffre.ts';
import { montrable } from './journal.ts';
import { type Carte, type Dessin, ESSAI, enHtml, enTexte, sansAdresse, type Ton } from './lettre.ts';
import {
  derriere,
  type Evenement,
  estPersonnel,
  fuseauValide,
  mesurable,
  nommer,
  TYPES,
  type TypeEvenement,
} from './regles.ts';

/** `motDePasse` est chiffré dans la base (coffre.ts), et ouvert juste avant un envoi. */
export type Compte = {
  serveur: string;
  port: 465 | 587;
  utilisateur: string;
  motDePasse: string;
  vers: string;
  fuseau: string;
};
export type Envoi = (c: Compte, m: { sujet: string; texte: string; html: string }) => Promise<unknown>;

export const smtp: Envoi = (c, m) =>
  createTransport({
    host: c.serveur,
    port: c.port,
    secure: c.port === 465,
    requireTLS: true, // jamais de mot de passe en clair sur le réseau
    auth: { user: c.utilisateur, pass: c.motDePasse },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  }).sendMail({
    from: { name: 'Vigie', address: c.utilisateur },
    to: c.vers,
    subject: m.sujet,
    text: m.texte,
    html: m.html,
    // Joint au message : la messagerie n'a rien à demander à Internet.
    attachments: [...m.html.matchAll(/"cid:(\w+)"/g)].map(([, n]) => ({
      path: join(process.cwd(), 'public/courriel', `${n}.png`),
      cid: n,
      contentDisposition: 'inline' as const,
    })),
  });

export const lireCompte = (db: DatabaseSync) => {
  const v = lireReglage(db, 'courriel');
  return v ? (JSON.parse(v) as Compte) : null;
};
export const oublier = (db: DatabaseSync, ...cles: string[]) => {
  for (const c of cles) db.prepare('DELETE FROM reglage WHERE cle = ?').run(c);
};

/** Les rapports par e-mail, coupés au départ. `heure` : celle de la personne. L'envoi est dans envois.ts. */
export type Rapports = { jour: boolean; semestre: boolean; heure: number };
export const lireRapports = (db: DatabaseSync): Rapports => ({
  jour: false,
  semestre: false,
  heure: 8,
  ...(JSON.parse(lireReglage(db, 'rapports') ?? '{}') as Partial<Rapports>),
});

/** Ce que l'interface peut savoir. Jamais le mot de passe. */
export function courrielPublic(db: DatabaseSync) {
  const c = lireCompte(db);
  return (
    c && {
      serveur: c.serveur,
      port: c.port,
      utilisateur: c.utilisateur,
      vers: c.vers,
      rapports: lireRapports(db),
      erreur: lireReglage(db, 'mail_erreur') ?? '',
    }
  );
}

export const expliquer = (e: unknown) => {
  const code = (e as { code?: string })?.code ?? '';
  if (code === 'COFFRE')
    return 'Vigie ne peut plus lire le mot de passe d’envoi : la clé du serveur a changé. Redonne-le.';
  if (code === 'EAUTH') return 'Adresse ou mot de passe refusé. Avec Gmail, il faut un mot de passe d’application.';
  if (['ECONNECTION', 'ETIMEDOUT', 'EDNS', 'ESOCKET', 'ETLS'].includes(code))
    return 'Impossible de joindre le serveur d’envoi en connexion chiffrée. Vérifie son nom et le port.';
  return 'Le serveur d’envoi a refusé le message.';
};

/** Un e-mail d'essai part d'abord : on n'enregistre que des réglages qui marchent. */
export async function reglerCourriel(db: DatabaseSync, d: Record<string, unknown>, envoi: Envoi = smtp) {
  const t = (v: unknown) => (typeof v === 'string' ? v.trim() : ''),
    avant = lireCompte(db);
  const serveur = t(d.serveur).toLowerCase(),
    utilisateur = t(d.utilisateur),
    vers = t(d.vers) || utilisateur,
    port = Number(d.port);
  if (![utilisateur, vers].every((x) => /^[^\s@<>,;"]+@[^\s@<>,;"]+$/.test(x) && x.length <= 200))
    throw new Refus('Écris une adresse e-mail complète.');
  if (!/^[a-z0-9.-]{1,200}$/.test(serveur))
    throw new Refus('Écris le nom du serveur d’envoi, par exemple smtp.gmail.com.');
  if (port !== 465 && port !== 587) throw new Refus('Le port doit être 465 ou 587.');
  // Google affiche le mot de passe d'application en quatre groupes : les espaces n'en font pas partie.
  let motDePasse = serveur === 'smtp.gmail.com' ? t(d.motDePasse).replace(/\s/g, '') : t(d.motDePasse);
  // Le mot de passe déjà enregistré ne part jamais vers un autre serveur, ni pour un autre compte.
  if (!motDePasse && avant?.serveur === serveur && avant.utilisateur === utilisateur)
    motDePasse = sortir(avant.motDePasse) ?? '';
  if (!motDePasse) throw new Refus('Écris le mot de passe d’envoi.');
  const c: Compte = { serveur, port, utilisateur, motDePasse, vers, fuseau: fuseauValide(t(d.fuseau)) };
  try {
    await envoi(c, ESSAI);
  } catch (e) {
    throw new Refus(expliquer(e));
  }
  transaction(db, () => {
    ecrireReglage(db, 'courriel', JSON.stringify({ ...c, motDePasse: enfermer(motDePasse) }));
    oublier(db, 'mail_erreur', 'mail_pause');
  });
}
/** Le mot de passe est effacé. Les choix restent pour la prochaine fois, sans rattraper les rapports manqués. */
export const arreterCourriel = (db: DatabaseSync) =>
  transaction(db, () => {
    oublier(db, 'courriel', 'mail_erreur', 'mail_pause', 'rapport_jour', 'rapport_semestre');
    db.exec('UPDATE evenement SET mail = 0 WHERE mail = 1');
  });

const SANS_DETAIL = ['Nouvel appareil', 'Sécurité', 'Honeypot']; // leur détail peut porter une adresse ou un résultat d'analyse
const MAX_CITES = 10,
  RETOUR = 'Un autre message partira à son retour.';
/** Ce qui s'arrête avec un appareil en panne. Jamais un appareil personnel, ni un inconnu, qui peut se révéler être un téléphone. */
function consequences(
  apps: AppareilBase[],
  a: AppareilBase,
): Pick<Carte, 'effet' | 'suite' | 'reste' | 'conseil' | 'fin'> {
  const suite = derriere(apps, a.id).filter((x) => mesurable(x) && (x.etat !== 'ligne' || x.echecs > 0));
  return {
    effet: a.type === 'inconnu' ? '' : TYPES[a.type].effet,
    suite: suite.slice(0, MAX_CITES).map((x) => ({ nom: x.nom, effet: TYPES[x.type].effet })),
    reste: Math.max(0, suite.length - MAX_CITES),
    conseil: ['box', 'repeteur', 'pont'].includes(a.type)
      ? { mot: 'À essayer', texte: 'demande à quelqu’un de le débrancher dix secondes, puis de le rebrancher.' }
      : null,
    fin: RETOUR,
  };
}
/** D'Internet jusqu'à l'appareil, quatre points au plus. Un relais personnel ou inconnu n'est pas cité. */
function chemin(apps: Map<string, AppareilBase>, a: AppareilBase): string[] {
  const l = [a.nom],
    vus = new Set([a.id]);
  for (let x = apps.get(a.parent ?? ''); x && !vus.has(x.id); x = apps.get(x.parent ?? '')) {
    vus.add(x.id);
    if (x.type !== 'inconnu' && !estPersonnel(x)) l.unshift(x.nom);
  }
  return l.length > 4 ? [l[0], ...l.slice(-3)] : l;
}
/** La couleur suit le niveau. L'arrivée d'un appareil reste bleue tant qu'elle n'a rien d'inquiétant. */
const tonDe = (e: Evenement): Ton =>
  e.type === 'Retour' ? 'retour' : e.niveau >= 2 ? 'alerte' : e.type === 'Nouvel appareil' ? 'neuf' : 'note';
const DESSIN: Partial<Record<TypeEvenement, Dessin>> = {
  Panne: 'panne',
  'Lieu injoignable': 'panne',
  Retour: 'retour',
  'Nouvel appareil': 'neuf',
  Honeypot: 'securite',
  Sécurité: 'securite',
};
/** « {id} : en panne » devient une phrase. Avant de poser les noms, qui viennent du réseau. */
const phrase = (t: string) =>
  t.replace(/ : (en panne|de retour)$/, ' est $1').replace(/^Nouvel appareil : (.+)$/, '$1 vient d’arriver');
const CONSEILS: Partial<Record<TypeEvenement, string>> = {
  'Nouvel appareil':
    'ouvre Vigie et donne-lui un nom si tu le reconnais. Sinon, demande à la famille, puis change la clé du Wi-Fi si personne ne sait.',
  'Lieu injoignable':
    'demande si Internet marche à la maison. Si oui, regarde le relais VPN s’il y en a un, puis le serveur de Vigie.',
  Sécurité: 'lis le détail dans Vigie, page Alertes, avant de toucher à quoi que ce soit.',
  Honeypot: 'si ce n’est pas un essai, trouve cet appareil. Personne n’a de raison d’y toucher.',
};
let enCours = false; // le tour de surveillance et le honeypot peuvent demander en même temps
export async function envoyerAlertes(db: DatabaseSync, envoi: Envoi = smtp, t = Date.now()) {
  if (enCours) return;
  enCours = true;
  try {
    await envoyer(db, envoi, t);
  } finally {
    enCours = false;
  }
}
const PAUSE = 10 * 60_000; // après un échec : insister chaque minute ferait bloquer le compte
export const enPause = (db: DatabaseSync, t: number) => t < Number(lireReglage(db, 'mail_pause') ?? 0);
export async function poster(c: Compte, m: Parameters<Envoi>[1], envoi: Envoi) {
  const motDePasse = sortir(c.motDePasse ?? '');
  if (motDePasse === null) throw { code: 'COFFRE' };
  await envoi({ ...c, motDePasse }, m);
}
/** Un envoi automatique. Un échec se voit dans l'application, et fait attendre le suivant. */
export async function tenter(db: DatabaseSync, t: number, f: () => Promise<void>) {
  try {
    await f();
    oublier(db, 'mail_erreur', 'mail_pause');
  } catch (e) {
    console.error('[courriel]', (e as Error)?.message);
    transaction(db, () => {
      ecrireReglage(db, 'mail_erreur', expliquer(e));
      ecrireReglage(db, 'mail_pause', String(t + PAUSE));
    });
  }
}
/** Un seul e-mail pour tout ce qui attend. En cas d'échec, rien n'est perdu : on réessaie plus tard. */
async function envoyer(db: DatabaseSync, envoi: Envoi, t: number) {
  const c = lireCompte(db);
  if (!c || enPause(db, t)) return;
  const attente = db
    .prepare(`SELECT e.*, r.nom AS nomRegle, coalesce(r.actif AND r.mail, e.regle = '') AS part FROM evenement e LEFT JOIN regle r ON r.id = e.regle
    WHERE e.mail = 1 AND NOT (e.type = 'Lieu injoignable' AND e.t > ?) ORDER BY e.niveau DESC, e.t, e.id`)
    .all(t - DELAI_INJOIGNABLE) as unknown as (Evenement & { nomRegle: string | null; part: number })[];
  const apps = new Map(appareils(db).map((a) => [a.id, a])),
    app = (e: Evenement) => (e.appareil ? apps.get(e.appareil) : undefined);
  // Une règle coupée ou supprimée, ou un appareil devenu personnel depuis : traité, sans partir.
  const part = (e: (typeof attente)[number]) => !!e.part && montrable(e, app(e)),
    evts = attente.filter(part);
  const traiter = (l: Evenement[]) => {
    for (const e of l) db.prepare('UPDATE evenement SET mail = 0 WHERE id = ?').run(e.id);
  };
  if (evts.length < attente.length) transaction(db, () => traiter(attente.filter((e) => !part(e))));
  if (!evts.length) return;
  const noms = new Map(lieux(db).map((l) => [l.id, l.nom]));
  const nom = (id: string) => apps.get(id)?.nom ?? 'Appareil retiré';
  const quand = (e: Evenement) => {
    // pas d'heure pour un appareil personnel
    const a = app(e);
    return new Intl.DateTimeFormat('fr', {
      day: 'numeric',
      month: 'long',
      timeZone: c.fuseau,
      ...(a && estPersonnel(a) ? {} : { hour: '2-digit', minute: '2-digit' }),
    }).format(e.t);
  };
  // Le détail d'un nouvel appareil contient son adresse : il reste dans Vigie.
  const carte = (e: (typeof attente)[number]): Carte => {
    const a = app(e),
      lieu = noms.get(e.lieu) ?? '',
      panne = e.type === 'Panne',
      c = CONSEILS[e.type];
    return {
      ton: tonDe(e),
      niveau: e.type === 'Retour' ? '' : NIVEAUX[e.niveau].nom,
      regle: e.type === 'Retour' ? '' : (e.nomRegle ?? ''),
      image: DESSIN[e.type] ?? null,
      titre: nommer(phrase(e.titre), nom),
      lieu,
      quand: quand(e),
      // La liste brute des touchés peut citer un téléphone : elle est remplacée par les conséquences.
      faits: SANS_DETAIL.includes(e.type)
        ? []
        : nommer(e.brut, nom)
            .split('\n')
            .filter((l) => !panne || !l.startsWith('touchés : ')),
      effet: '',
      suite: [],
      reste: 0,
      conseil: c ? { mot: 'À faire', texte: c } : null,
      fin: e.type === 'Lieu injoignable' ? RETOUR : '',
      fil:
        a && (panne || e.type === 'Retour' || e.type === 'Nouvel appareil')
          ? chemin(apps, a)
          : !a && (e.type === 'Retour' || e.type === 'Lieu injoignable')
            ? ['Vigie', lieu]
            : [],
      ...(panne && a ? consequences([...apps.values()], a) : {}),
    };
  };
  const cartes = evts.map(carte),
    texte = cartes.map(enTexte).join('\n\n----\n\n');
  await tenter(db, t, async () => {
    await poster(
      c,
      {
        sujet: `${evts[0].niveau >= 3 ? `${NIVEAUX[evts[0].niveau].nom} : ` : ''}${cartes.length === 1 ? sansAdresse(cartes[0].titre) : `${cartes.length} alertes`}`,
        texte: sansAdresse(`${texte}\n\nLe détail est dans le journal de Vigie.`),
        html: enHtml(cartes),
      },
      envoi,
    );
    transaction(db, () => traiter(evts));
  });
}
