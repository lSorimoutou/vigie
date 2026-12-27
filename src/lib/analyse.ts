// L'analyse d'un appareil : ce que veut dire chaque port ouvert, ce qui mérite un geste, et ce qui a changé. Aucun accès au réseau ici.
// Un numéro de port est un indice, pas une preuve : les textes disent « d'habitude » quand rien d'autre ne le confirme.
import type { DatabaseSync } from 'node:sqlite';
import { jour, lieux, noter, Refus, texte, trouver } from './base.ts';
import { estPersonnel, type TypeId } from './regles.ts';
import { portsVus } from './scan.ts';
import { enCours, finies, type Tache } from './taches.ts';

/** Un service qui répond. Même forme venue du collecteur ou d'un agent. */
export type Ouvert = { port: number; protocole: 'tcp' | 'udp'; indice?: string };
export type BrutAnalyse = { ouverts: Ouvert[]; dureeMs: number };
export type Jugement = { nom: string; texte: string; risque: 'revoir' | 'normal' | 'inconnu'; faire?: string };
export type Service = Ouvert & Jugement & { nouveau: boolean };
export type Resultat = { services: Service[]; dureeMs: number };
export type LectureAnalyse = {
  enCours: 'attente' | 'encours' | null;
  /** Le dernier essai a échoué. Les résultats d'avant restent dans `derniere`. */
  echec: { fini: number; erreur: string } | null;
  derniere: { fini: number; resultat: Resultat } | null;
  /** L'analyse d'avant où quelque chose a répondu. */
  precedente: number | null;
  /** Les ports remarqués le jour où Vigie l'a trouvé. */
  vus: { port: number; nom: string }[];
};

const ORDIS: TypeId[] = ['ordi', 'serveur'],
  RESEAU: TypeId[] = ['box', 'repeteur', 'pont'];
/** Le constat de l'audit auquel un service se rattache. */
export type ConstatPort = 'depasse' | 'clair' | 'commande' | 'partage' | 'sensible' | 'upnp';
/** `faire` : à revoir partout, sauf sur les types de `pour`, où ce service est courant. `sonde` : ce que le collecteur peut demander pour le confirmer. */
type Connu = {
  ports: number[];
  sonde?: 'http' | 'tls';
  nom: string;
  texte: string;
  faire?: string;
  pour?: TypeId[];
  constat?: ConstatPort;
};
const PAS_VERIFIE = 'Vigie n’a pas vérifié si un mot de passe est demandé.';
const FTP: Connu = {
  ports: [21],
  nom: 'Partage de fichiers ancien (FTP)',
  texte:
    'FTP envoie en général tout sans chiffrement, mot de passe compris. Quelqu’un déjà connecté au réseau pourrait le lire.',
  faire: 'dans les réglages de l’appareil, coupe FTP si personne ne s’en sert.',
  constat: 'clair',
};
const SSH: Connu = {
  ports: [22, 2222],
  nom: 'Commande à distance (SSH)',
  texte: 'Permet de commander l’appareil à distance. La connexion est chiffrée.',
  faire: 'cherche SSH dans ses réglages et coupe-le si tu ne t’en sers pas.',
  pour: [...ORDIS, ...RESEAU],
  constat: 'commande',
};
const VNC: Connu = {
  ports: [5900, 5901],
  nom: 'Partage d’écran (VNC)',
  texte: `Montre l’écran de l’appareil à distance. Utile si quelqu’un l’a activé, à couper sinon. ${PAS_VERIFIE}`,
  faire: 'coupe le partage d’écran dans ses réglages si personne ne s’en sert.',
  pour: ORDIS,
  constat: 'commande',
};
const RTSP: Connu = {
  ports: [554, 8554],
  nom: 'Vidéo en direct',
  texte: `Les apps s’en servent pour montrer l’image. ${PAS_VERIFIE}`,
};
const AIRPLAY: Connu = {
  ports: [7000],
  nom: 'AirPlay',
  texte: 'Reçoit le son ou l’image envoyés depuis un appareil Apple.',
};
const WEB: Connu = {
  ports: [
    80, 81, 82, 1880, 2020, 3000, 5000, 7080, 8000, 8001, 8080, 8081, 8088, 8090, 8096, 8123, 8181, 8200, 8888, 8899,
    9000, 9080, 9090, 10000, 32400,
  ],
  sonde: 'http',
  nom: 'Port de page web',
  texte: 'Ce port sert d’habitude à une page web. Rien de lisible n’a été reçu.',
};
const TLS: Connu = {
  ports: [443, 1443, 3001, 4443, 5001, 7443, 8002, 8443, 9443],
  sonde: 'tls',
  nom: 'Page web chiffrée',
  texte: 'Ce port sert d’habitude à une page web ou à une app, avec une connexion chiffrée.',
};
const DECOUVERTE = 'D’habitude, permet aux appareils et aux apps de se trouver dans la maison.';

const TCP: Connu[] = [
  FTP,
  SSH,
  VNC,
  RTSP,
  AIRPLAY,
  WEB,
  TLS,
  {
    ports: [23, 2323],
    nom: 'Commande à distance sans chiffrement (telnet)',
    texte:
      'Tout ce qui y passe peut être lu par quelqu’un déjà connecté au réseau. Des programmes malveillants cherchent ce service pour prendre le contrôle d’objets connectés.',
    faire:
      'cherche telnet dans ses réglages et coupe-le, puis mets l’appareil à jour. Si ce réglage n’existe pas, demande au fabricant ou à l’opérateur.',
    constat: 'depasse',
  },
  {
    ports: [53],
    nom: 'Annuaire des sites (DNS)',
    texte: 'Traduit les noms de sites en adresses. C’est le travail habituel d’une box ou d’un bloqueur de publicités.',
  },
  {
    ports: [111],
    nom: 'Aide au partage de fichiers (RPC)',
    texte: 'Indique aux autres machines où trouver certains services, souvent un partage de fichiers.',
  },
  { ports: [135], nom: 'Services internes de Windows', texte: 'Ouvert d’origine sur un ordinateur Windows.' },
  {
    ports: [139, 445],
    nom: 'Partage de fichiers (SMB)',
    texte: 'Des dossiers peuvent être partagés dans la maison. Vigie n’a pas regardé lesquels, ni qui y a accès.',
    faire: 'coupe le partage de fichiers dans ses réglages si personne ne s’en sert.',
    pour: [...ORDIS, 'box', 'imprimante', 'tele'],
    constat: 'partage',
  },
  {
    ports: [502],
    nom: 'Commande d’équipement (Modbus)',
    texte:
      'Ce protocole, courant sur les onduleurs solaires, n’a d’origine ni mot de passe ni chiffrement. Un appareil du réseau pourrait lire ses valeurs, parfois en changer.',
    faire: 'coupe Modbus dans ses réglages si rien ne s’en sert.',
    constat: 'sensible',
  },
  {
    ports: [513],
    nom: 'Commande à distance ancienne (rlogin)',
    texte: 'Tout ce qui y passe peut être lu par quelqu’un déjà connecté au réseau.',
    faire: 'coupe rlogin dans ses réglages et sers-toi de SSH à la place.',
    constat: 'depasse',
  },
  {
    ports: [515, 631, 9100],
    nom: 'Impression',
    texte: 'Reçoit les documents à imprimer. C’est banal sur le réseau de la maison.',
  },
  {
    ports: [548],
    nom: 'Partage de fichiers pour Mac (AFP)',
    texte: 'Ancien partage de fichiers d’Apple. Vigie n’a pas regardé quels dossiers sont partagés.',
  },
  {
    ports: [873],
    nom: 'Copie de fichiers (rsync)',
    texte: 'Copie des dossiers d’une machine à une autre, souvent sans chiffrement. Vigie n’a pas regardé lesquels.',
    faire: 'coupe rsync dans ses réglages si aucune sauvegarde ne s’en sert.',
    pour: ORDIS,
    constat: 'partage',
  },
  {
    ports: [1080, 3128],
    nom: 'Relais de connexion (proxy)',
    texte:
      'D’habitude, laisse d’autres appareils passer par celui-ci pour aller sur Internet. Utile seulement si quelqu’un l’a voulu.',
    faire: 'si personne ne l’a installé exprès, cherche quelle app l’a ouvert et retire-la.',
    pour: ['serveur'],
    constat: 'sensible',
  },
  { ports: [1400], nom: 'Commande d’enceinte', texte: 'D’habitude, l’app Sonos s’en sert pour commander l’enceinte.' },
  {
    ports: [1433, 1521, 3306, 5432, 5984, 6379, 8086, 9200, 11211, 27017],
    nom: 'Base de données',
    texte: `Une base de données est faite pour parler aux programmes de sa propre machine. Ici, tout le réseau peut essayer de s’y connecter. ${PAS_VERIFIE}`,
    faire:
      'dans sa configuration, limite son écoute à la machine elle-même (127.0.0.1) si aucun autre appareil ne s’en sert.',
    constat: 'sensible',
  },
  {
    ports: [1723],
    nom: 'Ancien VPN (PPTP)',
    texte: 'Son chiffrement est dépassé et peut être cassé.',
    faire: 'coupe PPTP dans ses réglages. Si tu as besoin d’un VPN, choisis-en un récent, comme WireGuard.',
    constat: 'depasse',
  },
  {
    ports: [1883],
    nom: 'Messages entre objets (MQTT)',
    texte: `Des objets connectés s’échangent des messages par ici, sans chiffrement. C’est courant en domotique. ${PAS_VERIFIE}`,
  },
  {
    ports: [8883],
    sonde: 'tls',
    nom: 'Messages entre objets (MQTT)',
    texte: 'D’habitude, des objets connectés s’échangent des messages chiffrés par ici.',
  },
  { ports: [1900, 2869, 49152, 49153], nom: 'Découverte et commande (UPnP)', texte: DECOUVERTE, constat: 'upnp' },
  { ports: [3702, 5357], nom: 'Découverte sur le réseau', texte: DECOUVERTE },
  {
    ports: [1935],
    nom: 'Diffusion de vidéo (RTMP)',
    texte: `Sert à envoyer ou recevoir une vidéo en direct. ${PAS_VERIFIE}`,
  },
  {
    ports: [2049],
    nom: 'Partage de fichiers (NFS)',
    texte:
      'Des dossiers peuvent être partagés avec d’autres machines, souvent sans mot de passe. Vigie n’a pas regardé lesquels.',
    faire: 'coupe NFS dans ses réglages si personne ne s’en sert.',
    pour: ORDIS,
    constat: 'partage',
  },
  {
    ports: [2375],
    nom: 'Commande de Docker',
    texte:
      'Ce port sert d’habitude à commander Docker sans mot de passe. Un appareil du réseau pourrait alors prendre le contrôle de la machine.',
    faire: 'dans la configuration de Docker, retire l’écoute sur le réseau (port 2375).',
    constat: 'sensible',
  },
  {
    ports: [3389],
    nom: 'Bureau à distance (RDP)',
    texte:
      'Permet d’ouvrir une session sur cet ordinateur depuis un autre. Utile si quelqu’un l’a activé, à couper sinon.',
    faire: 'coupe le bureau à distance dans ses réglages si personne ne s’en sert.',
    pour: ORDIS,
    constat: 'commande',
  },
  {
    ports: [3689],
    nom: 'Partage de musique',
    texte: 'D’habitude, partage une bibliothèque de musique dans la maison.',
  },
  {
    ports: [4070],
    nom: 'Spotify Connect',
    texte: 'D’habitude, laisse l’app Spotify envoyer la musique vers cet appareil.',
  },
  {
    ports: [1925, 6466, 6467],
    nom: 'Télécommande de télé',
    texte: 'D’habitude, laisse une app de téléphone servir de télécommande.',
  },
  { ports: [5060], nom: 'Téléphone par Internet (SIP)', texte: 'D’habitude, sert aux appels par Internet.' },
  {
    ports: [5555],
    nom: 'Débogage Android (ADB)',
    texte:
      'D’habitude, ce port permet de commander un appareil Android et d’y installer des apps. Les modèles récents demandent un accord à l’écran, certains anciens non.',
    faire: 'dans les options pour les développeurs de l’appareil, coupe le débogage (USB, réseau ou sans fil).',
    constat: 'sensible',
  },
  {
    ports: [6053, 6444, 6668, 9999],
    nom: 'Commande locale d’un objet',
    texte: 'D’habitude, l’app ou la domotique s’en sert pour commander l’objet sans passer par Internet.',
  },
  {
    ports: [7547],
    nom: 'Entretien par l’opérateur',
    texte: 'D’habitude, l’opérateur s’en sert pour régler et mettre à jour sa box.',
  },
  { ports: [8008, 8009], nom: 'Google Cast', texte: 'Reçoit les vidéos et la musique envoyées depuis un téléphone.' },
  {
    ports: [34567, 37777],
    nom: 'App de vidéosurveillance',
    texte: `D’habitude, l’app d’une caméra ou d’un enregistreur s’en sert pour l’image et les réglages. ${PAS_VERIFIE}`,
  },
  {
    ports: [55443],
    nom: 'Commande d’enceinte',
    texte: 'D’habitude, une enceinte connectée s’en sert pour parler aux autres appareils de la maison.',
  },
  {
    ports: [62078],
    nom: 'Synchronisation d’un iPhone ou iPad',
    texte: 'Ouvert d’origine par Apple, pour la synchronisation avec un ordinateur.',
  },
];
// Le collecteur n'essaie que TCP. Un agent, sur place, peut aussi voir ceux-ci.
const UDP: Connu[] = [
  {
    ports: [53],
    nom: 'Annuaire des sites (DNS)',
    texte: 'Traduit les noms de sites en adresses. C’est le travail habituel d’une box ou d’un bloqueur de publicités.',
  },
  {
    ports: [67],
    nom: 'Distribution des adresses (DHCP)',
    texte: 'Donne une adresse à chaque appareil qui se connecte. Une seule machine doit le faire, en général la box.',
    faire: 'coupe ce rôle dans ses réglages si tu ne l’as pas voulu.',
    pour: ['box', 'repeteur', 'serveur'],
    constat: 'sensible',
  },
  { ports: [123], nom: 'Mise à l’heure (NTP)', texte: 'Donne l’heure aux autres appareils.' },
  { ports: [137, 138, 1900, 3702, 5353], nom: 'Découverte sur le réseau', texte: DECOUVERTE },
  {
    ports: [161],
    nom: 'Lecture de l’état (SNMP)',
    texte: 'Donne l’état de l’appareil à d’autres machines, par exemple le niveau d’encre.',
  },
  {
    ports: [5683],
    nom: 'Commande locale d’un objet',
    texte: 'D’habitude, l’app ou la domotique s’en sert pour commander l’objet sans passer par Internet.',
  },
];
/** Ce que le collecteur essaie, et comment. */
export const PORTS: Map<number, 'http' | 'tls' | 'ecoute'> = new Map(
  TCP.flatMap((c) => c.ports.map((p) => [p, c.sonde ?? 'ecoute'] as const)),
);

const HTTP = /^HTTP\/\d(?:\.\d)? (\d{3})/;
/** Ce que le service dit de lui-même l'emporte sur son numéro de port. */
function reconnaitre({ port, protocole, indice = '' }: Ouvert): Connu | undefined {
  if (protocole === 'udp') return UDP.find((c) => c.ports.includes(port));
  const dit = /^SSH-/.test(indice)
    ? SSH
    : /^RFB /.test(indice)
      ? VNC
      : /^220\b.*ftp/i.test(indice)
        ? FTP
        : /^RTSP\//.test(indice)
          ? RTSP
          : /AirTunes/i.test(indice)
            ? AIRPLAY
            : undefined;
  return (
    dit ?? TCP.find((c) => c.ports.includes(port)) ?? (HTTP.test(indice) ? WEB : indice === 'TLS' ? TLS : undefined)
  );
}
export const constatDe = (o: Ouvert) => reconnaitre(o)?.constat;
/** Une page web sans chiffrement est banale à la maison. Sur une caméra, elle peut livrer l'image et les réglages : là, elle mérite un geste. */
function jugerWeb(type: TypeId, o: Ouvert, tous: Ouvert[]): Jugement {
  const code = Number(HTTP.exec(o.indice ?? '')?.[1]),
    chiffree = tous.some((x) => x.protocole === 'tcp' && (x.indice === 'TLS' || x.port === 443 || x.port === 8443));
  if (!code) return { nom: WEB.nom, texte: WEB.texte, risque: 'normal' };
  if (code >= 300 && code < 400 && chiffree)
    return {
      nom: 'Page web qui renvoie ailleurs',
      texte: 'Elle renvoie vers une autre page, et cet appareil a aussi un port chiffré.',
      risque: 'normal',
    };
  if (code >= 400 && code !== 401 && code !== 403)
    return {
      nom: 'Service web',
      texte: 'Il répond, sans page à cette adresse. Des apps s’en servent souvent.',
      risque: 'normal',
    };
  const demande = code === 401 ? ' Un identifiant est demandé.' : '';
  if (type === 'camera')
    return {
      nom: 'Page web sans chiffrement',
      risque: 'revoir',
      texte: `Quelqu’un déjà connecté au réseau pourrait lire ce qui y passe, dont un mot de passe s’il est tapé là.${demande}`,
      faire: chiffree
        ? 'ouvre plutôt la page de la caméra avec « https:// », et coupe HTTP dans ses réglages si c’est possible.'
        : 'dans l’app de la caméra, cherche « HTTPS » dans les réglages et active-le. S’il n’existe pas, donne-lui un mot de passe qui ne sert nulle part ailleurs.',
    };
  return {
    nom: 'Page web sans chiffrement',
    texte: `C’est courant sur le réseau de la maison. Évite d’y taper un mot de passe qui sert ailleurs.${demande}`,
    risque: 'normal',
  };
}
export function juger(type: TypeId, o: Ouvert, tous: Ouvert[]): Jugement {
  const c = reconnaitre(o);
  if (!c)
    return {
      nom: 'Service non reconnu',
      texte: 'Vigie ne le reconnaît pas. Elle ne peut pas dire s’il est normal.',
      risque: 'inconnu',
    };
  if (c === WEB) return jugerWeb(type, o, tous);
  if (c === TLS && o.indice === 'TLS') return { nom: c.nom, texte: 'La connexion est chiffrée.', risque: 'normal' };
  // Sans savoir ce qu'est l'appareil, on ne peut pas dire qu'un service y est rare.
  if (!c.faire || c.pour?.includes(type) || (c.pour && type === 'inconnu'))
    return { nom: c.nom, texte: c.texte, risque: 'normal' };
  return {
    nom: c.nom,
    texte: c.pour ? `${c.texte} C’est rare sur ce type d’appareil.` : c.texte,
    risque: 'revoir',
    faire: c.faire,
  };
}

const MAX = 200;
/** Une seule valeur douteuse fait tout refuser : un résultat à moitié faux tromperait. */
export function verifier(brut: unknown): BrutAnalyse {
  const refus = () => new Refus('Le résultat reçu est illisible. Relance l’analyse.'),
    b = brut as Partial<BrutAnalyse> | null,
    vus = new Map<string, Ouvert>();
  if (
    !b ||
    !Array.isArray(b.ouverts) ||
    b.ouverts.length > MAX ||
    typeof b.dureeMs !== 'number' ||
    !(b.dureeMs >= 0 && b.dureeMs <= 36e5)
  )
    throw refus();
  for (const o of b.ouverts as unknown[]) {
    const { port, protocole, indice } = (o ?? {}) as Partial<Ouvert>;
    if (
      !Number.isInteger(port) ||
      port! < 1 ||
      port! > 65535 ||
      (protocole !== 'tcp' && protocole !== 'udp') ||
      (indice !== undefined && typeof indice !== 'string')
    )
      throw refus();
    const i = lisible(indice ?? '');
    vus.set(`${protocole}/${port}`, { port: port!, protocole, ...(i && { indice: i }) });
  }
  return { ouverts: [...vus.values()].sort((x, y) => x.port - y.port), dureeMs: Math.round(b.dureeMs) };
}
/** Une annonce vient du réseau : une ligne courte, sans caractère de commande ni invisible. */
export const lisible = (s: string) =>
  texte(
    s
      .slice(0, 2000)
      .replace(/[\p{C}\uFFFD]+/gu, ' ')
      .replace(/\s+/g, ' '),
    120,
  );

export const nomPort = (o: Ouvert) => (o.protocole === 'udp' ? `${o.port} (UDP)` : String(o.port));
const services = (t: Tache) => (t.resultat as Resultat | null)?.services ?? [];
/** La dernière analyse où quelque chose a répondu. Une analyse muette ne dit rien de ce qui est ouvert. */
const reference = (db: DatabaseSync, lieu: string, appareil: string, avant: number) =>
  finies(db, lieu, 'analyse', appareil, 100).find((t) => t.etat === 'fait' && t.id < avant && services(t).length);
/** À partir de 49152, le numéro est tiré au hasard à chaque démarrage : un service qui a seulement déménagé n'est pas nouveau. */
const memeService = (a: Ouvert & Jugement, b: Ouvert & Jugement) =>
  a.protocole === b.protocole && (a.port === b.port || (a.port >= 49152 && b.port >= 49152 && a.nom === b.nom));

export function conclureAnalyse(db: DatabaseSync, t: Tache, brut: unknown): Resultat {
  const { ouverts, dureeMs } = verifier(brut),
    a = trouver(db, t.appareil ?? '');
  if (!ouverts.length && !lieux(db).find((l) => l.id === t.lieu)?.joignable)
    throw new Refus('La maison ne répondait pas. Rien n’a pu être vérifié.');
  const avant = reference(db, t.lieu, a.id, t.id);
  // Refait chaque jour, un service qui va et vient crierait tous les jours : là, nouveau veut dire absent des 10 dernières analyses.
  const vus = (t.fond ? finies(db, t.lieu, 'analyse', a.id, 10).filter((x) => x.id < t.id) : [])
    .concat(avant ?? [])
    .flatMap(services);
  const r: Resultat = {
    dureeMs,
    services: ouverts.map((o) => {
      const s = { ...o, ...juger(a.type, o, ouverts) };
      return { ...s, nouveau: !!avant && !vus.some((x) => memeService(x, s)) };
    }),
  };
  if (estPersonnel(a)) return r; // une ligne datée dirait qu'il était là
  const revoir = r.services.filter((s) => s.risque === 'revoir'),
    nouveaux = r.services.filter((s) => s.nouveau),
    duree = `durée ${Math.max(1, Math.round(dureeMs / 1000))} s`;
  const ligne = (s: Service) => `port ${nomPort(s)} : ${s.nom}`;
  if (!t.fond)
    noter(db, {
      lieu: t.lieu,
      appareil: a.id,
      type: 'Action',
      vif: revoir.length > 0,
      titre: `{${a.id}} : analyse terminée`,
      brut: [
        ...(revoir.length ? ['à revoir', ...revoir.map(ligne)] : []),
        ouverts.length ? `ports ouverts : ${ouverts.map(nomPort).join(', ')}` : 'aucun service n’a répondu',
        duree,
      ].join('\n'),
    });
  if (nouveaux.length)
    noter(db, {
      lieu: t.lieu,
      appareil: a.id,
      type: 'Sécurité',
      vif: true,
      fait: 'service',
      sansMail: true, // un e-mail ne contient jamais de résultat d'analyse
      titre: `{${a.id}} : ${nouveaux.length > 1 ? `${nouveaux.length} nouveaux services sont ouverts` : 'un nouveau service est ouvert'}`,
      brut: [
        ...nouveaux.map(ligne),
        t.fond ? 'absent des dernières analyses, vu par le scan complet' : 'absent de l’analyse précédente',
      ].join('\n'),
    });
  return r;
}

/** Pour un appareil personnel : la date seule, et rien sans son accord. */
export function lireAnalyse(db: DatabaseSync, appareil: string): LectureAnalyse {
  const a = trouver(db, appareil),
    perso = estPersonnel(a);
  if (perso && !a.analysable) return { enCours: null, echec: null, derniere: null, precedente: null, vus: [] };
  const date = (t: Tache) => (perso ? jour(t.fini ?? t.t) : (t.fini ?? t.t)),
    l = finies(db, a.lieu, 'analyse', a.id, 100),
    bonne = l.find((t) => t.etat === 'fait'),
    avant = bonne && reference(db, a.lieu, a.id, bonne.id);
  return {
    enCours:
      (enCours(db, a.lieu).find((t) => t.genre === 'analyse' && t.appareil === a.id)?.etat as
        | 'attente'
        | 'encours'
        | undefined) ?? null,
    echec: l[0]?.etat === 'echec' ? { fini: date(l[0]), erreur: l[0].erreur } : null,
    derniere: bonne
      ? {
          fini: date(bonne),
          resultat: { dureeMs: (bonne.resultat as Resultat | null)?.dureeMs ?? 0, services: services(bonne) },
        }
      : null,
    precedente: avant ? date(avant) : null,
    vus: portsVus(a),
  };
}
