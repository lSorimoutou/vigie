// Exécute ce que l'interface a demandé. Une seule tâche à la fois par lieu.
// Chaque genre se fait en deux temps : `executer` mesure (ici ou chez l'agent), `conclure` juge, écrit le journal et rend le résultat à garder.
import type { DatabaseSync } from 'node:sqlite';
import { agentPresent } from '../lib/agents.ts';
import { conclureAnalyse } from '../lib/analyse.ts';
import { conclureAudit } from '../lib/audit.ts';
import { type LieuBase, lieux, Refus, transaction, trouver } from '../lib/base.ts';
import { conclureConnexion } from '../lib/connexion.ts';
import { adresseDe } from '../lib/regles.ts';
import { enCours, finir, type Genre, prendre, type Tache } from '../lib/taches.ts';
import { executerAnalyse } from './analyse.ts';
import { executerAudit } from './audit.ts';
import { executerConnexion } from './debit.ts';
import { conclureScan, executerScan } from './scan.ts';

const GENRES: Record<
  Genre,
  {
    executer: (adresse: string, signal: AbortSignal, lieu: LieuBase, db: DatabaseSync) => Promise<unknown>;
    delai?: number;
    conclure: (db: DatabaseSync, t: Tache, brut: unknown) => unknown;
  }
> = {
  analyse: { executer: (a, s) => executerAnalyse(a, s), conclure: conclureAnalyse },
  connexion: { executer: (a, s) => executerConnexion(a, s), conclure: conclureConnexion },
  scan: { executer: (a, s, l, db) => executerScan(a, s, l, db), conclure: conclureScan, delai: 40 * 60_000 }, // 237 adresses, 18 ports, 2,5 s au pire : une dizaine de minutes
  audit: { executer: (a, s, l, db) => executerAudit(a, s, l, db), conclure: conclureAudit },
};
const DELAI = 5 * 60_000;

/** `brut` vient du réseau ou d'un agent : chaque `conclure` le vérifie avant de s'en servir. */
export function terminerTache(db: DatabaseSync, t: Tache, brut: unknown, genres = GENRES) {
  transaction(db, () => {
    if (!db.prepare("SELECT 1 FROM tache WHERE id = ? AND etat = 'encours'").get(t.id)) return; // appareil ou lieu retiré entre-temps
    try {
      finir(db, t, { resultat: genres[t.genre].conclure(db, t, brut) });
    } catch (e) {
      if (!(e instanceof Refus)) throw e;
      finir(db, t, { erreur: e.message });
    }
  });
}
export const echouer = (db: DatabaseSync, t: Tache, erreur: string) => {
  if (db.prepare('SELECT 1 FROM tache WHERE id = ?').get(t.id)) finir(db, t, { erreur });
};

/** Au démarrage : ce qui était en cours a été coupé. */
export const abandonner = (db: DatabaseSync) => {
  for (const l of lieux(db))
    for (const t of enCours(db, l.id))
      if (t.etat === 'encours') echouer(db, t, 'La surveillance a redémarré pendant ce travail. Relance-le.');
};

const occupes = new Set<string>();
export async function tourTaches(db: DatabaseSync, genres = GENRES) {
  await Promise.all(
    lieux(db).map(async (l) => {
      if (occupes.has(l.id) || l.acces === 'agent' || agentPresent(db, l.id)) return; // l'agent du lieu vient les chercher lui-même
      const t = prendre(db, l.id);
      if (!t) return;
      occupes.add(l.id);
      try {
        const ip = t.appareil
          ? trouver(db, t.appareil).ip
          : (
              db.prepare("SELECT ip FROM appareil WHERE lieu = ? AND type = 'box'").get(l.id) as
                | { ip: string }
                | undefined
            )?.ip;
        if (!ip) throw new Refus('L’adresse IP manque dans la fiche.');
        const brut = await genres[t.genre].executer(
          adresseDe(l, ip),
          AbortSignal.timeout(genres[t.genre].delai ?? DELAI),
          l,
          db,
        );
        terminerTache(db, t, brut, genres);
      } catch (e) {
        if (!(e instanceof Refus)) console.error('[tache]', e);
        echouer(db, t, e instanceof Refus ? e.message : 'Le travail n’a pas pu se terminer. Réessaie.');
      } finally {
        occupes.delete(l.id);
      }
    }),
  );
}
