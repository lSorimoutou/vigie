// Le test de connexion : vérifier une mesure, la garder, la comparer aux précédentes. Aucun accès au réseau ici.
import type { DatabaseSync } from 'node:sqlite';
import { noter, Refus } from './base.ts';
import { enCours, finies, type Tache } from './taches.ts';

/** `vpn` : mesuré depuis le serveur, à travers le relais. `agent` : mesuré dans la maison, vrai débit d'Internet. debit en bits par seconde, null si non mesurable. */
export type BrutConnexion = { source: 'vpn' | 'agent'; latence: number; pertes: number; debit: number | null };
export type Mesure = BrutConnexion & { t: number; debitTexte: string };
export type Habitude = { latence: number; pertes: number; debitTexte: string | null };
export type EtatConnexion = {
  enCours: 'attente' | 'encours' | null;
  titre: string;
  derniere: Mesure | null;
  habitude: Habitude | null;
  echec: { t: number; erreur: string } | null;
  historique: Mesure[];
};

const COMPARABLES = 3; // avec moins de trois mesures, une habitude serait un hasard
const DEBIT_MAX = 100e9;

/** « 18 Mbit/s », « 4,2 Mbit/s », « 1,2 Gbit/s ». */
export function debitLisible(d: number | null): string {
  if (d === null) return 'Non mesurable';
  const m = d / 1e6,
    virgule = (n: number) => n.toFixed(1).replace('.', ',');
  return m >= 999.5
    ? `${virgule(m / 1000)} Gbit/s`
    : m >= 9.95
      ? `${Math.round(m)} Mbit/s`
      : m >= 0.1
        ? `${virgule(m)} Mbit/s`
        : 'moins de 0,1 Mbit/s';
}

/** Une mesure peut venir d'un agent : rien n'est cru sur parole. */
function verifier(brut: unknown): BrutConnexion | null {
  const { source, latence, pertes, debit } = (brut && typeof brut === 'object' ? brut : {}) as Record<string, unknown>;
  const entre = (v: unknown, max: number): v is number => typeof v === 'number' && v >= 0 && v <= max; // refuse aussi NaN
  if (
    (source !== 'vpn' && source !== 'agent') ||
    !entre(latence, 60_000) ||
    !entre(pertes, 100) ||
    !(debit === null || entre(debit, DEBIT_MAX))
  )
    return null;
  return { source, latence: Math.round(latence), pertes: Math.round(pertes), debit: debit ? Math.round(debit) : null };
}

export function conclureConnexion(db: DatabaseSync, t: Tache, brut: unknown): unknown {
  const m = verifier(brut);
  if (!m) throw new Refus('La mesure reçue est illisible. Relance le test.');
  noter(db, {
    lieu: t.lieu,
    appareil: null,
    type: 'Action',
    vif: false,
    titre: 'Test de connexion',
    brut: `latence ${m.latence} ms\npertes ${m.pertes} %\n${m.debit === null ? 'débit non mesurable' : `débit ${debitLisible(m.debit)}`}, mesuré ${m.source === 'agent' ? 'dans la maison par l’agent' : 'depuis le serveur de Vigie'}`,
  });
  return m;
}

const mediane = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1];
function juger(m: Mesure, h: { latence: number; debit: number | null } | null): string {
  if (m.pertes > 5) return 'La connexion est instable';
  if (!h) return 'La connexion répond';
  const fois = m.debit !== null && h.debit !== null ? m.debit / h.debit : 1;
  // Les mêmes seuils que l'alerte « Connexion lente » : en dessous de 30 ms d'écart, ça ne se sent pas.
  if ((m.latence > h.latence * 2 && m.latence > h.latence + 30) || fois < 0.5)
    return 'La connexion est plus lente que d’habitude';
  return fois > 2 ? 'La connexion est plus rapide que d’habitude' : 'La connexion est comme d’habitude';
}

export function lireConnexion(db: DatabaseSync, lieu: string): EtatConnexion {
  const passees = finies(db, lieu, 'connexion', null, 40),
    tache = enCours(db, lieu).find((x) => x.genre === 'connexion');
  const [derniere = null, ...historique] = passees.flatMap((x): Mesure[] => {
    const m = x.etat === 'fait' ? verifier(x.resultat) : null;
    return m ? [{ ...m, t: x.fini ?? x.t, debitTexte: debitLisible(m.debit) }] : [];
  });
  // Une mesure prise dans la maison et une prise à travers le VPN ne se comparent pas.
  const memes = historique.filter((m) => m.source === derniere?.source),
    debits = memes.flatMap((m) => m.debit ?? []);
  const h =
    memes.length < COMPARABLES
      ? null
      : {
          latence: mediane(memes.map((m) => m.latence)),
          pertes: mediane(memes.map((m) => m.pertes)),
          debit: debits.length < COMPARABLES ? null : mediane(debits),
        };
  const rate = passees[0]?.etat === 'echec' ? passees[0] : null;
  return {
    enCours: tache ? (tache.etat as 'attente' | 'encours') : null,
    titre: derniere ? juger(derniere, h) : 'Aucune mesure pour l’instant',
    derniere,
    habitude: h && {
      latence: h.latence,
      pertes: h.pertes,
      debitTexte: h.debit === null ? null : debitLisible(h.debit),
    },
    echec: rate && { t: rate.fini ?? rate.t, erreur: rate.erreur },
    historique: historique.slice(0, 20),
  };
}
