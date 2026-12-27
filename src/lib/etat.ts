// Tout ce que l'interface affiche, en une fois.
import { agentsPublics, portePublique } from './agents.ts';
import { appareils, base, evenements, latences24h, lieux, lireReglage } from './base.ts';
import { branchements, protections } from './box.ts';
import { courrielPublic } from './courriel.ts';
import { lireRegles } from './moteur.ts';
import { origine } from './session.ts';
import { resumeAlertes } from './suivi.ts';
import { enCours } from './taches.ts';
import { liveboxPublique, volumes7j } from './volume.ts';

export function etatComplet() {
  const db = base();
  return {
    maintenant: Date.now(),
    collecteurVu: Number(lireReglage(db, 'collecteur_vu') ?? 0),
    lieux: lieux(db).map(({ id, nom, plage, acces, site, joignable, vuA, inventorie }) => ({
      id,
      nom,
      plage,
      acces,
      site,
      joignable,
      vuA,
      inventorie,
      livebox: liveboxPublique(db, id),
      protections: protections(db, id),
      branche: branchements(db, id),
      taches: enCours(db, id).map((t) => ({ genre: t.genre, appareil: t.appareil, etat: t.etat })),
    })),
    appareils: appareils(db),
    evenements: evenements(db),
    latences: latences24h(db),
    volumes: volumes7j(db),
    alertes: resumeAlertes(db),
    regles: lireRegles(db),
    courriel: courrielPublic(db),
    agents: agentsPublics(db),
    porte: portePublique(db),
    motDePasse: origine(),
  };
}
export type EtatComplet = ReturnType<typeof etatComplet>;
