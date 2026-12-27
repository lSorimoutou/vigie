// Le suivi des alertes : où en est chacune, ce qu'on en a conclu, et la trace de chaque étape.
import type { DatabaseSync } from 'node:sqlite';
import { estStatut, type Fait, OUVERTS, SQL_ALERTE, SQL_OUVERTE, type Statut } from './alertes.ts';
import { appareils, Refus, texte, transaction } from './base.ts'; // boucle d'import sans danger : appelées plus tard
import { presenter } from './journal.ts';
import type { Evenement } from './regles.ts';

export type Etape = { t: number; statut: Statut; note?: string };
const JOUR = 864e5,
  ETAPES = 50;

/** 0.13.0. Ce qui date d'avant ne devient pas une pile de travail : seules les alertes récentes et sérieuses restent à traiter. */
export function migrerSuivi(db: DatabaseSync, t = Date.now()) {
  db.exec(`ALTER TABLE evenement ADD COLUMN statut TEXT NOT NULL DEFAULT 'nouvelle'; ALTER TABLE evenement ADD COLUMN suivi TEXT NOT NULL DEFAULT '[]';
    CREATE INDEX evenement_statut ON evenement(statut, niveau) WHERE niveau > 0; PRAGMA user_version = 9;`);
  db.prepare(
    "UPDATE evenement SET statut = 'inconnu', suivi = ? WHERE niveau > 0 AND (t < ? OR niveau < 2 OR type IN ('Panne', 'Connexion', 'Lieu injoignable'))",
  ).run(
    JSON.stringify([{ t, statut: 'inconnu', note: 'Rangée par Vigie : elle date d’avant le suivi des alertes.' }]),
    t - 7 * JOUR,
  );
}

/** Une étape de plus. Rend faux si rien ne change, ou si ce n'est pas une alerte. À appeler dans une transaction. */
export function poser(db: DatabaseSync, id: number, statut: Statut | null, note = '', t = Date.now()): boolean {
  const l = db.prepare(`SELECT statut, suivi FROM evenement WHERE id = ? AND ${SQL_ALERTE}`).get(id) as
    | { statut: Statut; suivi: string }
    | undefined;
  if (!l || (!note && (!statut || statut === l.statut))) return false;
  const s = statut ?? l.statut,
    etapes = [...(JSON.parse(l.suivi) as Etape[]), { t, statut: s, ...(note && { note }) }].slice(-ETAPES);
  db.prepare('UPDATE evenement SET statut = ?, suivi = ? WHERE id = ?').run(s, JSON.stringify(etapes), id);
  return true;
}
/** Vigie range elle-même ce qui s'est réglé. Une alerte sur laquelle quelqu'un travaille reste ouverte. */
export function clore(
  db: DatabaseSync,
  e: { lieu: string; appareil: string | null; fait: Fait; titre?: string },
  statut: Statut,
  note: string,
  t = Date.now(),
) {
  for (const { id } of db
    .prepare(
      `SELECT id FROM evenement WHERE ${SQL_ALERTE} AND statut IN ('nouvelle', 'vue') AND lieu = ?1 AND appareil IS ?2 AND fait = ?3 AND (?4 IS NULL OR titre = ?4)`,
    )
    .all(e.lieu, e.appareil, e.fait, e.titre ?? null) as { id: number }[])
    poser(db, id, statut, note, t);
}

/** Ce que l'utilisateur décide, pour une ou plusieurs alertes. */
export function suivre(db: DatabaseSync, d: Record<string, unknown>, t = Date.now()) {
  const { ids, statut } = d,
    note = texte(d.note, 500);
  if (!Array.isArray(ids) || !ids.length || ids.length > 500 || !ids.every((x) => Number.isSafeInteger(x)))
    throw new Refus('Demande incomplète.');
  if (statut !== undefined && (!estStatut(statut) || statut === 'retablie')) throw new Refus('Ce suivi n’existe pas.');
  if (!statut && !note) throw new Refus('Écris d’abord ta note.');
  transaction(db, () => {
    const existe = db.prepare(`SELECT 1 FROM evenement WHERE id = ? AND ${SQL_ALERTE}`);
    if (!ids.some((x) => existe.get(x))) throw new Refus('Cette alerte n’existe plus.');
    for (const x of ids) poser(db, x, (statut as Statut | undefined) ?? null, note, t);
  });
}

type LigneSuivie = Evenement & { suivi: string };
/** Une liste cache l'heure des appareils personnels. Ici, celle d'un contact avec le honeypot reste : sans elle, impossible de chercher qui c'était. */
const precis = (e: Evenement, apps: Parameters<typeof presenter>[1]) => {
  const p = presenter(e, apps);
  return p && e.type === 'Honeypot' ? { ...p, t: e.t } : p;
};
export type Alerte = Evenement & { etapes: Etape[] };
export type UneAlerte = {
  alerte: Alerte;
  /** Les mêmes, sur 90 jours : même règle et même appareil. `ouvertes` : celles qui attendent encore. */
  semblables: { n: number; faux: number; ouvertes: number[]; derniers: Pick<Evenement, 'id' | 't' | 'statut'>[] };
};
/** Sans fiche, seule son adresse distingue un inconnu d'un autre. */
const source = (e: Evenement) => e.appareil ?? /^origine : .*/.exec(e.brut)?.[0] ?? e.titre;
export function lireAlerte(db: DatabaseSync, id: string): UneAlerte | null {
  // Un essai autorisé sur le honeypot n'est pas une alerte, mais son détail se lit au même endroit.
  const l = db
    .prepare(`SELECT * FROM evenement WHERE id = ? AND (${SQL_ALERTE} OR type = 'Honeypot')`)
    .get(Number(id) || 0) as unknown as LigneSuivie | undefined;
  const apps = new Map(appareils(db).map((a) => [a.id, a])),
    e = l && precis(l, apps);
  if (!l || !e) return null;
  const s = (
    db
      .prepare(
        `SELECT * FROM evenement WHERE lieu = ? AND appareil IS ? AND fait = ? AND regle = ? AND id <> ? AND ${SQL_ALERTE} AND t > ? ORDER BY t DESC, id DESC`,
      )
      .all(l.lieu, l.appareil, l.fait, l.regle, l.id, l.t - 90 * JOUR) as unknown as LigneSuivie[]
  )
    .filter((x) => source(x) === source(l))
    .flatMap((x) => precis(x, apps) ?? []);
  return {
    alerte: { ...e, etapes: JSON.parse(l.suivi) },
    semblables: {
      n: s.length,
      faux: s.filter((x) => x.statut === 'faux').length,
      ouvertes: s.filter((x) => OUVERTS.includes(x.statut)).map((x) => x.id),
      derniers: s.slice(0, 5).map(({ id, t, statut }) => ({ id, t, statut })),
    },
  };
}

/** Pour toutes les pages : le nombre à côté d'« Alertes », et ce qui s'affiche en haut de la carte jusqu'à « C'est vu ». */
export function resumeAlertes(db: DatabaseSync, t = Date.now()) {
  const apps = new Map(appareils(db).map((a) => [a.id, a]));
  return {
    ...(db
      .prepare(
        `SELECT count(*) AS ouvertes, coalesce(sum(statut = 'nouvelle' AND niveau >= 2), 0) AS nouvelles, coalesce(sum(niveau = 4), 0) AS critiques FROM evenement WHERE ${SQL_OUVERTE}`,
      )
      .get() as { ouvertes: number; nouvelles: number; critiques: number }),
    ...(db
      .prepare(
        `SELECT count(*) AS mois, coalesce(sum(statut = 'faux'), 0) AS faux FROM evenement WHERE ${SQL_ALERTE} AND t > ?`,
      )
      .get(t - 30 * JOUR) as { mois: number; faux: number }),
    // ponytail: les 50 plus graves suffisent au bandeau, qui n'en montre qu'une et compte les autres.
    graves: (
      db
        .prepare(
          "SELECT * FROM evenement WHERE statut = 'nouvelle' AND niveau >= 3 ORDER BY niveau DESC, t DESC, id DESC LIMIT 50",
        )
        .all() as unknown as LigneSuivie[]
    ).flatMap((e) => (apps.get(e.appareil ?? '')?.autorise ? [] : (precis(e, apps) ?? []))),
  };
}
