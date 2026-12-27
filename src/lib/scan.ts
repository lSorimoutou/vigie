// Le scan complet : toutes les adresses de la maison, sans ping. D'abord celles qui n'ont pas de fiche, puis une analyse par appareil.
import type { DatabaseSync } from 'node:sqlite';
import { agentPresent } from './agents.ts';
import { juger, type Resultat, type Service } from './analyse.ts';
import { type AppareilBase, appareils, jour, lieux, Refus, transaction } from './base.ts';
import { estPersonnel } from './regles.ts';
import { demander, enCours, finies, finir } from './taches.ts';

/** `essayees` : adresses sans fiche testées. null : un agent est sur place, il voit déjà tout le monde. */
export type BilanScan = { essayees: number | null; nouveaux: number; analyses: number; dureeMs: number };
export type LigneScan = {
  id: string;
  ip: string;
  quand: number | null;
  ports: Pick<Service, 'port' | 'protocole' | 'nom' | 'risque'>[];
};
export type LectureScan = {
  enCours: 'attente' | 'recherche' | 'analyses' | null;
  reste: number;
  echec: { fini: number; erreur: string } | null;
  derniere: (BilanScan & { fini: number }) | null;
  lignes: LigneScan[];
  proteges: number;
};
const protege = (a: AppareilBase) => estPersonnel(a) && !a.analysable;
const visibles = (db: DatabaseSync, lieu: string) => appareils(db, lieu).filter((a) => a.ip && a.type !== 'internet');

/** Une analyse par appareil, sauf pour un appareil personnel sans accord. Le scan du jour n'en touche aucun : l'accord vaut pour une demande, pas pour un relevé quotidien. Rend leur nombre. À appeler dans une transaction. */
export function demanderAnalyses(db: DatabaseSync, lieu: string, duJour: boolean): number {
  const l = visibles(db, lieu).filter((a) => (duJour ? !estPersonnel(a) : !protege(a)));
  for (const a of l) demander(db, lieu, a.id, 'analyse', true);
  return l.length;
}
export function demanderScan(db: DatabaseSync, lieu: string, duJour = false) {
  const l = lieux(db).find((x) => x.id === lieu);
  if (!l) throw new Refus('Ce lieu n’existe plus.');
  if (enCours(db, lieu).some((t) => t.genre === 'scan')) return;
  if (l.acces !== 'agent' && !agentPresent(db, lieu)) {
    demander(db, lieu, null, 'scan', duJour);
    demander(db, lieu, null, 'audit', true);
    return;
  } // l'audit pose deux questions de plus, juste après
  // Un agent cherche déjà toutes les adresses chaque minute, sans ping non plus (ARP) : il ne reste que les analyses.
  transaction(db, () => {
    const analyses = demanderAnalyses(db, lieu, duJour),
      id = Number(
        db.prepare("INSERT INTO tache (lieu, genre, etat, t) VALUES (?, 'scan', 'encours', ?)").run(lieu, Date.now())
          .lastInsertRowid,
      );
    finir(db, enCours(db, lieu).find((t) => t.id === id)!, {
      resultat: { essayees: null, nouveaux: 0, analyses, dureeMs: 0 } satisfies BilanScan,
    });
  });
}

const HEURE = 36e5;
/** Chaque minute : un scan par jour et par maison, 24 heures après le dernier, même lancé à la main. Après un échec, nouvel essai 3 heures plus tard. */
export function scansDuJour(db: DatabaseSync, t = Date.now()) {
  for (const l of lieux(db)) {
    if (!l.joignable || !l.inventorie || enCours(db, l.id).length) continue;
    const d = finies(db, l.id, 'scan', null, 1)[0];
    if (!d || t - (d.fini ?? d.t) >= (d.etat === 'fait' ? 24 : 3) * HEURE) demanderScan(db, l.id, true);
  }
}

/** Les ports ouverts de toute la maison, d'après la dernière analyse de chaque appareil. Rien n'est recopié : si un appareil devient personnel, tout part avec ses analyses. */
export function lireScan(db: DatabaseSync, lieu: string): LectureScan {
  if (!lieux(db).some((l) => l.id === lieu)) throw new Refus('Ce lieu n’existe plus.');
  const taches = enCours(db, lieu),
    scan = taches.find((t) => t.genre === 'scan'),
    reste = taches.filter((t) => t.genre === 'analyse').length;
  const l = finies(db, lieu, 'scan'),
    bonne = l.find((t) => t.etat === 'fait'),
    apps = visibles(db, lieu);
  return {
    enCours: scan ? (scan.etat === 'attente' ? 'attente' : 'recherche') : reste ? 'analyses' : null,
    reste,
    echec: l[0]?.etat === 'echec' ? { fini: l[0].fini ?? l[0].t, erreur: l[0].erreur } : null,
    derniere: bonne ? { ...(bonne.resultat as BilanScan), fini: bonne.fini ?? bonne.t } : null,
    proteges: apps.filter(protege).length,
    lignes: apps
      .filter((a) => !protege(a))
      .map((a) => {
        const t = finies(db, lieu, 'analyse', a.id).find((x) => x.etat === 'fait'),
          quand = t ? (t.fini ?? t.t) : null;
        return {
          id: a.id,
          ip: a.ip,
          quand: quand && estPersonnel(a) ? jour(quand) : quand,
          ports: t
            ? ((t.resultat as Resultat | null)?.services ?? []).map(({ port, protocole, nom, risque }) => ({
                port,
                protocole,
                nom,
                risque,
              }))
            : portsVus(a),
        };
      })
      .sort((a, b) => Number(a.ip.split('.')[3]) - Number(b.ip.split('.')[3])),
  };
}
/** Sans analyse, il reste les ports remarqués le jour où Vigie l'a trouvé. */
export const portsVus = (a: AppareilBase) => {
  const tous = a.ports.map((port) => ({ port, protocole: 'tcp' as const }));
  return tous.map((o) => {
    const { nom, risque } = juger(a.type, o, tous);
    return { ...o, nom, risque };
  });
};
