// Règles de la carte : pannes en cascade, cause unique, refus des boucles, vie privée du journal.
// Aucune dépendance (alertes.ts ne donne que des types) : partagé par l'interface, l'API et le collecteur.

import type { Fait, Niveau, Statut } from './alertes.ts';

export type Etat = 'ligne' | 'silencieux' | 'panne' | 'touche';
export type Vue = 'dependance' | 'famille' | 'piece' | 'box';
export type Champ = { nom: string; valeur: string };
export type Position = { x: number; y: number };

export type Appareil = {
  id: string;
  lieu: string;
  nom: string;
  type: TypeId;
  parent: string | null;
  piece: string;
  ip: string;
  nomReseau: string;
  important: boolean;
  dort: boolean;
  isole: boolean;
  personnel: boolean;
  analysable: boolean; // un appareil personnel ne s'analyse qu'avec cet accord
  autorise: boolean; // peut toucher le honeypot sans alerte
  nouveau: boolean;
  manuel: boolean;
  muet: boolean; // n'a encore jamais répondu à Vigie : son silence ne prouve rien
  etat: Etat;
  latence: number | null;
  vu: number; // première apparition
  champs: Champ[];
  positions: Partial<Record<Vue, Position>>;
};
export type AppareilCalcule = Appareil & { cause: string | null };
/** `relais` : Vigie joint la maison elle-même, sur place ou par un VPN (le nom date du premier relais). `agent` : un programme sur place envoie ce qu'il voit. `site` : numéro 4via6, quand deux maisons ont les mêmes adresses. */
export type Lieu = {
  id: string;
  nom: string;
  plage: string;
  acces: 'relais' | 'agent';
  site: number | null;
  joignable: boolean;
  vuA: number | null;
};
export type Evenement = {
  id: number;
  lieu: string;
  appareil: string | null;
  t: number;
  type: TypeEvenement;
  vif: boolean;
  titre: string;
  brut: string; // vif : au moins un niveau « Faible »
  niveau: Niveau;
  fait: Fait | '';
  regle: string; // la règle qui a décidé, '' si aucune
  statut: Statut; // ne veut rien dire au niveau 0
};
export type TypeEvenement =
  | 'Panne'
  | 'Retour'
  | 'Nouvel appareil'
  | 'Lieu injoignable'
  | 'Connexion'
  | 'Volume'
  | 'Sécurité'
  | 'Honeypot'
  | 'Surveillance'
  | 'Mise à jour'
  | 'Changement'
  | 'Action';
export const TYPES_EVENEMENT: TypeEvenement[] = [
  'Panne',
  'Retour',
  'Nouvel appareil',
  'Lieu injoignable',
  'Connexion',
  'Volume',
  'Sécurité',
  'Honeypot',
  'Surveillance',
  'Mise à jour',
  'Changement',
  'Action',
];

export const TYPES = {
  internet: {
    nom: 'Internet',
    famille: 'reseau',
    effet: 'Plus d’Internet pour toute la maison, et Vigie ne la voit plus.',
  },
  box: { nom: 'Box', famille: 'reseau', effet: 'Plus d’Internet ni de Wi-Fi à la maison.' },
  repeteur: { nom: 'Répéteur', famille: 'reseau', effet: 'Plus de Wi-Fi dans cette partie de la maison.' },
  pont: { nom: 'Pont', famille: 'reseau', effet: 'Les objets reliés à ce pont ne répondent plus.' },
  tele: { nom: 'Télé', famille: 'objets', effet: 'Plus de télé en ligne.' },
  camera: { nom: 'Caméra', famille: 'objets', effet: 'Plus d’images ni d’alertes de la caméra.' },
  lampe: { nom: 'Lampe', famille: 'objets', effet: 'Plus de commande à distance. L’interrupteur marche toujours.' },
  clim: {
    nom: 'Climatiseur',
    famille: 'objets',
    effet: 'Plus de réglage à distance. La télécommande marche toujours.',
  },
  enceinte: { nom: 'Enceinte', famille: 'objets', effet: 'Plus de musique ni de commandes vocales.' },
  imprimante: { nom: 'Imprimante', famille: 'objets', effet: 'Plus d’impression sans fil.' },
  ordi: { nom: 'Ordinateur', famille: 'ordis', effet: 'Plus d’Internet sur cet ordinateur.' },
  tel: { nom: 'Téléphone', famille: 'tels', effet: 'Passe sur le réseau mobile, s’il en a un.' },
  tablette: { nom: 'Tablette', famille: 'tels', effet: 'Plus d’Internet sur cette tablette.' },
  serveur: { nom: 'Serveur', famille: 'ordis', effet: 'Les services de ce serveur ne répondent plus.' },
  inconnu: { nom: 'Inconnu', famille: 'autres', effet: 'On ne sait pas encore à quoi il sert.' },
} as const;
export type TypeId = keyof typeof TYPES;
export const FAMILLES: [string, string][] = [
  ['reseau', 'Équipements réseau'],
  ['objets', 'Objets connectés'],
  ['ordis', 'Ordinateurs'],
  ['tels', 'Téléphones et tablettes'],
  ['autres', 'À reconnaître'],
];
export const ETATS: Record<Etat, string> = {
  ligne: 'En ligne',
  silencieux: 'Silencieux',
  panne: 'En panne',
  touche: 'Touché par une panne',
};

/** Le nom donné faute de mieux : « Climatiseur », puis « Climatiseur 2 ». Un inconnu porte la fin de son adresse, seul repère qu'on ait. */
export function nomParDefaut(type: TypeId, ip: string, pris: string[]): string {
  const n = type === 'inconnu' ? `Appareil ${ip.split('.')[3] ?? ''}`.trim() : TYPES[type].nom;
  for (let i = 1; ; i++) {
    const essai = i === 1 ? n : `${n} ${i}`;
    if (!pris.includes(essai)) return essai;
  }
}
/** Première idée du type, d'après le nom donné par la box et les ports ouverts. Toujours modifiable dans la fiche. */
export function deviner(nom: string, ports: number[]): { type: TypeId; personnel: boolean } {
  const n = nom.toLowerCase(),
    a = (p: number) => ports.includes(p),
    mot = (m: string) => new RegExp(`(^|[-_])(${m})([-_]|$)`).test(n);
  if (a(8009) || mot('tv|chromecast|bravia')) return { type: 'tele', personnel: false };
  if (/ipad|tablet/.test(n)) return { type: 'tablette', personnel: true };
  if (/iphone|android|galaxy|pixel|redmi|xiaomi|huawei|oneplus/.test(n)) return { type: 'tel', personnel: true };
  // La box coupe parfois « MacBook Air de… » en « air-de-… ».
  if (/macbook|imac|laptop|desktop/.test(n) || mot('air|mac|mbp|mba|pc')) return { type: 'ordi', personnel: true };
  if (a(62078)) return { type: 'tel', personnel: true };
  if (a(9100) || a(631) || /^(hp[0-9a-f]{6}|epson|canon|brother)/.test(n))
    return { type: 'imprimante', personnel: false };
  if (a(6444)) return { type: 'clim', personnel: false };
  if (a(55443) || a(4070)) return { type: 'enceinte', personnel: false };
  if (a(554)) return { type: 'camera', personnel: false };
  return { type: 'inconnu', personnel: false };
}
const MOTS: Record<string, string> = {
  iphone: 'iPhone',
  ipad: 'iPad',
  macbook: 'MacBook',
  imac: 'iMac',
  pc: 'PC',
  tv: 'TV',
  de: 'de',
  du: 'du',
  des: 'des',
  la: 'la',
  le: 'le',
};
/** « macbook-pro-de-lea » devient « MacBook Pro de Lea ». Un nom d'usine (« hp7c57… », « device-81 ») laisse la place au type. */
export function nomLisible(nom: string, type: TypeId, ip: string, pris: string[]): string {
  const usine = /^(device|android|host|unknown)[-_]?\w*$/i.test(nom) || /(?=[0-9a-f]*\d)[0-9a-f]{8,}/i.test(nom);
  if (!nom || (usine && type !== 'inconnu')) return nomParDefaut(type, ip, pris);
  const mots = nom.toLowerCase().split(/[-_]+/).filter(Boolean);
  if (type === 'ordi' && mots[0] === 'air') mots.unshift('macbook');
  const n = mots
    .map((m, i) => (i && MOTS[m] ? MOTS[m] : MOTS[m]?.match(/[A-Z]/) ? MOTS[m] : m[0].toUpperCase() + m.slice(1)))
    .join(' ');
  return n || nomParDefaut(type, ip, pris);
}
/** Un nom que personne n'a choisi peut suivre le type. */
export const estNomParDefaut = (nom: string, type: TypeId) =>
  nom === 'Nouvel appareil' ||
  /^Appareil( \d+)*$/.test(nom) ||
  (nom.startsWith(TYPES[type].nom) && /^( \d+)?$/.test(nom.slice(TYPES[type].nom.length)));

type Noeud = { id: string; parent: string | null };

/** Tout ce qui se trouve derrière un appareil. L'ensemble « vus » protège d'une boucle. */
export function derriere<T extends Noeud>(apps: T[], id: string): T[] {
  const vus = new Set([id]),
    suite: T[] = [];
  for (const file = [id]; file.length; ) {
    const p = file.shift()!;
    for (const a of apps)
      if (a.parent === p && !vus.has(a.id)) {
        vus.add(a.id);
        suite.push(a);
        file.push(a.id);
      }
  }
  return suite;
}

export function lienPossible(apps: (Noeud & { type: string })[], enfant: string, parent: string): boolean {
  const e = apps.find((a) => a.id === enfant);
  return (
    !!e &&
    e.type !== 'internet' &&
    enfant !== parent &&
    apps.some((a) => a.id === parent) &&
    !derriere(apps, enfant).some((a) => a.id === parent)
  );
}

/** Une panne ne compte que pour un appareil censé répondre tout le temps. */
export const censeRepondre = (a: Pick<Appareil, 'dort' | 'isole' | 'personnel' | 'nouveau' | 'type'>) =>
  !a.dort && !a.isole && !estPersonnel(a) && !a.nouveau;

/** Téléphone, tablette ou ordinateur : personnel même si personne n'a coché la case. */
export const estPersonnel = (a: Pick<Appareil, 'personnel' | 'type'>) =>
  a.personnel || a.type === 'tel' || a.type === 'tablette' || a.type === 'ordi';
/** Une caméra qui ignore le ping et n'ouvre aucun port : seuls la box ou un agent peuvent dire si elle est là. */
export const estMuet = (a: Pick<Appareil, 'muet' | 'personnel' | 'type'>) => a.muet && !estPersonnel(a);
/** Un historique de latence dirait quand un appareil est là. Un inconnu peut se révéler être un téléphone : pas de mesure non plus. */
export const mesurable = (a: Pick<Appareil, 'personnel' | 'type' | 'nouveau'>) =>
  !estPersonnel(a) && !a.nouveau && a.type !== 'inconnu' && a.type !== 'internet';

/** Le volume n'est compté que pour les objets : la box et les répéteurs portent le trafic de tout le monde, téléphones compris. */
export const comptable = (a: Pick<Appareil, 'personnel' | 'type' | 'nouveau'>) =>
  mesurable(a) && a.type !== 'box' && a.type !== 'repeteur';

/** Un total par jour. null : aucun chiffre ce jour-là. `signale` : une alerte est partie. */
export type JourVolume = {
  jour: string;
  envoye: number | null;
  recu: number | null;
  habitude: { envoye: number; recu: number } | null;
  signale: boolean;
};
// À régler ici si les alertes sont trop fréquentes, ou trop rares.
export const FOIS_HABITUDE = 5,
  PLANCHER_ALERTE = 100e6,
  JOURS_HABITUDE = 30,
  JOURS_MINIMUM = 5;
/** Beaucoup plus que d'habitude, et assez pour que ça compte. Sans habitude connue, jamais. */
export const inhabituel = (octets: number, habitude: number | null) =>
  habitude !== null && octets > Math.max(FOIS_HABITUDE * habitude, PLANCHER_ALERTE);
/** « 3,8 Go », « 300 Mo » : la box compte de façon approximative, inutile d'être plus précis. */
export function taille(octets: number): string {
  const mo = octets / 1e6;
  if (mo >= 995) return `${(mo / 1000).toFixed(1).replace('.', ',')} Go`;
  return mo >= 100 ? `${Math.round(mo / 10) * 10} Mo` : mo >= 1 || !octets ? `${Math.round(mo)} Mo` : 'moins de 1 Mo';
}
/** Le fuseau donné par le navigateur, ou UTC s'il n'existe pas. */
export function fuseauValide(v: unknown): string {
  try {
    if (typeof v === 'string' && v) {
      new Intl.DateTimeFormat('fr', { timeZone: v });
      return v;
    }
  } catch {
    /* inconnu */
  }
  return 'UTC';
}

/** États affichés. La cause est l'élément en panne le plus proche d'Internet. `simule` : panne imaginaire. */
export function calculer(apps: Appareil[], simule?: string | null): AppareilCalcule[] {
  const parId = new Map(apps.map((a) => [a.id, a]));
  const enPanne = new Set(
    simule ? [simule] : apps.filter((a) => a.etat === 'panne' && censeRepondre(a)).map((a) => a.id),
  );
  return apps.map((a) => {
    let cause: string | null = null;
    const vus = new Set([a.id]);
    for (let p = a.parent; p && !vus.has(p); p = parId.get(p)?.parent ?? null) {
      vus.add(p);
      if (enPanne.has(p)) cause = p;
    }
    // Hors simulation, un appareil qui répond n'est pas « touché », même si ce dont il dépend se tait.
    const touche = cause && (simule || a.etat !== 'ligne');
    const etat: Etat = touche ? 'touche' : enPanne.has(a.id) ? 'panne' : a.etat === 'panne' ? 'silencieux' : a.etat;
    return { ...a, etat, cause: touche ? cause : null };
  });
}

/** Ce qu'un rapport peut couvrir. Le journal garde un an. */
export const PERIODES = {
  jour: { ms: 864e5, choix: '24 heures', sur: 'les dernières 24 heures', en: 'en 24 heures' },
  mois: { ms: 30 * 864e5, choix: '30 jours', sur: 'les 30 derniers jours', en: 'en 30 jours' },
  semestre: { ms: 183 * 864e5, choix: '6 mois', sur: 'les 6 derniers mois', en: 'en 6 mois' },
};
export type Periode = keyof typeof PERIODES;

export const SILENCE = 5 * 60_000; // un collecteur muet depuis plus de 5 minutes est arrêté
/** « 12 min », « 3 h », « 2 jours » : un ordre de grandeur suffit. */
export const duree = (ms: number) => {
  const m = Math.max(1, Math.round(ms / 6e4));
  return m < 90 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} jours`;
};

export const sansAccent = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
export const nommer = (texte: string, nom: (id: string) => string) =>
  texte.replace(/\{([\w-]+)\}/g, (_, id) => nom(id));

/** `grav` : le niveau le plus bas à montrer. 0 ne montre que les informations. */
export type Filtre = { ids?: string[] | null; type?: string; grav?: string; q?: string };
/** Tous les filtres se cumulent. Le filtre par appareil suit l'identifiant, donc un renommage ne le casse pas. */
export function filtrer(evts: Evenement[], { ids, type, grav, q }: Filtre, nom: (id: string) => string): Evenement[] {
  const mots = sansAccent(q?.trim() ?? '');
  return evts.filter(
    (e) =>
      (!ids || (!!e.appareil && ids.includes(e.appareil))) &&
      (!type || e.type === type) &&
      (!grav || (grav === '0' ? !e.niveau : e.niveau >= Number(grav))) &&
      (!mots || sansAccent(nommer(`${e.titre} ${e.type} ${e.brut}`, nom)).includes(mots)),
  );
}

/** « Panne », « Retour »… : ce qui révélerait la présence de quelqu'un. */
export const revelePresence = (type: TypeEvenement) => type === 'Panne' || type === 'Retour';

/** Seules les plages privées (RFC 1918) sont surveillées : jamais une adresse d'Internet. */
export function lirePlage(plage: string): { debut: number; fin: number } | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/.exec(plage.trim());
  if (!m) return null;
  const [a, b, c, d, n] = m.slice(1).map(Number);
  if ([a, b, c, d].some((x) => x > 255) || n < 24 || n > 30) return null;
  if (!(a === 10 || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168))) return null;
  const taille = 2 ** (32 - n),
    ip = a * 2 ** 24 + b * 2 ** 16 + c * 256 + d,
    debut = Math.floor(ip / taille) * taille;
  return { debut, fin: debut + taille - 1 };
}
/** L'adresse à joindre depuis le serveur. Avec un numéro de site, la forme 4via6 de Tailscale : fd7a:115c:a1e0:b1a:0:<site>:<IPv4>. */
export function adresseDe(lieu: Pick<Lieu, 'site'>, ip: string): string {
  if (lieu.site === null) return ip;
  const [a, b, c, d] = ip.split('.').map(Number);
  return `fd7a:115c:a1e0:b1a:0:${lieu.site.toString(16)}:${(a * 256 + b).toString(16)}:${(c * 256 + d).toString(16)}`;
}
export const dansUneUrl = (adresse: string) => (adresse.includes(':') ? `[${adresse}]` : adresse);
export const versIp = (n: number) => [24, 16, 8, 0].map((d) => Math.floor(n / 2 ** d) % 256).join('.');
export function dansPlage(ip: string, plage: string): boolean {
  const p = lirePlage(plage),
    seule = lirePlage(`${ip}/30`);
  if (!p || !seule) return false;
  const n = ip.split('.').reduce((t, x) => t * 256 + Number(x), 0);
  return n > p.debut && n < p.fin;
}
