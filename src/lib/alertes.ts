// Les règles d'alerte : ce que Vigie sait remarquer, les niveaux, et les règles de départ.
// Aucune dépendance : partagé par l'interface et le collecteur. L'application des règles est dans moteur.ts.
import type { TypeEvenement } from './regles.ts';

export type Niveau = 0 | 1 | 2 | 3 | 4;
export const NIVEAUX: { nom: string; sens: string }[] = [
  { nom: 'Information', sens: 'Noté dans le journal, rien à faire.' },
  { nom: 'Faible', sens: 'Bon à savoir. Regarde quand tu as un moment.' },
  { nom: 'Moyen', sens: 'À regarder dans la journée.' },
  { nom: 'Élevé', sens: 'À regarder tout de suite.' },
  { nom: 'Critique', sens: 'Sans doute une attaque. Agis maintenant.' },
];

type Def = {
  nom: string;
  quand: string /** ce que `seuil` compte dans un seul événement ; sinon il compte les événements */;
  unite?: string;
  exige?: 'agent' | 'box' /** les répétitions se comptent sur toute la maison */;
  ensemble?: true;
  type?: TypeEvenement;
  faire?: string[] /** les premiers gestes, du plus simple au plus fort */;
};
/** Une liste fermée : une règle ne peut porter que sur ce que Vigie remarque vraiment. */
export const FAITS = {
  nouveau: {
    nom: 'Un nouvel appareil arrive',
    quand: 'Vu deux fois de suite sur le réseau.',
    ensemble: true,
    type: 'Nouvel appareil',
    faire: [
      'Ouvre sa fiche, et donne-lui un nom si tu le reconnais.',
      'Sinon, demande à la maison si quelqu’un a un nouvel objet.',
      'Si personne ne le connaît, change le mot de passe du Wi-Fi.',
    ],
  },
  annonce: {
    nom: 'Un objet annonce un nouveau service',
    quand: 'Il le dit à tout le réseau, et ne le faisait pas la première semaine.',
    exige: 'agent',
    faire: [
      'Un réglage ou une mise à jour récente suffit souvent à l’expliquer.',
      'Sinon, analyse-le pour voir ce qu’il ouvre.',
    ],
  },
  balayage: {
    nom: 'Un appareil cherche les autres',
    quand: 'Il interroge au moins 40 adresses en une minute, comme le fait nmap au début d’un scan.',
    unite: 'adresses',
    exige: 'agent',
    faire: [
      'Demande si quelqu’un a lancé une application de réseau ou un essai.',
      'Si l’appareil est inconnu, change le mot de passe du Wi-Fi.',
      'S’il est connu et que personne n’a rien lancé, éteins-le : il est peut-être piraté.',
    ],
  },
  ports: {
    nom: 'Un appareil essaie les portes de l’agent',
    quand: 'Il frappe à au moins 10 ports différents en une minute.',
    unite: 'ports',
    exige: 'agent',
    faire: [
      'Demande si quelqu’un a lancé une application de réseau ou un essai.',
      'Si l’appareil est inconnu, change le mot de passe du Wi-Fi.',
      'S’il est connu et que personne n’a rien lancé, éteins-le : il est peut-être piraté.',
    ],
  },
  honeypot: {
    nom: 'Un appareil touche le honeypot',
    quand: 'Il ouvre un faux service, que personne n’a de raison d’utiliser.',
    unite: 'tentatives',
    exige: 'agent',
    type: 'Honeypot',
    faire: [
      'Demande si quelqu’un a branché un objet ce jour-là, ou fait un essai.',
      'Si personne ne connaît cet appareil, change le mot de passe du Wi-Fi.',
    ],
  },
  dhcp: {
    nom: 'Un appareil distribue des adresses',
    quand: 'Il prend le rôle de la box.',
    exige: 'agent',
    faire: [
      'Cherche un répéteur ou une box ajoutés récemment : c’est la raison la plus courante.',
      'Débranche cet appareil, puis vérifie que la maison a toujours Internet.',
      'S’il doit rester, coupe le DHCP dans ses réglages.',
    ],
  },
  usurpation: {
    nom: 'Un appareil se fait passer pour la box',
    quand: 'Une autre machine répond à son adresse.',
    exige: 'agent',
    faire: [
      'Ne tape aucun mot de passe sur ce réseau pour l’instant.',
      'Débranche l’appareil cité. S’il est inconnu, change le mot de passe du Wi-Fi.',
      'Redémarre la box, puis regarde si l’alerte revient.',
    ],
  },
  ouverture: {
    nom: 'La box s’ouvre vers Internet',
    quand: 'Une ouverture jamais vue apparaît dans la box.',
    exige: 'box',
    faire: [
      'Demande si quelqu’un a réglé un jeu, une caméra ou un accès à distance.',
      'Si personne ne sait, ferme cette ouverture dans les réglages de la box.',
      'Sans la TV d’Orange, coupe aussi l’UPnP : les objets ne pourront plus ouvrir la box tout seuls. Avec elle, laisse-le : le décodeur s’en sert.',
    ],
  },
  parefeu: {
    nom: 'Le pare-feu de la box change',
    quand: 'Son niveau n’est plus celui d’avant.',
    exige: 'box',
    faire: [
      'Demande si quelqu’un a changé les réglages de la box.',
      'Si personne ne l’a fait, remets le niveau d’avant et change le mot de passe de la box.',
    ],
  },
  service: {
    nom: 'Un nouveau service est ouvert',
    quand: 'Une analyse ou le scan du jour trouve un port jamais vu.',
    faire: [
      'Ouvre l’analyse de l’appareil pour voir ce qui s’est ouvert.',
      'Un réglage ou une mise à jour récente suffit souvent à l’expliquer.',
      'Sinon, coupe ce service dans les réglages de l’objet.',
    ],
  },
  volume: {
    nom: 'Un objet envoie beaucoup',
    quand: 'Cinq fois plus que d’habitude en une journée.',
    exige: 'box',
    type: 'Volume',
    faire: [
      'Cherche une raison simple : mise à jour, sauvegarde, longue vidéo.',
      'Regarde si ça recommence demain.',
      'Si oui, change son mot de passe et mets-le à jour.',
    ],
  },
  panne: {
    nom: 'Un appareil tombe en panne',
    quand: 'Après 3 absences de suite.',
    type: 'Panne',
    faire: [
      'Vérifie qu’il est branché et allumé.',
      'Regarde sur la carte si un appareil avant lui est coupé.',
      'Éteins-le dix secondes, puis rallume-le.',
    ],
  },
  injoignable: {
    nom: 'La maison ne répond plus',
    quand: 'Après 3 minutes de silence. L’e-mail attend 15 minutes.',
    type: 'Lieu injoignable',
    faire: [
      'Demande si Internet marche à la maison.',
      'Si oui, regarde le relais VPN s’il y en a un, puis le serveur de Vigie.',
    ],
  },
  lente: {
    nom: 'La connexion devient mauvaise',
    quand: 'Lente ou instable pendant 10 minutes.',
    type: 'Connexion',
    faire: ['Lance un test de connexion depuis la carte.', 'Si ça dure plus d’une heure, redémarre la box.'],
  },
  muet: {
    nom: 'Un agent ne répond plus',
    quand: 'Après 15 minutes sans nouvelles, ou dès qu’il n’entend plus le réseau.',
    type: 'Surveillance',
    faire: ['Vérifie que la machine de l’agent est allumée et reliée à Internet.', 'Si elle l’est, redémarre-la.'],
  },
  maj: {
    nom: 'Une mise à jour demande ton attention',
    quand: 'Celle d’un agent échoue, ou c’est le rappel du trimestre.',
    type: 'Mise à jour',
    faire: [
      'Lis le détail : il dit quel appareil est concerné.',
      'Ouvre Réglages, puis « Mises à jour » ou « Agents ».',
    ],
  },
  trame: {
    nom: 'Une ligne passe dans le journal du réseau',
    quand: 'Un objet envoie ce que tu précises. Une alerte par appareil et par jour.',
    unite: 'messages en une minute',
    exige: 'agent',
    faire: ['Lis le détail : quel objet, et quel message.', 'Si c’est normal, ajoute-le aux exceptions de la règle.'],
  },
  tout: { nom: 'N’importe lequel de ces événements', quand: 'Utile avec un mot à chercher, par exemple « nmap ».' },
} satisfies Record<string, Def>;
export type Fait = keyof typeof FAITS;
export const defDe = (f: Fait): Def => FAITS[f];
export const estFait = (v: unknown): v is Fait => typeof v === 'string' && Object.hasOwn(FAITS, v);
/** Le fait d'un événement à voir, quand son type suffit à le dire. Une alerte « Sécurité » donne le sien. */
export const faitDuType = (t: TypeEvenement) => (Object.keys(FAITS) as Fait[]).find((f) => defDe(f).type === t);

/** `qui` : '' tout le monde, 'important', 'inconnu', ou l'identifiant d'un appareil. `de` et `a` : des heures, égales pour toute la journée. */
export type Regle = {
  id: string;
  nom: string;
  actif: boolean;
  fait: Fait;
  qui: string;
  contient: string;
  seuil: number;
  minutes: number;
  de: number;
  a: number;
  fuseau: string;
  niveau: Niveau;
  mail: boolean;
  sauf: string[];
};
const depart = (
  id: string,
  nom: string,
  fait: Fait,
  niveau: Niveau,
  mail: boolean,
  plus: Partial<Regle> = {},
): Regle => ({
  id,
  nom,
  actif: true,
  fait,
  qui: '',
  contient: '',
  seuil: 1,
  minutes: 60,
  de: 0,
  a: 0,
  fuseau: 'UTC',
  niveau,
  mail,
  sauf: [],
  ...plus,
});
export const DEPART: Regle[] = [
  depart('nmap', 'Scan nmap', 'tout', 4, true, { contient: 'nmap' }),
  depart('usurpation', 'Fausse box', 'usurpation', 4, true),
  depart('honeypot-insiste', 'Honeypot attaqué', 'honeypot', 4, true, { seuil: 10 }),
  depart('balayage', 'Réseau fouillé', 'balayage', 3, true),
  depart('ports', 'Portes de l’agent essayées', 'ports', 3, true),
  depart('honeypot', 'Honeypot touché', 'honeypot', 3, true),
  depart('dhcp', 'Second distributeur d’adresses', 'dhcp', 3, true),
  depart('ouverture', 'Box ouverte vers Internet', 'ouverture', 3, true),
  depart('panne-importante', 'Panne d’un appareil important', 'panne', 2, true, { qui: 'important' }),
  depart('nouveaux', 'Plusieurs nouveaux appareils', 'nouveau', 2, true, { seuil: 3 }),
  depart('volume', 'Envoi inhabituel', 'volume', 2, true),
  depart('parefeu', 'Pare-feu changé', 'parefeu', 2, true),
  depart('service', 'Nouveau service ouvert', 'service', 2, false),
  depart('muet', 'Agent muet', 'muet', 2, true),
  depart('injoignable', 'Maison injoignable', 'injoignable', 2, false),
  depart('nouveau', 'Nouvel appareil', 'nouveau', 1, true),
  depart('lente', 'Connexion lente', 'lente', 1, true),
  depart('panne', 'Panne d’un autre appareil', 'panne', 1, false),
  depart('maj', 'Mises à jour', 'maj', 1, true),
  depart('annonce', 'Nouvelle annonce sur le réseau', 'annonce', 0, false),
];

/** Sans rien préciser, elle signalerait tout ce qui passe : elle attend. */
export const tropLarge = (r: Pick<Regle, 'fait' | 'contient' | 'seuil' | 'qui'>) =>
  r.fait === 'trame' && !r.contient && r.seuil <= 1 && !r.qui;
export const heures = (r: Pick<Regle, 'de' | 'a'>, h: number) =>
  r.de === r.a || (r.de < r.a ? h >= r.de && h < r.a : h >= r.de || h < r.a);
/** « Au moins 10 tentatives. Entre 22 h et 6 h. Sauf 2 appareils. » : ce qui s'ajoute au fait. */
export function preciser(r: Regle, nom: (id: string) => string | undefined): string {
  const { unite } = defDe(r.fait);
  return [
    r.qui === 'important'
      ? 'Appareils importants seulement.'
      : r.qui === 'inconnu'
        ? 'Appareils inconnus seulement.'
        : r.qui
          ? `Seulement « ${nom(r.qui) ?? 'appareil retiré'} ».`
          : '',
    r.contient && `Contient « ${r.contient} ».`,
    r.seuil > 1 && (unite ? `Au moins ${r.seuil} ${unite}.` : `Au moins ${r.seuil} fois en ${r.minutes} min.`),
    r.de !== r.a && `Entre ${r.de} h et ${r.a} h.`,
    r.sauf.length > 0 &&
      `Sauf ${r.sauf.length === 1 ? `« ${nom(r.sauf[0]) ?? 'appareil retiré'} »` : `${r.sauf.length} appareils`}.`,
  ]
    .filter(Boolean)
    .join(' ');
}

// ---- Le suivi : où en est une alerte, puis ce qu'on en a conclu ----

export type Statut = 'nouvelle' | 'vue' | 'enquete' | 'probleme' | 'normal' | 'faux' | 'inconnu' | 'retablie';
export const STATUTS: Record<Statut, { nom: string; sens: string }> = {
  nouvelle: { nom: 'Nouvelle', sens: 'Personne ne l’a encore regardée.' },
  vue: { nom: 'Vue', sens: 'Tu sais qu’elle existe. Elle reste à traiter.' },
  enquete: { nom: 'En cours', sens: 'Tu cherches ce qui s’est passé.' },
  probleme: { nom: 'Vrai problème', sens: 'C’était une attaque ou une panne, et c’est réglé.' },
  normal: { nom: 'Normal', sens: 'C’est bien arrivé, mais sans danger : un essai, un achat.' },
  faux: { nom: 'Faux positif', sens: 'Vigie s’est trompée.' },
  inconnu: { nom: 'Sans conclusion', sens: 'Rien de sûr. Tu la ranges quand même.' },
  retablie: { nom: 'Rétablie seule', sens: 'Tout est revenu sans rien faire.' },
};
export const OUVERTS: Statut[] = ['nouvelle', 'vue', 'enquete'];
/** Celles que tu choisis. « Rétablie seule » vient toujours de Vigie. */
export const CONCLUSIONS: Statut[] = ['probleme', 'normal', 'faux', 'inconnu'];
export const estStatut = (v: unknown): v is Statut => typeof v === 'string' && Object.hasOwn(STATUTS, v);
/** Une analyse ou un test que tu as lancé garde son niveau dans les journaux, mais ce n'est pas une alerte à suivre. */
export const estAlerte = (e: { niveau: number; type: string }) => e.niveau > 0 && e.type !== 'Action';
export const estOuverte = (e: { niveau: number; type: string; statut: Statut }) =>
  estAlerte(e) && OUVERTS.includes(e.statut);
/** La même chose qu'`estAlerte` et `estOuverte`, pour une requête. */
export const SQL_ALERTE = "niveau > 0 AND type <> 'Action'";
export const SQL_OUVERTE = `${SQL_ALERTE} AND statut IN (${OUVERTS.map((s) => `'${s}'`).join(', ')})`;
