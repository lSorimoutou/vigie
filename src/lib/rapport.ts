// Le bilan d'un lieu sur 24 heures, 30 jours ou 6 mois, composé à partir de la base. Rien n'est mesuré ici, et rien n'est gardé.
// Aucun appareil personnel n'y figure, ni par son nom, ni dans un total. Aucune adresse MAC non plus.
import type { DatabaseSync } from 'node:sqlite';
import { agentsPublics } from './agents.ts';
import { estOuverte } from './alertes.ts';
import type { Resultat } from './analyse.ts';
import { appareils, lieux, lireReglage } from './base.ts';
import { lireConnexion } from './connexion.ts';
import { courrielPublic } from './courriel.ts';
import { aVerifier, verifiee } from './majs.ts';
import {
  type AppareilCalcule,
  calculer,
  censeRepondre,
  duree,
  ETATS,
  type Evenement,
  estMuet,
  estPersonnel,
  fuseauValide,
  mesurable,
  nommer,
  PERIODES,
  type Periode,
  SILENCE,
} from './regles.ts';
import { finies } from './taches.ts';
import { lireLivebox } from './volume.ts';

const JOUR = 864e5,
  MOIS = 30 * JOUR,
  RECENT = 7 * JOUR; // ce qui reste à faire se lit toujours sur un mois : une alerte de l'été dernier n'attend plus personne. Dans le résumé du jour, une semaine : sinon elle reviendrait trente matins de suite
const ABSENCE = 3 * 6e4; // une panne est notée après 3 minutes de silence : elles comptent dans sa durée
const CHIFFRES = [
  '',
  'Une chose',
  'Deux choses',
  'Trois choses',
  'Quatre choses',
  'Cinq choses',
  'Six choses',
  'Sept choses',
  'Huit choses',
  'Neuf choses',
  'Dix choses',
];

/** `page` et `id` : où mène le bouton « Voir ». Avec la page « carte », `id` est un appareil à montrer. */
export type AFaire = {
  titre: string;
  detail: string;
  page: 'carte' | 'analyse' | 'alertes' | 'reglages';
  id?: string;
};
export type Rapport = {
  lieu: string;
  date: string;
  periode: string;
  vide: boolean;
  /** `calme` : ni panne, ni alerte, ni surveillance arrêtée. `resume` : `etat`, puis le nombre de choses à faire. */
  calme: boolean;
  etat: string;
  resume: string;
  aFaire: AFaire[];
  chiffres: { n: number; nom: string }[];
  importants: { nom: string; etat: string; pannes: string }[];
  vitesse: string[];
  majAuto: { noms: string; detail: string; fait: boolean }[];
  limites: string[];
};

/** Chaque début avec la durée jusqu'à sa fin. null : pas encore finie, ou fin jamais vue. */
function paires(l: Evenement[], debut: (e: Evenement) => boolean, fin: (e: Evenement) => boolean) {
  const r: { e: Evenement; ms: number | null }[] = [];
  for (const e of l) {
    const d = r.at(-1);
    if (debut(e)) r.push({ e, ms: null });
    else if (fin(e) && d?.ms === null) d.ms = e.t - d.e.t;
  }
  return r;
}
export const compter = (n: number) => (n ? `${CHIFFRES[n] ?? `${n} choses`} à faire.` : 'Rien à faire.');
const fois = (n: number) => (n === 1 ? 'une fois' : `${n} fois`),
  citer = (noms: string[]) => noms.map((n) => `« ${n} »`).join(', ');
/** Un nom donné par le réseau peut contenir une adresse matérielle. */
const sansMac = (s: string) =>
  s.replace(/(?<![0-9a-z])(?:[0-9a-f]{2}[:-]?){5}[0-9a-f]{2}(?![0-9a-z])/gi, '(adresse masquée)');

export function lireRapport(
  db: DatabaseSync,
  lieu: string,
  t = Date.now(),
  periode: Periode = 'mois',
): { rapport: Rapport; html: string } | null {
  const l = lieux(db).find((x) => x.id === lieu);
  if (!l) return null;
  const tous = appareils(db, lieu),
    apps = calculer(tous).filter((a) => !estPersonnel(a)),
    par = new Map(apps.map((a) => [a.id, a])),
    objets = apps.filter(mesurable);
  const { ms, sur, en } = PERIODES[periode],
    depuis = t - ms;
  const lus = (
      db
        .prepare('SELECT * FROM evenement WHERE lieu = ? AND t >= ? ORDER BY t, id')
        .all(lieu, Math.min(depuis, t - MOIS)) as unknown as Evenement[]
    ).map((e) => ({ ...e, vif: !!e.vif })),
    evts = lus.filter((e) => e.t >= depuis),
    recents = lus.filter((e) => e.t >= t - MOIS);
  /** Les épisodes qui touchent la période, même commencés avant. `encore` : le dernier dure toujours. */
  const episodes = (debut: (e: Evenement) => boolean, fin: (e: Evenement) => boolean, encore: boolean) =>
    paires(lus, debut, fin).filter(
      (x, i, l) => x.e.t >= depuis || (x.ms === null ? encore && i === l.length - 1 : x.e.t + x.ms >= depuis),
    );
  // Le fuseau du navigateur, noté avec les autres réglages. Sans lui, une date peut être décalée d'un jour près de minuit.
  const timeZone = fuseauValide(
    JSON.parse(lireReglage(db, 'courriel') ?? '{}').fuseau || lireLivebox(db, lieu)?.fuseau,
  );
  const date = (x: number, annee = false) =>
    new Intl.DateTimeFormat('fr', {
      day: 'numeric',
      month: 'long',
      timeZone,
      ...(annee && { year: 'numeric' }),
    }).format(x);
  /** Le titre avec les noms actuels. null si un appareil personnel ou retiré y est cité. */
  const titrer = (e: Evenement) =>
    [e.appareil, ...Array.from(e.titre.matchAll(/\{([\w-]+)\}/g), (m) => m[1])].every((id) => !id || par.has(id))
      ? nommer(e.titre, (id) => par.get(id)!.nom)
      : null;

  const muette = t - Number(lireReglage(db, 'collecteur_vu') ?? 0) > SILENCE,
    fige = muette || !l.joignable;
  const enPanne = fige
    ? []
    : apps.filter((a) => a.etat === 'panne' && (a.important || apps.some((x) => x.important && x.cause === a.id)));
  const alertes = recents
      .filter(
        (e) =>
          estOuverte(e) &&
          e.t >= t - (periode === 'jour' ? RECENT : MOIS) &&
          (e.type === 'Honeypot' || e.type === 'Sécurité'),
      )
      .reverse(),
    pot = alertes.find((e) => e.type === 'Honeypot');

  const analyse = new Map(
    apps.map((a) => [
      a.id,
      finies(db, lieu, 'analyse', a.id, 10).find((x) => x.etat === 'fait')?.resultat as Resultat | null | undefined,
    ]),
  );

  // À faire, du plus pressé au moins pressé.
  const aFaire: AFaire[] = [];
  if (muette)
    aFaire.push({
      titre: 'Relancer la surveillance',
      detail: 'Plus rien n’est vérifié. Regarde les conteneurs de Vigie sur ton serveur.',
      page: 'carte',
    });
  for (const a of enPanne)
    aFaire.push({
      titre: `Remettre en marche « ${a.nom} »`,
      detail: 'Il ne répond plus. Demande à la famille s’il est bien branché et allumé.',
      page: 'carte',
      id: a.id,
    });
  // Sans dire qui : il peut s'agir d'un appareil personnel, et le rapport n'en parle jamais. Le détail est dans Vigie.
  if (pot)
    aFaire.push({
      titre: 'Regarder le contact avec le honeypot',
      detail: 'Un appareil a touché un faux service. Ouvre l’événement pour voir lequel, puis demande à la famille.',
      page: 'alertes',
      id: String(pot.id),
    });
  const vues = new Set<string>();
  for (const e of alertes)
    if (e.type === 'Sécurité') {
      const deLAnalyse = !!e.appareil && /nouveaux? services?/.test(e.titre);
      if (deLAnalyse && analyse.get(e.appareil!)?.services?.some((s) => s.nouveau && s.risque === 'revoir')) continue; // le point à revoir est plus bas, avec le geste à faire
      const titre = titrer(e),
        cle = titre ? (e.appareil ?? titre) : '';
      if (vues.has(cle)) continue; // la plus récente suffit pour un même appareil
      vues.add(cle);
      aFaire.push(
        titre
          ? {
              titre,
              detail: `Alerte de sécurité du ${date(e.t)}. Lis le détail, et demande à la famille si quelqu’un a changé un réglage.`,
              page: deLAnalyse ? 'analyse' : 'alertes',
              id: deLAnalyse ? e.appareil! : String(e.id),
            }
          : {
              titre: 'Regarder une alerte de sécurité',
              detail: 'Le détail est dans Vigie, page Alertes.',
              page: 'alertes',
              id: String(e.id),
            },
      );
    }
  const neufs = apps.filter((a) => a.nouveau);
  if (neufs.length > 3)
    aFaire.push({
      titre: `Reconnaître ${neufs.length} appareils`,
      detail: `Demande à la famille ce que c’est : ${neufs.map((a) => a.nom).join(', ')}.`,
      page: 'carte',
    });
  else
    for (const a of neufs)
      aFaire.push({
        titre: `Reconnaître « ${a.nom} »`,
        detail: 'Demande à la famille si quelqu’un a branché un nouvel objet.',
        page: 'carte',
        id: a.id,
      });
  let analyses = 0;
  for (const a of apps) {
    const r = analyse.get(a.id);
    if (r && mesurable(a)) analyses++;
    for (const s of r?.services ?? [])
      if (s.risque === 'revoir')
        aFaire.push({
          titre: `${a.nom} : ${s.nom}`,
          detail: s.faire ? s.faire[0].toUpperCase() + s.faire.slice(1) : 'Ouvre l’analyse pour voir quoi faire.',
          page: 'analyse',
          id: a.id,
        });
  }
  const envois = new Map(
    recents
      .filter((e) => e.type === 'Volume' && e.vif && e.appareil && e.t >= t - RECENT && titrer(e))
      .map((e) => [e.appareil!, e]),
  );
  for (const [id, e] of envois) {
    const quantite = /\} : (.+)$/.exec(e.titre)?.[1],
      habitude = /d’habitude, environ (.+) par jour/.exec(e.brut)?.[1];
    aFaire.push({
      titre: `Comprendre l’envoi de « ${par.get(id)!.nom} »`,
      detail: `${quantite ? `${quantite}${habitude ? `, contre ${habitude} d’habitude` : ''}. ` : ''}Demande si quelqu’un s’en est servi ce jour-là. Une mise à jour suffit parfois.`,
      page: 'carte',
      id,
    });
  }
  const mail = courrielPublic(db);
  if (!mail)
    aFaire.push({
      titre: 'Activer les alertes par e-mail',
      detail: 'Sans elles, tu n’apprends une panne qu’en ouvrant Vigie.',
      page: 'reglages',
      id: 'alertes',
    });
  else if (mail.erreur)
    aFaire.push({
      titre: 'Réparer l’envoi des e-mails d’alerte',
      detail: `Ils ne partent plus. ${mail.erreur}`,
      page: 'reglages',
      id: 'alertes',
    });
  const agents = agentsPublics(db).filter((a) => a.lieu === lieu);
  if (agents.some((a) => a.muet))
    aFaire.push({
      titre: 'Rallumer la machine de l’agent',
      detail: 'L’agent de la maison ne donne plus de nouvelles.',
      page: 'reglages',
      id: 'agents',
    });
  if (agents.some((a) => a.linux?.auto === false))
    aFaire.push({
      titre: 'Activer les mises à jour de sécurité de la machine de l’agent',
      detail: 'Son Linux ne se met pas à jour seul. La commande à taper est dans Vigie.',
      page: 'reglages',
      id: 'agents',
    });
  if (agents.some((a) => a.linux?.redemarrage))
    aFaire.push({
      titre: 'Redémarrer la machine de l’agent',
      detail: 'Une mise à jour l’attend pour finir. Choisis un moment où personne ne s’en sert.',
      page: 'reglages',
      id: 'agents',
    });
  if (agents.some((a) => a.maj === 'prete' || a.maj === 'manuelle'))
    aFaire.push({
      titre: 'Mettre à jour l’agent',
      detail: 'Une nouvelle version est prête. Elle attend ton accord.',
      page: 'reglages',
      id: 'agents',
    });
  const majs = objets.filter((a) => aVerifier(a, t));
  if (majs.length)
    aFaire.push({
      titre: `Vérifier les mises à jour de ${majs.length > 1 ? `${majs.length} objets` : `« ${majs[0].nom} »`}`,
      detail: 'Vigie prépare le message à envoyer à la famille, avec les étapes.',
      page: 'reglages',
      id: 'majs',
    });

  // Les pannes. Un appareil touché par la panne d'un autre n'a pas sa propre ligne au journal : il est cité dans celle de la cause.
  const siennes = new Map(
    apps.map((a) => [
      a.id,
      episodes(
        (e) => e.type === 'Panne' && e.appareil === a.id,
        (e) => e.type === 'Retour' && e.appareil === a.id,
        a.etat === 'panne',
      ),
    ]),
  );
  const pannesDe = (a: AppareilCalcule) => {
    const p = siennes.get(a.id)!,
      subies = evts.filter((e) => e.type === 'Panne' && e.appareil !== a.id && e.brut.includes(`{${a.id}}`)),
      durees = p.flatMap((x) => (x.ms === null ? [] : x.ms + ABSENCE));
    const ouverte = !fige && a.etat === 'panne' ? p.at(-1) : undefined,
      enCours =
        !fige && a.etat === 'panne'
          ? `En panne depuis ${ouverte?.ms === null ? `environ ${duree(t - ouverte.e.t + ABSENCE)}` : 'une durée inconnue'}`
          : '';
    const longue = durees.length ? duree(Math.max(...durees)) : '';
    const elles =
      p.length > (enCours ? 1 : 0)
        ? `${p.length === 1 ? 'Une' : p.length}${longue && (p.length === 1 ? `, de ${longue}` : `, dont une de ${longue}`)}`
        : '';
    const causes = [...new Set(subies.flatMap((e) => par.get(e.appareil ?? '')?.nom ?? []))];
    const autres = subies.length
      ? `${subies.length === 1 ? 'Une' : subies.length} à cause ${causes.length ? `de ${citer(causes)}` : 'd’un autre appareil'}`
      : '';
    const suivi =
      estMuet(a) && a.etat === 'silencieux' && censeRepondre(a)
        ? 'Non suivies : il ignore les tests de Vigie'
        : censeRepondre(a) && a.ip
          ? 'Aucune'
          : a.dort
            ? 'Non comptées : il s’endort souvent'
            : a.isole
              ? 'Non comptées : il est isolé'
              : a.nouveau
                ? 'Non comptées : il reste à reconnaître'
                : 'Non suivies : adresse IP inconnue';
    return [elles, autres, enCours].filter(Boolean).join('. ') || suivi;
  };
  const importants = apps
    .filter((a) => a.important && a.type !== 'internet')
    .map((a) => ({
      nom: a.nom,
      etat: !a.ip ? 'Non suivi' : fige ? `${ETATS[a.etat]}, dernier état connu` : ETATS[a.etat],
      pannes: pannesDe(a),
    }));

  // La vitesse : le dernier test, puis les périodes lentes notées par la surveillance.
  const c = lireConnexion(db, lieu),
    m = c.derniere,
    lenteurs = episodes(
      (e) => e.type === 'Connexion' && e.titre.startsWith('Connexion lente'),
      (e) => e.type === 'Connexion' && e.titre.startsWith('Connexion revenue'),
      true,
    );
  const vitesse = [
    m
      ? `${m.debit === null ? 'Débit non mesurable' : m.debitTexte}, ${m.latence} ms et ${m.pertes} % de pertes au test du ${date(m.t)}. ${c.titre}.`
      : 'Aucun test de connexion pour l’instant.',
  ];
  const lente = Math.max(0, ...lenteurs.map((x) => x.ms ?? 0));
  vitesse.push(
    lenteurs.length
      ? `Connexion lente ou instable ${fois(lenteurs.length)} ${en}${lente ? `, ${lenteurs.length > 1 ? 'au plus ' : ''}pendant ${duree(lente)}` : ''}.`
      : `Aucune lenteur notée ${en}.`,
  );
  // Les autres événements de connexion, par exemple une coupure d'Internet vue par un agent.
  const autres = evts
    .filter((e) => e.type === 'Connexion' && !/^Connexion (lente|revenue)/.test(e.titre))
    .flatMap((e) => {
      const x = titrer(e);
      return x ? `${x}, le ${date(e.t)}.` : [];
    });
  vitesse.push(...autres.slice(-3).reverse());
  if (m?.debit)
    vitesse.push(
      m.source === 'agent'
        ? 'Ce débit a été mesuré dans la maison, par l’agent.'
        : 'C’est le débit entre Vigie et la box, pas celui de la fibre.',
    );

  const majAuto = [...Map.groupBy(objets, verifiee)]
    .sort(([a], [b]) => (a && b ? b.localeCompare(a) : a ? -1 : 1))
    .map(([v, liste]) => ({
      noms: liste.map((a) => a.nom).join(', '),
      fait: !!v,
      detail: v
        ? `Vérifiées le ${new Intl.DateTimeFormat('fr', { dateStyle: 'long', timeZone: 'UTC' }).format(Date.parse(v))}.`
        : 'Pas encore vérifiées.',
    }));

  const limites: string[] = [],
    relais = l.acces === 'relais',
    debut = Math.min(t, ...tous.filter((a) => a.type === 'internet').map((a) => a.vu));
  if (!l.joignable) limites.push('La maison est injoignable en ce moment. Les états sont les derniers connus.');
  const absences = episodes(
    (e) => e.type === 'Lieu injoignable',
    (e) => e.type === 'Retour' && !e.appareil,
    !l.joignable,
  );
  const absent = absences.reduce(
    (s, x, i) => s + (x.ms ?? (i === absences.length - 1 && !l.joignable ? t - x.e.t : 0)),
    0,
  );
  if (absences.length)
    limites.push(
      `La maison a été injoignable ${fois(absences.length)}${absent ? `, ${duree(absent)} en tout` : ''}. ${relais ? 'C’est normal si la maison passe par un relais VPN qui s’éteint.' : 'La machine de l’agent était éteinte, ou Internet coupé.'} Une panne survenue à ce moment-là a pu passer inaperçue.`,
    );
  const arrets = evts.flatMap((e) =>
    e.type === 'Surveillance' ? (/^arrêtée pendant environ (.+)$/m.exec(e.brut)?.[1] ?? []) : [],
  );
  if (arrets.length)
    limites.push(
      `La surveillance s’est arrêtée ${fois(arrets.length)} (${arrets.slice(-3).join(', ')}). Rien n’a été vérifié pendant ce temps.`,
    );
  if (t - debut < ms) limites.push(`Vigie suit cette maison depuis le ${date(debut)}. Avant, elle ne sait rien.`);
  if (objets.length > analyses)
    limites.push(
      analyses
        ? `${objets.length - analyses} objet${objets.length - analyses > 1 ? 's n’ont' : ' n’a'} jamais été analysé${objets.length - analyses > 1 ? 's' : ''} : leurs points faibles sont inconnus.`
        : 'Aucun objet n’a été analysé : leurs points faibles sont inconnus.',
    );
  const lb = lireLivebox(db, lieu);
  if (!lb?.motDePasse || lb.erreur)
    limites.push(
      'Ce que chaque objet envoie n’est pas compté en ce moment : la box n’est pas reliée, ou ne répond pas.',
    );
  limites.push('Vigie ne lit pas la version des objets. Les dates de mise à jour sont celles que tu as notées.');

  const vide = !l.vuA && !l.inventorie,
    n = aFaire.length,
    un = enPanne.length === 1;
  const etat = muette
    ? 'La surveillance est arrêtée.'
    : !l.joignable
      ? 'La maison est injoignable en ce moment.'
      : enPanne.length
        ? `${un ? 'Un appareil est' : `${enPanne.length} appareils sont`} en panne.`
        : alertes.length
          ? 'La maison répond, mais une alerte de sécurité est à regarder.'
          : 'La maison va bien.';
  const compte = (n: number, un: string, des: string) => ({ n, nom: n > 1 ? des : un });
  const chiffres = [
    compte([...siennes.values()].flat().length, 'panne', 'pannes'),
    compte(
      evts.filter((e) => e.type === 'Nouvel appareil' && par.has(e.appareil ?? '')).length,
      'nouvel appareil',
      'nouveaux appareils',
    ),
    compte(
      evts.filter((e) => e.vif && (e.type === 'Honeypot' || e.type === 'Sécurité')).length,
      'alerte de sécurité',
      'alertes de sécurité',
    ),
  ];
  const brut: Rapport = {
    lieu: l.nom,
    date: date(t, true),
    periode: sur,
    vide,
    calme: !muette && l.joignable && !enPanne.length && !alertes.length,
    etat,
    resume: vide ? 'Rien à résumer pour l’instant.' : `${etat} ${compter(n)}`,
    chiffres,
    aFaire,
    importants,
    vitesse,
    majAuto,
    limites,
  };
  const rapport = JSON.parse(JSON.stringify(brut), (cle, v) =>
    typeof v === 'string' && cle !== 'id' ? sansMac(v) : v,
  ) as Rapport;
  return { rapport, html: rapportHtml(rapport) };
}

const SIGNES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Gabarit HTML : tout ce qui est inséré est échappé, sauf un morceau déjà fait par ce même gabarit. */
class Html {
  s: string;
  constructor(s: string) {
    this.s = s;
  }
}
const h = (m: TemplateStringsArray, ...v: (string | Html | Html[])[]) =>
  new Html(
    m.reduce((s, x, i) => {
      const y = v[i - 1];
      return (
        s +
        (typeof y === 'string'
          ? y.replace(/[&<>"']/g, (c) => SIGNES[c])
          : [y]
              .flat()
              .map((z) => z.s)
              .join('')) +
        x
      );
    }),
  );

const STYLE =
  new Html(`:root{color-scheme:light;--fond:#e9e9e7;--panneau:#f6f6f4;--encre:#232322;--encre2:#5b5b57;--trait:#d8d8d4}
@media screen and (prefers-color-scheme:dark){:root{color-scheme:dark;--fond:#1b1b1a;--panneau:#272726;--encre:#ececea;--encre2:#aaaaa5;--trait:#3b3b39}}
*{box-sizing:border-box}body{margin:0;background:var(--fond);color:var(--encre);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;overflow-wrap:anywhere}
main{max-width:800px;margin:0 auto;padding:32px 18px 56px}h1{font-size:26px;line-height:1.2;margin:0 0 6px;letter-spacing:-.02em}h2{font-size:17px;margin:28px 0 10px}
p{margin:0}p+p{margin-top:8px}.doux,small{color:var(--encre2)}small{display:block;font-size:13px}.bloc{margin:0;background:var(--panneau);border:1px solid var(--trait);border-radius:14px;padding:14px 18px}
ol.bloc,ul.bloc{padding-left:38px}li+li{margin-top:12px}table{width:100%;border-collapse:collapse}th,td{text-align:left;vertical-align:top;padding:9px 12px 9px 0;font-weight:400}thead th{font-size:13px;color:var(--encre2)}tbody tr{border-top:1px solid var(--trait)}tbody th{font-weight:600}
@media print{:root{--fond:#fff;--panneau:#fff}body{font-size:12px}main{padding:0;max-width:none}li,tr{break-inside:avoid}h2{break-after:avoid}}`);

/** Un fichier qui se suffit : ni script, ni image, ni lien. La règle CSP l'impose aussi au navigateur. */
export function rapportHtml(r: Rapport): string {
  const suite = r.vide
    ? h`<p class="bloc">Vigie n’a encore rien vu de cette maison.</p>`
    : h`<h2>À faire, dans l’ordre</h2>
${r.aFaire.length ? h`<ol class="bloc">${r.aFaire.map((x) => h`<li><b>${x.titre}</b><small>${x.detail}</small></li>`)}</ol>` : h`<p class="bloc">Rien à faire.</p>`}
<h2>État sur ${r.periode}</h2>
<p class="bloc">${r.chiffres.map((x) => `${x.n} ${x.nom}`).join(', ')}.</p>
${r.importants.length ? h`<div class="bloc"><table><thead><tr><th scope="col">Appareil important</th><th scope="col">En ce moment</th><th scope="col">Pannes</th></tr></thead><tbody>${r.importants.map((x) => h`<tr><th scope="row">${x.nom}</th><td>${x.etat}</td><td>${x.pannes}</td></tr>`)}</tbody></table></div>` : h`<p class="bloc">Aucun appareil n’est marqué « Important ».</p>`}
<h2>Vitesse</h2><div class="bloc">${r.vitesse.map((x) => h`<p>${x}</p>`)}</div>
<h2>Mises à jour automatiques</h2>
${r.majAuto.length ? h`<ul class="bloc">${r.majAuto.map((x) => h`<li><b>${x.noms}</b><small>${x.detail}</small></li>`)}</ul>` : h`<p class="bloc">Aucun objet à suivre pour l’instant.</p>`}
<h2>Ce que ce rapport ne sait pas</h2><ul class="bloc">${r.limites.map((x) => h`<li>${x}</li>`)}</ul>`;
  return h`<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Vigie, rapport du ${r.date}</title><style>${STYLE}</style></head>
<body><main><h1>${r.resume}</h1><p class="doux">Bilan de « ${r.lieu} », ${r.date}.</p>
${suite}
<p class="doux" style="margin-top:28px">Les appareils personnels ne figurent pas dans les rapports.</p></main></body></html>
`.s;
}
