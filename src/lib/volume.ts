// Le volume par objet, compté par la box : le réglage et les chiffres. Aucun accès au réseau ici, c'est le travail du collecteur.
import type { DatabaseSync } from 'node:sqlite';
import { appareils, lieux, noter, Refus, transaction } from './base.ts';
import { boiteLue } from './boites.ts';
import type { Branche, Secu } from './box.ts';
import { enfermer, estEnferme } from './coffre.ts';
import {
  comptable,
  fuseauValide,
  inhabituel,
  JOURS_HABITUDE,
  JOURS_MINIMUM,
  type JourVolume,
  taille,
} from './regles.ts';

const JOUR = 864e5;
/** `motDePasse` est tel que la base le garde, chiffré (coffre.ts) : seul le collecteur l'ouvre, et il ne part que vers la box. Il sert aussi de repère : un nouveau réglage n'a jamais le même.
 *  demarrage : quand la box s'est allumée. vuA, volumesA : dernière liste des appareils lue, dernières lectures de l'heure. empreinte : son certificat, retenu à la première connexion chiffrée. clair : accord pour s'en passer. */
export type Livebox = {
  /** Quelle box : voir boites.ts. Absent avant la 0.13.0, c'est une Livebox. */
  boite?: string;
  ip: string;
  motDePasse: string;
  fuseau: string;
  prochain: number;
  luA: number | null;
  erreur: string;
  clair?: boolean;
  empreinte?: string;
  demarrage?: number;
  vuA?: number;
  volumesA?: number;
  sansVolume?: boolean;
  sansSecu?: boolean;
  sansBranche?: boolean;
  secu?: Secu;
  connus?: string[];
  branche?: Branche;
};

export function lireLivebox(db: DatabaseSync, lieu: string): Livebox | null {
  const l = JSON.parse(
    (db.prepare('SELECT livebox FROM lieu WHERE id = ?').get(lieu) as { livebox: string } | undefined)?.livebox ?? '{}',
  );
  return 'ip' in l ? l : null;
}
/** Ne change que le réglage qui porte encore ce mot de passe : l'interface a pu en enregistrer un autre entre-temps. */
export const modifierLivebox = (db: DatabaseSync, lieu: string, motDePasse: string, plus: Partial<Livebox>) =>
  db
    .prepare("UPDATE lieu SET livebox = json_patch(livebox, ?) WHERE id = ? AND livebox ->> 'motDePasse' = ?")
    .run(JSON.stringify(plus), lieu, motDePasse);
/** Ce que l'interface peut savoir. Jamais le mot de passe. */
export function liveboxPublique(db: DatabaseSync, lieu: string) {
  const l = lireLivebox(db, lieu);
  return (
    l && {
      etat: !l.motDePasse
        ? ('arret' as const)
        : l.erreur
          ? ('erreur' as const)
          : l.luA
            ? ('active' as const)
            : ('essai' as const),
      boite: l.boite ?? 'livebox',
      luA: l.luA,
      erreur: l.erreur,
      volume: !l.sansVolume,
      secu: !l.sansSecu,
      branche: !l.sansBranche,
      enferme: estEnferme(l.motDePasse),
      chiffree: !!l.empreinte,
      demanderClair: l.erreur === EN_CLAIR,
    }
  );
}
export const EN_CLAIR = 'La box ne propose pas de connexion chiffrée. Rien n’a été envoyé.';
/** La box dit en ce moment si les appareils muets sont connectés. Passé 25 minutes, sa dernière réponse ne vaut plus rien. */
export function boxSuit(db: DatabaseSync, lieu: string, t = Date.now()) {
  const l = lireLivebox(db, lieu);
  return !!l?.motDePasse && t - (l.vuA ?? 0) < 25 * 60_000;
}
export const boxDe = (db: DatabaseSync, lieu: string) => appareils(db, lieu).find((a) => a.type === 'box');

/** L'interface enregistre seulement. Le collecteur essaie dans les secondes qui suivent. */
export function reglerLivebox(
  db: DatabaseSync,
  lieu: string,
  motDePasse: unknown,
  fuseau: unknown,
  clair = false,
  boite: unknown = 'livebox',
) {
  const ici = lieux(db).find((l) => l.id === lieu);
  if (!ici) throw new Refus('Ce lieu n’existe plus.');
  // Sans relais, la même adresse peut mener à la box d'une autre maison : le mot de passe ne doit pas y partir.
  if (ici.acces === 'agent')
    throw new Refus('Pour lire le volume, Vigie doit joindre la box directement. Ce lieu passe par un agent.');
  if (typeof motDePasse !== 'string' || !motDePasse || motDePasse.length > 200)
    throw new Refus('Écris le mot de passe de la box.');
  const laquelle = boiteLue(boite);
  if (!laquelle) throw new Refus('Vigie ne sait pas encore lire cette box.');
  const ip = boxDe(db, lieu)?.ip;
  if (!ip) throw new Refus('Donne d’abord l’adresse IP de la box dans sa fiche.');
  const avant = lireLivebox(db, lieu),
    l: Livebox = {
      boite: laquelle.id,
      ip,
      motDePasse: enfermer(motDePasse),
      fuseau: fuseauValide(fuseau),
      prochain: 0,
      luA: null,
      erreur: '',
      ...(clair && { clair }),
      ...(avant?.sansVolume && { sansVolume: true }),
      ...(avant?.sansSecu && { sansSecu: true }),
      ...(avant?.sansBranche && { sansBranche: true }),
    };
  db.prepare('UPDATE lieu SET livebox = ? WHERE id = ?').run(JSON.stringify(l), lieu);
}
/** Le mot de passe est effacé tout de suite. Les chiffres déjà notés restent. */
export function arreterLivebox(db: DatabaseSync, lieu: string, erreur = '') {
  const l = lireLivebox(db, lieu);
  if (l) modifierLivebox(db, lieu, l.motDePasse, { motDePasse: '', erreur, branche: null as never }); // null : json_patch retire la clé
}
/** Ce que Vigie a le droit de lire sur la box. Couper une lecture efface ce qu'elle avait donné, sauf le volume, qui a sa propre table. */
const LECTURES = new Map<unknown, [string, Record<string, null>]>([
  ['volume', ['sansVolume', {}]],
  ['secu', ['sansSecu', { secu: null, connus: null }]],
  ['branche', ['sansBranche', { branche: null }]],
]);
export function reglerLectures(db: DatabaseSync, lieu: string, quoi: unknown, actif: unknown) {
  if (!lireLivebox(db, lieu)) throw new Refus('Relie d’abord la box.');
  const [cle, oubli] = LECTURES.get(quoi) ?? [];
  if (!cle || typeof actif !== 'boolean') throw new Refus('Demande incomplète.');
  // volumesA à zéro : la prochaine lecture se fait tout de suite, pas dans une heure.
  db.prepare('UPDATE lieu SET livebox = json_patch(livebox, ?) WHERE id = ?').run(
    JSON.stringify({ [cle]: actif ? null : true, ...(!actif && oubli), ...(actif && { volumesA: 0, prochain: 0 }) }),
    lieu,
  );
}

const REDEMARRAGE = 5 * 60_000; // en dessous, c'est l'imprécision des horloges
/** `demarrage` : l'instant où la box s'est allumée. S'il avance, elle a redémarré. La première lecture sert de repère. */
export function noterDemarrage(db: DatabaseSync, lieu: string, lb: Livebox, demarrage: number) {
  transaction(db, () => {
    const ici = lireLivebox(db, lieu),
      box = boxDe(db, lieu);
    if (ici?.motDePasse !== lb.motDePasse || box?.ip !== lb.ip) return; // réglage changé pendant la lecture
    modifierLivebox(db, lieu, lb.motDePasse, { demarrage });
    if (ici.demarrage && demarrage - ici.demarrage > REDEMARRAGE)
      noter(db, {
        lieu,
        appareil: box.id,
        type: 'Connexion',
        vif: false,
        t: demarrage,
        titre: `{${box.id}} a redémarré`,
        brut: 'heure lue sur la box, à quelques minutes près\ncause inconnue : coupure de courant, mise à jour ou redémarrage à la main',
      });
  });
}

/** « 2026-12-25 », dans le fuseau du lieu. */
const jourLocal = (fuseau: string) => {
  const f = new Intl.DateTimeFormat('sv', { timeZone: fuseau, dateStyle: 'short' });
  return (ms: number) => f.format(ms);
};
const avant = (jour: string, n: number) => new Date(Date.parse(jour) - n * JOUR).toISOString().slice(0, 10);

type Ligne = { appareil: string; jour: string; envoye: number; recu: number; signale: number; premier: number };
const lignes = (db: DatabaseSync, depuis: string, appareil?: string) =>
  db
    .prepare(`SELECT appareil, jour, envoye, recu, signale,
  jour = (SELECT min(jour) FROM volume p WHERE p.appareil = v.appareil) AS premier FROM volume v WHERE jour >= ? ${appareil ? 'AND appareil = ?' : ''}`)
    .all(...(appareil ? [depuis, appareil] : [depuis])) as Ligne[];
/** La médiane des 30 jours d'avant : un pic ne la fausse pas. Le premier jour, compté en partie seulement, ne sert pas. */
function habitude(l: Ligne[], jour: string): JourVolume['habitude'] {
  const debut = avant(jour, JOURS_HABITUDE),
    complets = l.filter((x) => !x.premier && x.jour >= debut && x.jour < jour);
  const mediane = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1];
  return complets.length < JOURS_MINIMUM
    ? null
    : { envoye: mediane(complets.map((x) => x.envoye)), recu: mediane(complets.map((x) => x.recu)) };
}

/** Horodatage (en secondes) du dernier relevé compté. null : cet appareil n'est pas encore suivi. */
export const dernierReleve = (db: DatabaseSync, appareil: string) =>
  (db.prepare('SELECT max(dernier) AS d FROM volume WHERE appareil = ?').get(appareil) as { d: number | null }).d;
export type Releve = { t: number; envoye: number; recu: number }; // t en secondes, quantités en octets
/** Range les relevés par jour. `dernier` avance avec eux : relire la même période ne compte rien deux fois. */
export function noterVolume(
  db: DatabaseSync,
  a: { id: string; lieu: string },
  releves: Releve[],
  fuseau: string,
  t = Date.now(),
) {
  const jourDe = jourLocal(fuseau),
    poser = db.prepare(`INSERT INTO volume (appareil, jour, envoye, recu, dernier) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT DO UPDATE SET envoye = envoye + excluded.envoye, recu = recu + excluded.recu, dernier = max(dernier, excluded.dernier)`);
  let vu = dernierReleve(db, a.id);
  // On part de maintenant : ce qui précède date peut-être d'avant qu'on sache que c'est un objet.
  if (vu === null) {
    poser.run(a.id, jourDe(t), 0, 0, Math.floor(t / 1000));
    return;
  }
  const jours = new Map<string, Releve>();
  for (const r of [...releves].sort((x, y) => x.t - y.t)) {
    if (r.t <= vu) continue;
    vu = r.t;
    const j = jourDe(r.t * 1000),
      d = jours.get(j);
    jours.set(j, { t: r.t, envoye: (d?.envoye ?? 0) + r.envoye, recu: (d?.recu ?? 0) + r.recu });
  }
  for (const [j, d] of jours) {
    poser.run(a.id, j, Math.round(d.envoye), Math.round(d.recu), d.t);
    const l = lignes(db, avant(j, JOURS_HABITUDE), a.id),
      ici = l.find((x) => x.jour === j)!,
      h = habitude(l, j)?.envoye ?? null;
    if (ici.signale || !inhabituel(ici.envoye, h)) continue;
    db.prepare('UPDATE volume SET signale = 1 WHERE appareil = ? AND jour = ?').run(a.id, j);
    noter(db, {
      lieu: a.lieu,
      appareil: a.id,
      type: 'Volume',
      vif: true,
      t,
      titre: `{${a.id}} : ${taille(ici.envoye)} envoyés en une journée`,
      brut: `${new Intl.DateTimeFormat('fr', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(Date.parse(j))}, total au moment de l’alerte\nd’habitude, environ ${taille(h!)} par jour\nla box compte de façon approximative\nVigie ne voit ni le contenu ni la destination`,
    });
  }
}

/** Les 7 derniers jours de chaque objet compté, du plus ancien à aujourd'hui. */
export function volumes7j(db: DatabaseSync, t = Date.now()): Record<string, JourVolume[]> {
  const r: Record<string, JourVolume[]> = {};
  for (const lieu of lieux(db)) {
    const fuseau = lireLivebox(db, lieu.id)?.fuseau;
    if (!fuseau) continue;
    const jour = jourLocal(fuseau)(t),
      par = Map.groupBy(lignes(db, avant(jour, JOURS_HABITUDE + 7)), (l) => l.appareil);
    for (const a of appareils(db, lieu.id).filter(comptable)) {
      const l = par.get(a.id);
      if (l)
        r[a.id] = Array.from({ length: 7 }, (_, k) => {
          const j = avant(jour, 6 - k),
            x = l.find((y) => y.jour === j);
          return {
            jour: j,
            envoye: x?.envoye ?? null,
            recu: x?.recu ?? null,
            habitude: habitude(l, j),
            signale: !!x?.signale,
          };
        });
    }
  }
  return r;
}
export const purgerVolumes = (db: DatabaseSync, avantLe: number) =>
  db.prepare('DELETE FROM volume WHERE jour < ?').run(new Date(avantLe).toISOString().slice(0, 10));
