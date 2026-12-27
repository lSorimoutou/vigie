// La première moitié du scan complet : les adresses sans fiche, testées port par port sans ping. La seconde moitié, ce sont des analyses ordinaires.
import type { DatabaseSync } from 'node:sqlite';
import { appareils, type LieuBase, lieux, noter, Refus } from '../lib/base.ts';
import { duree, estPersonnel, lirePlage, versIp } from '../lib/regles.ts';
import { type BilanScan, demanderAnalyses } from '../lib/scan.ts';
import type { Tache } from '../lib/taches.ts';
import { inscrire } from './index.ts'; // boucle d'import sans danger, comme dans reception.ts
import { parPetitsGroupes, pourLieu, RECONNUS, type Sonde } from './sonde.ts';

/** Une adresse vide ne répond à rien : lui essayer cent ports ne la ferait pas parler. Ceux-ci suffisent à repérer quelqu'un, l'analyse fait le reste. */
export const REPERES = [...RECONNUS, 22, 23, 445, 5000, 7000, 8080, 8443, 49152];
type Brut = { trouves: { ip: string; ports: number[]; nom: string }[]; essayees: number; dureeMs: number };

/** 8 adresses et 3 ports à la fois, soit 24 connexions au plus : moins qu'une recherche ordinaire. */
export async function executerScan(
  _: string,
  signal: AbortSignal,
  lieu: LieuBase,
  db: DatabaseSync,
  sonde: Sonde = pourLieu(lieu),
): Promise<Brut> {
  const debut = Date.now(),
    connus = appareils(db, lieu.id),
    box = connus.find((a) => a.type === 'box')?.ip,
    { debut: d, fin } = lirePlage(lieu.plage)!;
  const libres = Array.from({ length: fin - d - 1 }, (_, i) => versIp(d + 1 + i)).filter(
    (ip) => !connus.some((a) => a.ip === ip),
  );
  const r = await parPetitsGroupes(libres, 8, async (ip) => {
    const essais = await parPetitsGroupes(REPERES, 3, async (p) =>
        !signal.aborted && (await sonde.port(ip, p, 2500)).repond ? p : 0,
      ),
      ports = essais.filter(Boolean);
    return { ip, ports, nom: box && !signal.aborted ? await sonde.nomDonneParLaBox(box, ip) : '' };
  });
  if (signal.aborted) throw new Refus('Le scan a pris trop de temps. Relance-le.');
  return { trouves: r.filter((x) => x.ports.length || x.nom), essayees: libres.length, dureeMs: Date.now() - debut };
}
export function conclureScan(db: DatabaseSync, t: Tache, brut: unknown): BilanScan {
  const { trouves, essayees, dureeMs } = brut as Brut,
    lieu = lieux(db).find((l) => l.id === t.lieu); // toujours notre propre mesure : un agent ne reçoit jamais ce travail
  if (!lieu?.joignable) throw new Refus('La maison ne répondait pas. Rien n’a pu être vérifié.');
  const avant = new Set(appareils(db, lieu.id).map((a) => a.id));
  for (const x of trouves) inscrire(db, lieu, { ...x, endormi: !x.ports.length });
  const nouveaux = appareils(db, lieu.id).filter((a) => !avant.has(a.id) && !estPersonnel(a)).length,
    analyses = demanderAnalyses(db, lieu.id, !!t.fond);
  if (!t.fond)
    noter(db, {
      lieu: lieu.id,
      appareil: null,
      type: 'Action',
      vif: false,
      titre: 'Scan complet : toutes les adresses sont vérifiées',
      brut: `${essayees} adresses sans fiche, testées sans ping\nnouveaux objets : ${nouveaux || 'aucun'}\n${analyses} appareils à analyser ensuite\ndurée ${duree(dureeMs)}`,
    });
  return { essayees, nouveaux, analyses, dureeMs };
}
