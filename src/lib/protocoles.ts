// Le journal du réseau : ce que chaque protocole raconte. Aucune dépendance : partagé par l'interface et le collecteur.
export type Sens = 'cherche' | 'annonce' | 'demande' | 'distribue' | 'frappe';
export type Proto = 'arp' | 'dhcp' | 'mdns' | 'ssdp' | 'llmnr' | 'netbios' | 'tcp';
/** Une liste fermée : un agent volé n'invente ni protocole ni action. */
export const PROTOCOLES: Record<Proto, { nom: string; sens: Sens[]; role: string }> = {
  arp: {
    nom: 'ARP',
    sens: ['cherche', 'annonce'],
    role: 'Il demande qui a une adresse avant de lui parler. Quelques-unes, c’est normal. Beaucoup d’un coup, c’est une fouille.',
  },
  dhcp: {
    nom: 'DHCP',
    sens: ['demande', 'distribue'],
    role: 'Il demande une adresse en arrivant sur le réseau. Seule la box doit en distribuer.',
  },
  mdns: {
    nom: 'mDNS',
    sens: ['cherche', 'annonce'],
    role: 'Il dit ce qu’il sait faire, ou cherche qui sait le faire : diffuser une vidéo, imprimer…',
  },
  ssdp: {
    nom: 'SSDP',
    sens: ['cherche', 'annonce'],
    role: 'Le même usage que mDNS, chez les télés, les box et les objets UPnP.',
  },
  llmnr: {
    nom: 'LLMNR',
    sens: ['cherche'],
    role: 'Il cherche un nom que la box ne connaît pas. Un pirate peut répondre à sa place : c’est mieux coupé.',
  },
  netbios: {
    nom: 'NetBIOS',
    sens: ['cherche', 'annonce'],
    role: 'L’ancienne façon de Windows de chercher un nom. Même risque que LLMNR.',
  },
  tcp: {
    nom: 'TCP',
    sens: ['frappe'],
    role: 'Il a voulu se connecter à l’agent, qui n’a rien à lui offrir. À regarder si ça se répète.',
  },
};
export const estProto = (v: unknown): v is Proto => typeof v === 'string' && Object.hasOwn(PROTOCOLES, v);

export const SERVICE: Record<string, string> = {
  googlecast: 'Chromecast',
  androidtvremote2: 'Télécommande Android TV',
  airplay: 'AirPlay',
  raop: 'Son par AirPlay',
  ipp: 'Impression',
  ipps: 'Impression chiffrée',
  printer: 'Impression',
  'pdl-datastream': 'Impression',
  scanner: 'Numérisation',
  uscan: 'Numérisation',
  hap: 'Maison d’Apple',
  matter: 'Matter',
  homekit: 'Maison d’Apple',
  'spotify-connect': 'Spotify',
  http: 'Page web',
  https: 'Page web chiffrée',
  ssh: 'Accès SSH',
  'sftp-ssh': 'Fichiers par SSH',
  smb: 'Partage de fichiers',
  rtsp: 'Flux vidéo',
  mediarenderer: 'Lecture à distance',
  mediaserver: 'Partage de vidéos et de musique',
  internetgatewaydevice: 'Passerelle Internet, UPnP',
  workstation: 'Ordinateur',
  mqtt: 'Messages d’objets connectés',
};

export type Dit = {
  proto: Proto;
  sens: Sens /** ce qui est cherché ou annoncé, tel que le réseau le dit */;
  quoi: string /** 0, ou combien de choses différentes sans les citer */;
  nombre: number;
};
/** « annonce « googlecast » ». Les guillemets servent aussi aux règles : « 22 » ne trouve pas « 220 ». `nom` : celui de l'appareil qui a cette adresse. */
export function phrase({ proto, sens, quoi, nombre }: Dit, nom?: string): string {
  const q = quoi && `« ${quoi} »${nom ? ` (${nom})` : ''}`;
  if (proto === 'arp')
    return sens === 'annonce'
      ? `dit son adresse ${q}`
      : nombre
        ? `cherche ${nombre} adresses`
        : `cherche l’adresse ${q}`;
  if (proto === 'dhcp')
    return sens === 'distribue' ? 'distribue des adresses' : `demande une adresse${q && `, se présente comme ${q}`}`;
  if (proto === 'tcp') return nombre ? `essaie ${nombre} ports de l’agent` : `essaie le port ${q} de l’agent`;
  if (nombre) return `${sens} ${nombre} choses différentes`;
  return q
    ? `${sens} ${q}`
    : sens === 'annonce'
      ? 's’annonce, sans dire de nom'
      : 'cherche quelque chose, sans dire quoi';
}
