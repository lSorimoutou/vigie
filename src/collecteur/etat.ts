// Ce que le collecteur décide après un tour de mesures. Fonction pure : aucune horloge, aucun réseau, aucune base.
import type { Fait } from '../lib/alertes.ts';
import { type Appareil, calculer, censeRepondre, type Etat, mesurable, type TypeEvenement } from '../lib/regles.ts';

export const ABSENCES = 3; // trois silences de suite, soit environ 3 minutes
export const MINUTES_BOX = 10; // la box, elle, n'est lue que toutes les 10 minutes : une panne se voit en 20 à 30 minutes
export type Suivi = Appareil & { echecs: number };
export type Mesure = { repond: boolean; latence: number | null };
export type NouvelEvenement = {
  appareil: string | null;
  type: TypeEvenement;
  vif: boolean;
  titre: string;
  brut: string;
  finit?: Fait; // le genre d'alerte que ce retour range
};
export type Tour = {
  appareils: { id: string; etat: Etat; echecs: number; latence: number | null }[];
  lieu: { joignable: boolean; echecs: number };
  evenements: NouvelEvenement[];
};

/** `parBox` : les mesures viennent de la liste de la box, pour les seuls appareils muets. Le lieu répond, puisqu'elle a répondu. */
export function tourSuivant(
  lieu: { joignable: boolean; echecs: number },
  apps: Suivi[],
  mesures: Map<string, Mesure>,
  parBox = false,
): Tour {
  const pas = parBox ? MINUTES_BOX : 1,
    seuil = ABSENCES * pas; // `echecs` se lit toujours en minutes
  const suivis = apps.filter((a) => a.type !== 'internet' && mesures.has(a.id));
  const evenements: NouvelEvenement[] = [];
  const quelquUn = suivis.some((a) => mesures.get(a.id)?.repond);

  // Plus rien ne répond : on ne peut pas savoir qui est en panne. Les états restent figés tels quels.
  if (suivis.length && !quelquUn && !parBox) {
    const echecs = lieu.echecs + 1,
      perdu = lieu.joignable && echecs >= ABSENCES;
    if (perdu)
      evenements.push({
        appareil: null,
        type: 'Lieu injoignable',
        vif: true,
        titre: 'Lieu injoignable',
        brut: 'plus aucune réponse\ncause inconnue : relais, box ou Internet',
      });
    return { appareils: [], lieu: { joignable: lieu.joignable && !perdu, echecs }, evenements };
  }
  if (!lieu.joignable)
    evenements.push({
      appareil: null,
      type: 'Retour',
      vif: false,
      titre: 'Lieu de nouveau joignable',
      brut: `silence d’environ ${lieu.echecs} min`,
      finit: 'injoignable',
    });

  const apres = apps.map((a): Suivi => {
    if (a.type === 'internet') return { ...a, etat: 'ligne', echecs: 0 };
    const m = mesures.get(a.id);
    if (!m) return a; // muet, ou ajouté pendant le tour
    if (m.repond) return { ...a, etat: 'ligne', echecs: 0, latence: m.latence };
    // Plafonné pour un appareil personnel : le compteur dirait sinon depuis quand son propriétaire est parti.
    const echecs = censeRepondre(a) ? a.echecs + pas : Math.min(a.echecs + pas, seuil);
    const etat: Etat = echecs < seuil ? a.etat : censeRepondre(a) ? 'panne' : 'silencieux';
    return { ...a, etat, echecs, latence: null };
  });

  // Une seule ligne par panne : la cause. Les appareils touchés sont dans le détail.
  const calcules = calculer(apres);
  for (const a of calcules) {
    const avant = apps.find((x) => x.id === a.id)!;
    if (!censeRepondre(a) || a.type === 'internet') continue; // jamais d'heure de présence d'un appareil personnel
    if (avant.etat !== 'panne' && a.etat === 'panne') {
      // Ni téléphone, ni appareil à reconnaître : cette ligne porte l'heure, elle dirait qui était là.
      const touches = calcules.filter((x) => x.cause === a.id && mesurable(x)).map((x) => `{${x.id}}`);
      evenements.push({
        appareil: a.id,
        type: 'Panne',
        vif: true,
        titre: `{${a.id}} : en panne`,
        brut: `${ABSENCES} absences de suite${parBox ? '\nla box ne le voit plus connecté' : ''}${touches.length ? `\ntouchés : ${touches.join(', ')}` : ''}`,
      });
    } else if (avant.etat === 'panne' && a.etat === 'ligne') {
      evenements.push({
        appareil: a.id,
        type: 'Retour',
        vif: false,
        titre: `{${a.id}} : de retour`,
        brut: `absence d’environ ${avant.echecs} min`,
        finit: 'panne',
      });
    }
  }
  return {
    appareils: apres.map(({ id, etat, echecs, latence }) => ({ id, etat, echecs, latence })),
    lieu: { joignable: true, echecs: 0 },
    evenements,
  };
}

export type Qualite = { fenetre?: { ms: number; pertes: number }[]; lentDepuis?: number };
const MINUTES = 10,
  ECART = 30; // en dessous de 30 ms d'écart, une latence doublée ne se sent pas (4 ms devenues 9)
/** Connexion lente : pendant 10 minutes, latence doublée ou plus de 5 % de pertes. La médiane ignore un pic isolé. */
export function qualiteSuivante(
  q: Qualite,
  mesure: { ms: number; pertes: number } | null,
  habitude: number | null,
  t: number,
): { qualite: Qualite; evenements: NouvelEvenement[] } {
  if (!mesure) return { qualite: { ...q, fenetre: [] }, evenements: [] };
  const fenetre = [...(q.fenetre ?? []), mesure].slice(-MINUTES);
  if (fenetre.length < MINUTES) return { qualite: { ...q, fenetre }, evenements: [] };
  const ms = fenetre.map((x) => x.ms).sort((a, b) => a - b)[MINUTES >> 1],
    pertes = Math.round(fenetre.reduce((s, x) => s + x.pertes, 0) / MINUTES);
  // Pour revenir à la normale il faut redescendre nettement : sinon une latence qui oscille enverrait un e-mail à chaque fois.
  const fois = q.lentDepuis ? 1.5 : 2,
    lent = pertes > 5 || (habitude !== null && ms > habitude * fois && ms > habitude + ECART);
  const brut = `latence ${ms} ms${habitude === null ? '' : `, d’habitude ${habitude} ms`}\npertes ${pertes} %`;
  if (lent && !q.lentDepuis)
    return {
      qualite: { fenetre, lentDepuis: t },
      evenements: [{ appareil: null, type: 'Connexion', vif: true, titre: 'Connexion lente ou instable', brut }],
    };
  if (!lent && q.lentDepuis)
    return {
      qualite: { fenetre },
      evenements: [
        {
          appareil: null,
          type: 'Connexion',
          vif: false,
          titre: 'Connexion revenue à la normale',
          brut: `après environ ${Math.round((t - q.lentDepuis) / 6e4)} min\n${brut}`,
          finit: 'lente',
        },
      ],
    };
  return { qualite: { ...q, fenetre }, evenements: [] };
}
