import type { DatabaseSync } from 'node:sqlite';
import { cookies } from 'next/headers';
import { accorderMaj, inviter, reglerHoneypot, revoquer } from '@/lib/agents';
import { repondre } from '@/lib/audit';
import {
  ajouterAppareil,
  base,
  creerLieu,
  fusionner,
  modifierAppareil,
  modifierLieu,
  Refus,
  ranger,
  retirerAppareil,
  retirerLieu,
} from '@/lib/base';
import { arreterCourriel, reglerCourriel } from '@/lib/courriel';
import { envoyerRapport, reglerRapports } from '@/lib/envois';
import { etatComplet } from '@/lib/etat';
import { creerRegle, modifierRegle, retablirRegles, supprimerRegle } from '@/lib/moteur';
import { demanderScan } from '@/lib/scan';
import { COOKIE, choisirMotDePasse, jetonValide, redemander } from '@/lib/session';
import { suivre } from '@/lib/suivi';
import { demander } from '@/lib/taches';
import { arreterLivebox, reglerLectures, reglerLivebox } from '@/lib/volume';

type D = Record<string, unknown>;
const id = (v: unknown) => {
  if (typeof v !== 'string' || !v) throw new Refus('Demande incomplète.');
  return v;
};
const ACTIONS: Record<string, (db: DatabaseSync, d: D) => string | void | Promise<void>> = {
  creerLieu: (db, d) => {
    if (d.prevenue !== true) throw new Refus('Préviens d’abord les habitants.');
    return creerLieu(db, d.nom, d.plage, d.acces, d.site || null);
  },
  modifierLieu: (db, d) => modifierLieu(db, id(d.id), d.nom),
  retirerLieu: (db, d) => {
    retirerLieu(db, id(d.id));
  },
  ajouter: ajouterAppareil,
  modifier: (db, d) => modifierAppareil(db, id(d.id), (d.patch ?? {}) as D),
  fusionner: (db, d) => fusionner(db, id(d.id), id(d.avec)),
  retirer: (db, d) => retirerAppareil(db, id(d.id)),
  ranger: (db, d) => ranger(db, id(d.lieu), d.vue),
  reglerCourriel: (db, d) => reglerCourriel(db, d),
  creerRegle: (db, { action: _, ...d }) => creerRegle(db, d), // rend son identifiant
  modifierRegle: (db, d) => modifierRegle(db, id(d.id), (d.patch ?? {}) as D),
  supprimerRegle: (db, d) => supprimerRegle(db, id(d.id)),
  retablirRegles: (db) => retablirRegles(db),
  suivreAlertes: (db, d) => suivre(db, d),
  reglerRapports: (db, d) => reglerRapports(db, d),
  envoyerRapport: (db, d) => envoyerRapport(db, d),
  reglerLivebox: (db, d) => reglerLivebox(db, id(d.id), d.motDePasse, d.fuseau, d.clair === true, d.boite),
  reglerLectures: (db, d) => reglerLectures(db, id(d.id), d.quoi, d.actif),
  arreterLivebox: (db, d) => arreterLivebox(db, id(d.id)),
  analyser: (db, d) => demander(db, id(d.lieu), id(d.id), 'analyse'),
  tester: (db, d) => demander(db, id(d.lieu), null, 'connexion'),
  scanner: (db, d) => demanderScan(db, id(d.lieu)),
  repondreAudit: (db, d) => repondre(db, id(d.lieu), id(d.question), d.oui ?? null),
  inviterAgent: (db, d) => inviter(db, id(d.lieu)), // rend le code, montré une seule fois
  revoquerAgent: (db, d) => revoquer(db, id(d.id)),
  majAgent: async (db, d) => {
    await redemander(d.motDePasse);
    accorderMaj(db, id(d.id));
  },
  changerMotDePasse: (_, d) => choisirMotDePasse(d.nouveau, d.motDePasse),
  honeypot: (db, d) => reglerHoneypot(db, id(d.id), d.actif === true),
  arreterCourriel: (db) => {
    arreterCourriel(db);
  },
};

export async function POST(req: Request) {
  if (!jetonValide((await cookies()).get(COOKIE)?.value))
    return Response.json({ erreur: 'Connexion requise.' }, { status: 401 });
  // JSON obligatoire : une autre page ne peut pas envoyer ce type de contenu sans accord du navigateur (CORS).
  if (!req.headers.get('content-type')?.startsWith('application/json'))
    return Response.json({ erreur: 'JSON attendu.' }, { status: 415 });
  const d = (await req.json().catch(() => null)) as D | null;
  if (!d || typeof d.action !== 'string' || !Object.hasOwn(ACTIONS, d.action))
    return Response.json({ erreur: 'Action inconnue.' }, { status: 400 });
  try {
    const cree = await ACTIONS[d.action](base(), d);
    return Response.json({ cree: cree ?? null, etat: etatComplet() }, { headers: { 'cache-control': 'no-store' } });
  } catch (e) {
    if (e instanceof Refus) return Response.json({ erreur: e.message }, { status: 400 });
    console.error(e);
    return Response.json({ erreur: 'Vigie n’a pas pu enregistrer. Réessaie.' }, { status: 500 });
  }
}
