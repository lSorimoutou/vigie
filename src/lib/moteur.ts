// Le moteur des règles : chaque événement à voir passe ici une fois, et la règle la plus haute qui lui correspond donne son niveau et son e-mail.
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { DEPART, defDe, estFait, type Fait, heures, NIVEAUX, type Niveau, type Regle, tropLarge } from './alertes.ts';
import { type AppareilBase, appareils, Refus, texte, transaction, trouver } from './base.ts'; // boucle d'import sans danger : appelées plus tard
import { fuseauValide, sansAccent } from './regles.ts';
import { decrire, type Trame } from './trames.ts';

export const TABLE_REGLE = `CREATE TABLE IF NOT EXISTS regle (
  id TEXT PRIMARY KEY, nom TEXT NOT NULL, actif INTEGER NOT NULL, fait TEXT NOT NULL, qui TEXT NOT NULL, contient TEXT NOT NULL, seuil INTEGER NOT NULL, minutes INTEGER NOT NULL,
  de INTEGER NOT NULL, a INTEGER NOT NULL, fuseau TEXT NOT NULL, niveau INTEGER NOT NULL, mail INTEGER NOT NULL, sauf TEXT NOT NULL
) STRICT;`;
export const lireRegles = (db: DatabaseSync): Regle[] =>
  (db.prepare('SELECT * FROM regle ORDER BY niveau DESC, rowid').all() as Record<string, unknown>[]).map(
    (l) => ({ ...l, actif: !!l.actif, mail: !!l.mail, sauf: JSON.parse(l.sauf as string) }) as Regle,
  );
export const ecrireRegle = (db: DatabaseSync, r: Regle) =>
  db
    .prepare(`INSERT INTO regle VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET (nom, actif, fait, qui, contient, seuil, minutes, de, a, fuseau, niveau, mail, sauf) = (excluded.nom, excluded.actif, excluded.fait, excluded.qui, excluded.contient, excluded.seuil, excluded.minutes, excluded.de, excluded.a, excluded.fuseau, excluded.niveau, excluded.mail, excluded.sauf)`)
    .run(
      r.id,
      r.nom,
      Number(r.actif),
      r.fait,
      r.qui,
      r.contient,
      r.seuil,
      r.minutes,
      r.de,
      r.a,
      r.fuseau,
      r.niveau,
      Number(r.mail),
      JSON.stringify(r.sauf),
    );

/** `n` : la quantité portée par l'événement, adresses, ports ou tentatives. `id` : celui d'un événement déjà noté. */
export type AJuger = {
  id?: number;
  lieu: string;
  appareil: string | null;
  fait: Fait;
  titre: string;
  brut: string;
  n: number;
  t: number;
};
const heureDe = (t: number, timeZone: string) =>
  Number(new Intl.DateTimeFormat('en', { hour: 'numeric', hourCycle: 'h23', timeZone }).format(t));
const ESSAIS: Fait[] = ['honeypot', 'balayage', 'ports'];
/** Un appareil autorisé peut faire des essais de sécurité : c'est noté, jamais signalé. */
const permis = (e: AJuger, a: AppareilBase | null) => !!a?.autorise && ESSAIS.includes(e.fait);
export function correspond(db: DatabaseSync, r: Regle, e: AJuger, a: AppareilBase | null): boolean {
  if (
    (r.fait !== e.fait && (r.fait !== 'tout' || e.fait === 'trame')) ||
    tropLarge(r) ||
    permis(e, a) ||
    (e.appareil && r.sauf.includes(e.appareil))
  )
    return false;
  if (
    r.qui === 'important'
      ? !a?.important
      : r.qui === 'inconnu'
        ? a && !a.nouveau && a.type !== 'inconnu'
        : r.qui && r.qui !== e.appareil
  )
    return false;
  if (r.contient && !sansAccent(`${e.titre}\n${e.brut}`).includes(sansAccent(r.contient))) return false;
  if (!heures(r, r.de === r.a ? 0 : heureDe(e.t, r.fuseau))) return false;
  if (r.seuil <= 1) return true;
  const { unite, ensemble } = defDe(e.fait);
  if (unite) return e.n >= r.seuil;
  // ponytail: un appareil personnel est noté à midi, donc mal compté ici. Garder l'heure trahirait sa présence.
  const { n } = db
    .prepare(
      'SELECT count(*) AS n FROM evenement WHERE lieu = ? AND fait = ? AND t > ? AND t <= ? AND id IS NOT ? AND (? OR appareil IS ?)',
    )
    .get(e.lieu, e.fait, e.t - r.minutes * 60_000, e.t, e.id ?? null, Number(!!ensemble), e.appareil) as { n: number };
  return n + 1 >= r.seuil;
}
/** Sans règle qui corresponde, l'événement reste dans le journal, sans plus. */
export function juger(db: DatabaseSync, e: AJuger): { niveau: Niveau; regle: string; mail: boolean } {
  const a = e.appareil ? trouver(db, e.appareil) : null,
    l = lireRegles(db).filter((r) => r.actif && correspond(db, r, e, a)); // de la plus haute à la plus basse
  // Le niveau vient de la première. Une autre peut demander l'e-mail : couper celui de l'une ne fait pas taire l'autre.
  const r = l.find((x) => x.mail) ?? l[0];
  return r ? { niveau: l[0].niveau, regle: r.id, mail: r.mail } : { niveau: 0, regle: '', mail: false };
}

/** Ce que la règle aurait signalé sur 30 jours : de quoi la régler sans attendre. */
export function apercu(
  db: DatabaseSync,
  id: string,
  t = Date.now(),
): { n: number; derniers: { t: number; titre: string }[] } {
  const r = lireRegles(db).find((x) => x.id === id);
  if (!r) throw new Refus('Cette règle n’existe plus.');
  const apps = new Map(appareils(db).map((a) => [a.id, a]));
  const l = (
    r.fait === 'trame'
      ? (
          db
            .prepare('SELECT * FROM trame WHERE fin > ? ORDER BY fin DESC, id DESC LIMIT 5000')
            .all(t - 30 * 864e5) as unknown as Trame[]
        ).map((x): AJuger => ({ lieu: x.lieu, appareil: x.appareil, fait: 'trame', ...decrire(x), n: x.pic, t: x.fin }))
      : (db
          .prepare(
            "SELECT id, lieu, appareil, fait, titre, brut, n, t FROM evenement WHERE t > ? AND fait <> '' AND (fait = ? OR ? = 'tout') ORDER BY t DESC, id DESC LIMIT 5000",
          )
          .all(t - 30 * 864e5, r.fait, r.fait) as unknown as AJuger[])
  ).filter((e) => correspond(db, r, e, (e.appareil && apps.get(e.appareil)) || null));
  return { n: l.length, derniers: l.slice(0, 3).map(({ t, titre }) => ({ t, titre })) };
}

// ---- Les changer ----

const trouverRegle = (db: DatabaseSync, id: unknown) => {
  const r = lireRegles(db).find((x) => x.id === id);
  if (!r) throw new Refus('Cette règle n’existe plus.');
  return r;
};
const nombre = (v: unknown, min: number, max: number, quoi: string) => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max)
    throw new Refus(`${quoi} : de ${min} à ${max}.`);
  return v;
};
/** Chaque champ est vérifié. Un champ absent ne change pas. */
function appliquerA(db: DatabaseSync, r: Regle, d: Record<string, unknown>): Regle {
  const n = { ...r },
    connus = () => new Set(appareils(db).map((a) => a.id));
  if ('nom' in d && !(n.nom = texte(d.nom, 60))) throw new Refus('Donne un nom à cette règle.');
  if ('fait' in d) {
    if (!estFait(d.fait)) throw new Refus('Choisis ce que la règle surveille.');
    n.fait = d.fait;
  }
  if ('qui' in d) {
    if (typeof d.qui !== 'string' || !(['', 'important', 'inconnu'].includes(d.qui) || connus().has(d.qui)))
      throw new Refus('Cet appareil n’existe plus.');
    n.qui = d.qui;
  }
  if ('contient' in d) n.contient = texte(d.contient, 60);
  if ('seuil' in d) n.seuil = nombre(d.seuil, 1, 65535, 'Le seuil va');
  if ('minutes' in d) n.minutes = nombre(d.minutes, 1, 1440, 'La durée en minutes va');
  if ('de' in d) n.de = nombre(d.de, 0, 23, 'L’heure va');
  if ('a' in d) n.a = nombre(d.a, 0, 23, 'L’heure va');
  if ('fuseau' in d) n.fuseau = fuseauValide(d.fuseau);
  if ('niveau' in d) n.niveau = nombre(d.niveau, 0, NIVEAUX.length - 1, 'Le niveau va') as Niveau;
  for (const c of ['actif', 'mail'] as const)
    if (c in d) {
      if (typeof d[c] !== 'boolean') throw new Refus('Demande incomplète.');
      n[c] = d[c];
    }
  if ('sauf' in d) {
    const c = connus();
    if (!Array.isArray(d.sauf)) throw new Refus('Demande incomplète.');
    n.sauf = [...new Set(d.sauf)].filter((x): x is string => typeof x === 'string' && c.has(x)).slice(0, 100);
  }
  return n;
}
export const modifierRegle = (db: DatabaseSync, id: unknown, d: Record<string, unknown>) =>
  transaction(db, () => {
    ecrireRegle(db, appliquerA(db, trouverRegle(db, id), d));
  });
/** Rend l'identifiant. Donner celui d'une règle supprimée la remet telle quelle. */
export function creerRegle(db: DatabaseSync, d: Record<string, unknown>): string {
  return transaction(db, () => {
    const l = lireRegles(db),
      id =
        typeof d.id === 'string' && /^[\w-]{1,40}$/.test(d.id) && !l.some((r) => r.id === d.id) ? d.id : randomUUID();
    if (l.length >= 100) throw new Refus('Cent règles suffisent. Supprimes-en une avant.');
    ecrireRegle(
      db,
      appliquerA(
        db,
        { ...DEPART[0], id, qui: '', contient: '', niveau: 2, seuil: 1 },
        { nom: 'Nouvelle règle', fait: null, ...d },
      ),
    );
    return id;
  });
}
export const supprimerRegle = (db: DatabaseSync, id: unknown) => {
  db.prepare('DELETE FROM regle WHERE id = ?').run(trouverRegle(db, id).id);
};
/** Remet les règles de départ comme au premier jour. Les tiennes ne bougent pas. */
export const retablirRegles = (db: DatabaseSync) =>
  transaction(db, () => {
    for (const r of DEPART) ecrireRegle(db, r);
  });
