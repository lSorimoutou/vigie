// Les mises à jour des objets : Vigie ne peut pas les faire, chaque fabricant garde la main. Elle rappelle, et prépare le message pour la famille.
// Aucune dépendance : partagé par l'interface et le collecteur.
import { type Appareil, type Champ, mesurable, TYPES, type TypeId } from './regles.ts';

export const MAJ = 'Mises à jour automatiques vérifiées'; // le champ de la fiche
export const VALABLE = 180 * 864e5; // une vérification vaut six mois

const APP = [
  'Ouvre l’app qui sert à le commander, puis sa page de réglages.',
  'Cherche « Mise à jour » ou « Micrologiciel ». C’est parfois dans « Informations ».',
  'S’il y a « Mise à jour automatique », active-la.',
  'Sinon, lance la vérification. Ne débranche rien tant que ce n’est pas fini.',
];
// Le chemin exact change avec la marque : les mots à chercher, eux, sont presque toujours les mêmes.
const ETAPES: Partial<Record<TypeId, string[]>> = {
  box: [
    'La box se met à jour seule, surtout quand elle redémarre.',
    'Choisis un moment où personne ne se sert d’Internet.',
    'Débranche-la dix secondes, puis rebranche-la.',
    'Attends cinq minutes qu’Internet revienne.',
  ],
  repeteur: APP,
  pont: APP,
  camera: APP,
  lampe: APP,
  clim: APP,
  enceinte: [
    'Elle se met à jour seule quand elle reste branchée et reliée au Wi-Fi.',
    'Ouvre son app et regarde si elle est bien en ligne.',
    'Dans ses réglages, « Informations » ou « À propos » montre sa version.',
  ],
  tele: [
    'Avec la télécommande, ouvre « Paramètres », puis « Système » ou « Assistance ».',
    'Cherche « Mise à jour du logiciel ». C’est parfois dans « À propos ».',
    'Active la mise à jour automatique si elle est proposée, puis lance la vérification.',
    'Laisse la télé allumée jusqu’à la fin.',
  ],
  imprimante: [
    'Sur son écran, ouvre les réglages, puis « Maintenance » ou « Configuration ».',
    'Cherche « Mise à jour de l’imprimante ».',
    'Active la mise à jour automatique si elle est proposée, puis lance la vérification.',
    'Laisse-la allumée jusqu’à la fin.',
  ],
};
export const etapes = (type: TypeId) => ETAPES[type];

type Objet = Pick<Appareil, 'personnel' | 'type' | 'nouveau' | 'champs'>;
/** La date notée dans la fiche, « 2026-12-20 ». Vide si elle manque ou n'en est pas une. */
export const verifiee = (a: Pick<Objet, 'champs'>) => {
  const v = a.champs.find((x) => x.nom === MAJ)?.valeur ?? '';
  return /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : '';
};
/** Un objet reconnu, que quelqu'un peut mettre à jour. Jamais un appareil personnel. */
export const suivi = (a: Objet) => mesurable(a) && !!etapes(a.type);
export const aVerifier = (a: Objet, t: number) => suivi(a) && !(t - Date.parse(verifiee(a)) < VALABLE);
export const noterVerifiee = (champs: Champ[], date: string): Champ[] => [
  ...champs.filter((c) => c.nom !== MAJ),
  { nom: MAJ, valeur: date },
];
export const messageFamille = (a: Pick<Appareil, 'nom' | 'type'>) =>
  `Coucou, tu peux regarder si « ${a.nom} » (${TYPES[a.type].nom.toLowerCase()}) est à jour ? Ça prend quelques minutes.\n\n${(etapes(a.type) ?? []).map((x, i) => `${i + 1}. ${x}`).join('\n')}\n\nLes mots peuvent changer un peu. Si tu ne trouves pas, envoie-moi une photo de l’écran. Merci !`;
