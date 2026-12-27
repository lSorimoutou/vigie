// Les demandes faites depuis l'interface : elle écrit une ligne, le collecteur (ou l'agent du lieu) fait le travail et écrit le résultat.
import type { DatabaseSync } from 'node:sqlite';
import { jour, lieux, Refus, trouver } from './base.ts';
import { estPersonnel } from './regles.ts';

export type Genre = 'analyse' | 'connexion' | 'scan' | 'audit';
export type Tache = {
  id: number;
  lieu: string;
  appareil: string | null;
  genre: Genre;
  etat: 'attente' | 'encours' | 'fait' | 'echec';
  t: number;
  fini: number | null;
  resultat: unknown;
  erreur: string;
  fond: number;
}; // fond : demandée par un scan, elle passe après les autres et n'encombre pas le journal
const lire = (l: unknown) => {
  const t = l as Omit<Tache, 'resultat'> & { resultat: string };
  return { ...t, resultat: JSON.parse(t.resultat) } as Tache;
};

export function demander(db: DatabaseSync, lieu: string, appareil: string | null, genre: Genre, fond = false) {
  if (!lieux(db).some((l) => l.id === lieu)) throw new Refus('Ce lieu n’existe plus.');
  if (genre === 'analyse') {
    const a = trouver(db, appareil ?? '');
    if (a.lieu !== lieu || a.type === 'internet') throw new Refus('Cet appareil ne peut pas être analysé.');
    if (!a.ip) throw new Refus('Sans adresse IP, Vigie ne peut pas l’analyser.');
    if (estPersonnel(a) && !a.analysable)
      throw new Refus('C’est un appareil personnel. Autorise d’abord l’analyse dans sa fiche.');
  }
  const deja = enCours(db, lieu).find((t) => t.genre === genre && t.appareil === appareil);
  if (deja) {
    if (!fond) db.prepare('UPDATE tache SET fond = 0 WHERE id = ?').run(deja.id);
    return;
  } // déjà en file à cause d'un scan : une demande faite à la main la fait passer devant
  db.prepare('INSERT INTO tache (lieu, appareil, genre, t, fond) VALUES (?, ?, ?, ?, ?)').run(
    lieu,
    appareil,
    genre,
    Date.now(),
    Number(fond),
  );
}
export const enCours = (db: DatabaseSync, lieu: string) =>
  db.prepare("SELECT * FROM tache WHERE lieu = ? AND etat IN ('attente', 'encours') ORDER BY id").all(lieu).map(lire);
/** Les tâches terminées, de la plus récente à la plus ancienne. */
export const finies = (db: DatabaseSync, lieu: string, genre: Genre, appareil: string | null = null, max = 20) =>
  db
    .prepare(
      "SELECT * FROM tache WHERE lieu = ? AND genre = ? AND appareil IS ? AND etat IN ('fait', 'echec') ORDER BY id DESC LIMIT ?",
    )
    .all(lieu, genre, appareil, max)
    .map(lire);

export function prendre(db: DatabaseSync, lieu: string): Tache | null {
  const l = db
    .prepare(
      "UPDATE tache SET etat = 'encours' WHERE id = (SELECT id FROM tache WHERE lieu = ? AND etat = 'attente' ORDER BY fond, id LIMIT 1) RETURNING *",
    )
    .get(lieu);
  return l ? lire(l) : null;
}
/** Pour un appareil personnel, seul le dernier résultat reste, avec sa date et sans l'heure. */
export function finir(db: DatabaseSync, t: Tache, r: { resultat: unknown } | { erreur: string }) {
  const a = t.appareil ? trouver(db, t.appareil) : null,
    perso = !!a && estPersonnel(a),
    date = (x: number) => (perso ? jour(x) : x);
  if (perso)
    db.prepare("DELETE FROM tache WHERE appareil = ? AND genre = ? AND id <> ? AND etat IN ('fait', 'echec')").run(
      t.appareil,
      t.genre,
      t.id,
    );
  db.prepare('UPDATE tache SET etat = ?, t = ?, fini = ?, resultat = ?, erreur = ? WHERE id = ?').run(
    'erreur' in r ? 'echec' : 'fait',
    date(t.t),
    date(Date.now()),
    JSON.stringify('erreur' in r ? null : (r.resultat ?? null)),
    'erreur' in r ? r.erreur : '',
    t.id,
  );
}
