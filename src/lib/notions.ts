// Les mots techniques, expliqués à quelqu'un qui n'en a jamais entendu parler, avec des pages en français pour aller plus loin.
// Aucune dépendance : partagé par l'interface et le collecteur. Chaque lien a été ouvert le 27 décembre 2026.
import type { Fait } from './alertes.ts';

export type Notion = { mot: string; clair: string; liens: { nom: string; url: string }[] };

const wiki = (page: string) => ({ nom: 'Wikipédia', url: `https://fr.wikipedia.org/wiki/${page}` });
const cyber = (nom: string, page: string) => ({
  nom: `Cybermalveillance.gouv.fr : ${nom}`,
  url: `https://www.cybermalveillance.gouv.fr/tous-nos-contenus/bonnes-pratiques/${page}`,
});
const orange = (nom: string, page: string) => ({
  nom: `Orange : ${nom}`,
  url: `https://assistance.orange.fr/${page}`,
});
const LIVEBOX =
  'livebox-modem/toutes-les-livebox-et-modems/installer-et-utiliser/piloter-et-parametrer-votre-materiel/';
const OBJETS = cyber('sécuriser ses objets connectés', 'securite-objets-connectes-iot');

const NOTIONS = {
  port: {
    mot: 'Un port',
    clair:
      'Imagine un immeuble : l’adresse de l’appareil est celle de l’immeuble, et le port est le numéro de la porte. Derrière chaque porte, un programme attend. Un port ouvert n’est pas grave en soi. Tout dépend de qui peut y frapper : la maison seulement, ou tout Internet.',
    liens: [wiki('Port_(logiciel)')],
  },
  redirection: {
    mot: 'Une redirection de port (NAT/PAT)',
    clair:
      'D’habitude, la box refuse ce qui arrive d’Internet sans avoir été demandé. Une redirection est une exception : « ce qui arrive sur ce numéro, donne-le à cet appareil ». C’est utile pour un jeu ou une caméra à distance, mais l’appareil devient visible du monde entier. Il doit donc être à jour et bien protégé.',
    liens: [
      {
        nom: 'IT-Connect : NAT et PAT pour les débutants',
        url: 'https://www.it-connect.fr/le-nat-et-le-pat-pour-les-debutants/',
      },
      wiki('Redirection_de_port'),
    ],
  },
  upnp: {
    mot: 'L’UPnP',
    clair:
      'Il permet à un appareil de demander à la box d’ouvrir un port, sans te poser la question. C’est pratique pour les consoles, les logiciels de partage et le décodeur TV d’Orange. Le danger : un objet piraté peut le demander aussi. Avec la TV d’Orange, le couper peut dégrader l’image et empêcher les enregistrements à distance.',
    liens: [
      orange(
        'ce que l’UPnP change pour la TV',
        'tv-decodeur/tous-les-decodeurs/depanner/probleme-d-image-ou-de-son/ecran-noir-ou-pas-d-images/tv-d-orange-impacts-de-la-desactivation-de-l-upnp-de-votre-livebox_333969-868390',
      ),
      wiki('Universal_Plug_and_Play'),
    ],
  },
  dmz: {
    mot: 'La DMZ',
    clair:
      'C’est une redirection de tous les ports à la fois : tout ce qui arrive d’Internet va vers un seul appareil. Presque personne n’en a besoin à la maison.',
    liens: [wiki('Zone_d%C3%A9militaris%C3%A9e_(informatique)')],
  },
  parefeu: {
    mot: 'Le pare-feu',
    clair:
      'C’est le gardien à l’entrée de la maison : il laisse passer les réponses à ce que tu as demandé, et bloque le reste. Sur une Livebox, le niveau « Moyen » est celui que conseille Orange. « Élevé » peut gêner la télé ou certains services.',
    liens: [
      orange(
        'régler le pare-feu de la Livebox',
        `${LIVEBOX}le-parametrage-du-firewall-de-votre-livebox/comment-parametrer-le-pare-feu-depuis-l-interface-de-ma-livebox_472766-1001767`,
      ),
      wiki('Pare-feu_(informatique)'),
    ],
  },
  scan: {
    mot: 'Un scan du réseau',
    clair:
      'Un appareil frappe à beaucoup de portes pour voir lesquelles s’ouvrent. Vigie le fait pour te protéger, et certaines apps le font pour trouver une imprimante ou une télé. Un pirate le fait aussi, pour choisir sa cible. Nmap est l’outil le plus connu.',
    liens: [wiki('Balayage_de_ports')],
  },
  honeypot: {
    mot: 'Un honeypot (pot de miel)',
    clair:
      'C’est un piège : de faux services, sans rien derrière. Personne dans la maison n’a de raison d’y toucher. Si un appareil le fait, il cherche quelque chose.',
    liens: [wiki('Honeypot')],
  },
  dhcp: {
    mot: 'Le DHCP',
    clair:
      'Chaque appareil qui se connecte reçoit une adresse, comme un numéro de chambre à l’hôtel. C’est la box qui les donne. Si un deuxième appareil en distribue, les connexions peuvent se couper, ou passer par lui.',
    liens: [wiki('Dynamic_Host_Configuration_Protocol')],
  },
  arp: {
    mot: 'Se faire passer pour la box (ARP)',
    clair:
      'Dans la maison, les appareils se trouvent en demandant « qui a cette adresse ? ». Un appareil malveillant peut répondre à la place de la box. Il se place alors au milieu, et peut voir ou couper ce qui passe.',
    liens: [wiki('ARP_poisoning')],
  },
  chiffrement: {
    mot: 'En clair ou chiffré',
    clair:
      'En clair, c’est une carte postale : ceux qui la transportent peuvent la lire. Chiffré, c’est une lettre fermée. Une adresse qui commence par « https:// » est chiffrée, une adresse en « http:// » ne l’est pas.',
    liens: [wiki('Hypertext_Transfer_Protocol_Secure')],
  },
  telnet: {
    mot: 'Telnet',
    clair:
      'Une très ancienne façon de commander un appareil à distance. Tout y passe en clair, mot de passe compris. Des virus d’objets connectés cherchent justement cette porte.',
    liens: [wiki('Telnet'), OBJETS],
  },
  ssh: {
    mot: 'SSH et l’accès à distance',
    clair:
      'Il permet de commander un appareil depuis un autre, comme si on était devant. SSH est chiffré, donc bien plus sûr que Telnet. Mais une porte qui ne sert à personne est une porte à fermer.',
    liens: [wiki('Secure_Shell')],
  },
  ftp: {
    mot: 'Le FTP',
    clair:
      'Une ancienne façon d’échanger des fichiers. D’origine, rien n’y est chiffré, ni les fichiers, ni le mot de passe.',
    liens: [wiki('File_Transfer_Protocol')],
  },
  partage: {
    mot: 'Le partage de fichiers (SMB)',
    clair:
      'Il montre un dossier d’un ordinateur ou d’un disque aux autres appareils de la maison. C’est normal pour un disque de sauvegarde. C’est à vérifier sur un objet qui n’a rien à partager.',
    liens: [wiki('Server_Message_Block')],
  },
  adb: {
    mot: 'Le débogage Android (ADB)',
    clair:
      'Une porte pour les développeurs, sur les télés et les téléphones Android. Elle permet d’installer des apps et de commander l’appareil. À couper dès qu’on n’en a plus besoin.',
    liens: [OBJETS],
  },
  rtsp: {
    mot: 'Le RTSP',
    clair:
      'C’est le chemin que prend l’image d’une caméra pour aller vers une app ou un enregistreur. S’il ne demande pas de mot de passe, tout appareil de la maison peut regarder.',
    liens: [OBJETS, wiki('Real_Time_Streaming_Protocol')],
  },
  motdepasse: {
    mot: 'Un bon mot de passe',
    clair:
      'Long, et différent partout. Quatre ou cinq mots sans rapport entre eux se retiennent mieux qu’une suite de signes. Celui d’usine est souvent le même pour des milliers d’appareils, et les pirates en ont la liste.',
    liens: [cyber('bien gérer ses mots de passe', 'mots-de-passe')],
  },
  wpa: {
    mot: 'WEP, WPA, WPA2 et WPA3',
    clair:
      'Ce sont les générations de cadenas du Wi-Fi. WEP et WPA sont vieux et se cassent. WPA2 convient, WPA3 est plus sûr. Les vieux appareils ne connaissent pas toujours WPA3 : le mode « WPA2/WPA3 » accepte les deux.',
    liens: [
      orange(
        'choisir la sécurité du Wi-Fi',
        `${LIVEBOX}le-parametrage-du-wifi/conseils-lies-a-l-usage-des-modes-de-securite-wifi-et-du-mlo_464136-993399`,
      ),
      cyber('sécuriser son Wi-Fi', 'comment-securiser-son-reseau-wi-fi'),
    ],
  },
  wps: {
    mot: 'Le WPS',
    clair:
      'Il connecte un appareil au Wi-Fi sans taper le mot de passe, avec un bouton ou un code. Le code à huit chiffres peut se deviner. Tu peux l’activer le temps de relier un répéteur ou un décodeur, puis le couper.',
    liens: [
      orange(
        'voir si le WPS est actif',
        `${LIVEBOX}l-interface-de-configuration/comment-verifier-l-activation-wps-de-ma-livebox_458084-987327`,
      ),
      wiki('Wi-Fi_Protected_Setup'),
    ],
  },
  invite: {
    mot: 'Le Wi-Fi invité',
    clair:
      'Un deuxième Wi-Fi, avec son propre mot de passe. Ceux qui s’y connectent ont Internet, mais ne voient pas le reste de la maison. C’est une bonne place pour les invités, et pour les objets qui n’ont besoin que d’Internet.',
    liens: [
      orange(
        'activer le Wi-Fi invité',
        `${LIVEBOX}le-parametrage-du-wifi/comment-activer-ou-desactiver-le-wifi-invite-de-ma-livebox-depuis-l-interface_458232-987486`,
      ),
    ],
  },
  distance: {
    mot: 'L’administration à distance',
    clair:
      'Elle permet d’ouvrir les réglages de la box depuis l’extérieur de la maison. Presque personne ne s’en sert, et elle donne une porte de plus à essayer.',
    liens: [cyber('sécuriser son Wi-Fi et sa box', 'comment-securiser-son-reseau-wi-fi')],
  },
  maj: {
    mot: 'Une mise à jour',
    clair:
      'Quand une faille est découverte, le fabricant la répare et envoie la réparation. Tant qu’elle n’est pas installée, la faille reste ouverte, et elle est désormais connue de tous.',
    liens: [cyber('bien gérer ses mises à jour', 'mises-a-jour')],
  },
  objets: {
    mot: 'Un objet connecté piraté',
    clair:
      'Il continue souvent de marcher comme avant. En cachette, il peut envoyer beaucoup de données, attaquer d’autres machines ou fouiller la maison. Le débrancher arrête tout, le temps de le mettre à jour et de changer son mot de passe.',
    liens: [
      OBJETS,
      {
        nom: 'CNIL : sécuriser ses objets connectés',
        url: 'https://www.cnil.fr/fr/objets-connectes-noubliez-pas-de-les-securiser',
      },
    ],
  },
} satisfies Record<string, Notion>;
type Cle = keyof typeof NOTIONS;

/** Par constat de l'audit, puis par alerte : les mots à connaître, le plus utile en premier. */
const CONSTATS: Record<string, Cle[]> = {
  suspect: ['objets', 'scan', 'honeypot', 'dhcp', 'arp'],
  expose: ['port', 'redirection', 'upnp', 'dmz'],
  sensible: ['port', 'adb'],
  video: ['rtsp', 'motdepasse'],
  depasse: ['telnet', 'chiffrement'],
  'q-objets': ['motdepasse', 'objets'],
  'q-box': ['motdepasse'],
  'q-distance': ['distance'],
  parefeu: ['parefeu'],
  upnp: ['upnp', 'port', 'redirection'],
  commande: ['ssh', 'port'],
  partage: ['partage'],
  clair: ['ftp', 'chiffrement'],
  'q-wpa': ['wpa'],
  'q-wps': ['wps'],
  'q-wifi': ['motdepasse', 'wpa'],
  inventaire: ['objets', 'invite'],
  web: ['chiffrement'],
  majs: ['maj'],
  separation: ['invite', 'objets'],
};
const FAITS: Partial<Record<Fait, Cle[]>> = {
  nouveau: ['invite', 'motdepasse'],
  annonce: ['port', 'upnp'],
  balayage: ['scan', 'objets'],
  ports: ['port', 'scan'],
  honeypot: ['honeypot', 'objets'],
  dhcp: ['dhcp'],
  usurpation: ['arp', 'chiffrement'],
  ouverture: ['port', 'redirection', 'upnp', 'dmz'],
  parefeu: ['parefeu'],
  service: ['port'],
  volume: ['objets'],
  maj: ['maj'],
};
const lire = (l: Cle[] = []): Notion[] => l.map((c) => NOTIONS[c]);
export const notionsDuConstat = (id: string) => lire(Object.hasOwn(CONSTATS, id) ? CONSTATS[id] : []);
export const notionsDuFait = (f: Fait) => lire(FAITS[f]);
export const notionsDesPorts = () => lire(['port', 'chiffrement', 'objets']);

/** Les noms de règles UPnP les plus courants. L'appareil choisit ce nom lui-même : c'est un indice, jamais une preuve. */
const REGLES: [RegExp, string][] = [
  [/\bSTB\b.*\bPVR\b/i, 'le décodeur TV d’Orange, pour programmer des enregistrements à distance'],
  [/torrent/i, 'un logiciel de partage de fichiers (BitTorrent)'],
  [/teredo|xbox|playstation|demonware/i, 'une console ou un jeu en ligne'],
  [/\bplex\b/i, 'Plex, pour regarder ses films à distance'],
  [/whatsapp/i, 'WhatsApp, pour les appels'],
];
export function regleConnue(nom: string) {
  const r = REGLES.find(([motif]) => motif.test(nom));
  return r
    ? `d’habitude, ce nom vient de : ${r[1]}. N’importe quel appareil peut le choisir : vérifie que c’est bien lui`
    : '';
}
