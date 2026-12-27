// La page Journaux : la recherche sur tout l'historique, page par page, et l'export. Lecture seule.
import type { DatabaseSync } from 'node:sqlite';
import { estAlerte, NIVEAUX, SQL_ALERTE, SQL_OUVERTE, STATUTS } from './alertes.ts';
import { appareils, jour, lieux, Refus } from './base.ts';
import { type Appareil, type Evenement, estPersonnel, filtrer, fuseauValide, nommer } from './regles.ts';

const PAGE = 100,
  FILE = 300; // les alertes à traiter se lisent d'un coup, les plus graves en premier
/** `fin` : la place de la dernière ligne rendue. `encore` : il reste des lignes après elle. */
export type PageJournal = { evts: Evenement[]; fin: string | null; encore: boolean };

/** Pour un appareil personnel : sa première apparition et les alertes de sécurité. Rien qui dise quand il est là. */
export const montrable = (e: Pick<Evenement, 'type'>, a: Appareil | undefined) =>
  !a || !estPersonnel(a) || ['Nouvel appareil', 'Sécurité', 'Honeypot'].includes(e.type);
/** Une panne cite les appareils touchés, avec son heure : les appareils personnels n'ont rien à y faire. */
const sansPersonnels = (brut: string, apps: Map<string, Appareil>) =>
  brut
    .split('\n')
    .flatMap((l) => {
      if (!l.startsWith('touchés : ')) return [l];
      const reste = l
        .slice(10)
        .split(', ')
        .filter((x) => {
          const a = apps.get(x.slice(1, -1));
          return !a || !estPersonnel(a);
        });
      return reste.length ? [`touchés : ${reste.join(', ')}`] : [];
    })
    .join('\n');

/** Ce qu'un écran peut montrer de cet événement. null : rien, il dirait quand quelqu'un est là. */
export function presenter(e: Evenement, apps: Map<string, Appareil>): Evenement | null {
  const a = e.appareil ? apps.get(e.appareil) : undefined;
  if (!montrable(e, a)) return null;
  const { id, lieu, appareil, type, titre, niveau, fait, regle, statut } = e;
  return {
    id,
    lieu,
    appareil,
    type,
    titre,
    niveau,
    fait,
    regle,
    statut,
    vif: !!e.vif,
    t: a && estPersonnel(a) ? jour(e.t) : e.t,
    brut: sansPersonnels(e.brut, apps),
  };
}

type Place = { t: number; id: number };
function place(v: string | null): Place | null {
  if (!v) return null;
  const m = /^(\d{1,15})-(\d{1,15})$/.exec(v);
  if (!m) throw new Refus('Cette page du journal n’existe pas.');
  return { t: Number(m[1]), id: Number(m[2]) };
}

/** La page Alertes : à traiter, traitées, toutes, ou un seul suivi. */
const SUIVIS: Record<string, string> = {
  ouvertes: SQL_OUVERTE,
  closes: `${SQL_ALERTE} AND NOT (${SQL_OUVERTE})`,
  toutes: SQL_ALERTE,
  ...Object.fromEntries(Object.keys(STATUTS).map((s) => [s, `${SQL_ALERTE} AND statut = '${s}'`])),
};
const file = (q: URLSearchParams) => q.get('suivi') === 'ouvertes';

/** Du plus récent au plus ancien, une ligne à la fois : on s'arrête dès que la page est pleine. */
function* parcourir(
  db: DatabaseSync,
  q: URLSearchParams,
  apps: Map<string, Appareil>,
  nom: (id: string) => string,
): Generator<{ e: Evenement; t: number; note: string }> {
  const lieu = q.get('lieu') ?? '',
    app = q.get('appareil') ?? '',
    apres = place(q.get('apres')) ?? { t: Number.MAX_SAFE_INTEGER, id: 0 };
  const filtre = {
    ids: app ? [app] : null,
    type: q.get('type') ?? '',
    grav: q.get('grav') ?? '',
    q: (q.get('q') ?? '').slice(0, 200),
  };
  const suivi = q.get('suivi') ?? '';
  if (suivi && !Object.hasOwn(SUIVIS, suivi)) throw new Refus('Ce suivi n’existe pas.');
  const quoi = suivi && `AND ${SUIVIS[suivi]}`; // une liste fermée : rien de ce qui est reçu n'entre dans la requête
  // ponytail: le texte se cherche ligne par ligne, car les titres portent un identifiant et non un nom. Largement assez rapide pour un an de quelques maisons.
  const lignes = db
    .prepare(`SELECT id, lieu, appareil, t, type, vif, titre, brut, niveau, fait, regle, statut, suivi FROM evenement
    WHERE (t, id) < (?, ?) AND (? = '' OR lieu = ?) AND (? = '' OR appareil = ?) ${quoi} ORDER BY ${file(q) ? 'niveau DESC, ' : ''}t DESC, id DESC`)
    .iterate(apres.t, apres.id, lieu, lieu, app, app);
  for (const l of lignes as Iterable<unknown>) {
    const v = l as Evenement & { suivi: string },
      e = presenter(v, apps);
    if (e && filtrer([e], filtre, nom).length)
      yield { e, t: v.t, note: (JSON.parse(v.suivi) as { note?: string }[]).flatMap((x) => x.note ?? []).join(' / ') };
  }
}

/** Un tableur exécute une case qui commence par = + - @, et un nom d'appareil vient du réseau : une apostrophe en fait du texte. */
export const caseCsv = (v: string) =>
  `"${(/^[\s\p{Cc}]*[=+\-@＝＋－＠]|^[\t\r]/u.test(v) ? `'${v}` : v).replaceAll('"', '""')}"`;

/**
 * `apres` : la page qui suit cette place. `jusqua` : relire d'un coup tout ce qui est déjà affiché, sans trou quand de nouvelles lignes sont arrivées en haut.
 * `format=csv` : tout le résultat, sans page.
 */
export function lireJournal(db: DatabaseSync, q: URLSearchParams): PageJournal | { csv: string } {
  const apps = new Map(appareils(db).map((a) => [a.id, a])),
    nom = (id: string) => apps.get(id)?.nom ?? 'Appareil retiré';
  if (q.get('format') === 'csv') {
    const noms = new Map(lieux(db).map((l) => [l.id, l.nom])),
      timeZone = fuseauValide(q.get('fuseau'));
    const date = new Intl.DateTimeFormat('sv', { dateStyle: 'short', timeZone }),
      heure = new Intl.DateTimeFormat('fr', { hour: '2-digit', minute: '2-digit', timeZone });
    const lignes = [['Date', 'Heure', 'Lieu', 'Appareil', 'Type', 'Niveau', 'Événement', 'Détail', 'Suivi', 'Note']];
    for (const { e, note } of parcourir(db, q, apps, nom)) {
      const a = e.appareil ? apps.get(e.appareil) : undefined;
      lignes.push([
        date.format(e.t),
        a && estPersonnel(a) ? '' : heure.format(e.t),
        noms.get(e.lieu) ?? '',
        e.appareil ? nom(e.appareil) : '',
        e.type,
        NIVEAUX[e.niveau].nom,
        nommer(e.titre, nom),
        nommer(e.brut, nom),
        estAlerte(e) ? STATUTS[e.statut].nom : '',
        note,
      ]);
    }
    return { csv: `\uFEFF${lignes.map((l) => l.map(caseCsv).join(';')).join('\r\n')}\r\n` }; // le point-virgule et la marque du début : ce qu'Excel attend en français
  }
  const evts: Evenement[] = [],
    jusqua = place(q.get('jusqua')),
    max = file(q) ? FILE : PAGE;
  let fin: string | null = null;
  for (const { e, t } of parcourir(db, q, apps, nom)) {
    if (evts.length >= max && !(!file(q) && jusqua && (t > jusqua.t || (t === jusqua.t && e.id >= jusqua.id))))
      return { evts, fin, encore: true };
    evts.push(e);
    fin = `${t}-${e.id}`;
  }
  return { evts, fin, encore: false };
}
