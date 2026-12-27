import type { DatabaseSync } from 'node:sqlite';
import { cookies } from 'next/headers';
import { lireAnalyse } from '@/lib/analyse';
import { lireAudit } from '@/lib/audit';
import { base, Refus } from '@/lib/base';
import { lireConnexion } from '@/lib/connexion';
import { lireJournal } from '@/lib/journal';
import { apercu } from '@/lib/moteur';
import { lireRapport } from '@/lib/rapport';
import { PERIODES, type Periode } from '@/lib/regles';
import { lireScan } from '@/lib/scan';
import { COOKIE, jetonValide } from '@/lib/session';
import { lireAlerte } from '@/lib/suivi';
import { lireTrames } from '@/lib/trames';

/** Ce qu'un écran lit en plus de l'état général. Lecture seule. */
const LECTURES: Record<string, (db: DatabaseSync, q: URLSearchParams) => unknown> = {
  analyse: (db, q) => lireAnalyse(db, q.get('appareil') ?? ''),
  connexion: (db, q) => lireConnexion(db, q.get('lieu') ?? ''),
  rapport: (db, q) => {
    const p = q.get('periode') ?? 'mois';
    if (!Object.hasOwn(PERIODES, p)) throw new Refus('Période inconnue.');
    return lireRapport(db, q.get('lieu') ?? '', Date.now(), p as Periode);
  },
  scan: (db, q) => lireScan(db, q.get('lieu') ?? ''),
  audit: (db, q) => lireAudit(db, q.get('lieu') ?? ''),
  journal: lireJournal,
  alerte: (db, q) => lireAlerte(db, q.get('id') ?? ''),
  reseau: lireTrames,
  regle: (db, q) => apercu(db, q.get('id') ?? ''),
};
export async function GET(req: Request) {
  if (!jetonValide((await cookies()).get(COOKIE)?.value))
    return Response.json({ erreur: 'Connexion requise.' }, { status: 401 });
  const q = new URL(req.url).searchParams,
    quoi = q.get('quoi') ?? '';
  if (!Object.hasOwn(LECTURES, quoi)) return Response.json({ erreur: 'Lecture inconnue.' }, { status: 400 });
  try {
    return Response.json(LECTURES[quoi](base(), q) ?? null, { headers: { 'cache-control': 'no-store' } });
  } catch (e) {
    if (e instanceof Refus) return Response.json({ erreur: e.message }, { status: 400 });
    console.error(e);
    return Response.json({ erreur: 'Lecture impossible.' }, { status: 500 });
  }
}
