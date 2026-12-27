// L'audit : des constats tirés de recommandations publiques, comparés à ce que la sonde a vu. Rien n'est mesuré ni recopié ici.
// Un constat n'est « bon » que si la sonde a eu une réponse. Un appareil muet ne prouve rien.
import type { DatabaseSync } from 'node:sqlite';
import { agentPresent, ecouteDuLieu } from './agents.ts';
import { SQL_OUVERTE } from './alertes.ts';
import { type ConstatPort, constatDe, juger, nomPort, type Ouvert, type Resultat } from './analyse.ts';
import { type AppareilBase, appareils, lieux, Refus } from './base.ts';
import { niveau, protections, wifiSolide } from './box.ts';
import { aVerifier, suivi } from './majs.ts';
import { estPersonnel, type TypeId } from './regles.ts';
import { type LectureScan, lireScan } from './scan.ts';
import { enCours, finies, type Tache } from './taches.ts';

const ANSSI = 'https://messervices.cyber.gouv.fr/documents-guides/',
  CYBER = 'https://www.cybermalveillance.gouv.fr/tous-nos-contenus/bonnes-pratiques/';
// Chaque numéro a été relu dans le document d'origine le 25 décembre 2026.
const hygiene = (n: number, titre: string) => ({
  nom: `ANSSI, guide d’hygiène informatique, mesure ${n}`,
  titre,
  url: `${ANSSI}guide_hygiene_informatique_anssi.pdf`,
});
const wifi = (n: number, titre: string) => ({
  nom: `ANSSI, note Wi-Fi, recommandation R${n}`,
  titre,
  url: `${ANSSI}NP_WIFI_NoteTech.pdf`,
});
const cyberWifi = (n: number, titre: string) => ({
  nom: `Cybermalveillance.gouv.fr, réseau Wi-Fi, conseil ${n}`,
  titre,
  url: `${CYBER}comment-securiser-son-reseau-wi-fi`,
});
const cyberObjets = (n: number, titre: string) => ({
  nom: `Cybermalveillance.gouv.fr, objets connectés, conseil ${n}`,
  titre,
  url: `${CYBER}securite-objets-connectes-iot`,
});
const cis = (n: string, titre: string) => ({
  nom: `CIS Controls 8.1, mesure ${n} (en anglais)`,
  titre,
  url: 'https://www.cisecurity.org/controls/cis-controls-navigator',
});
const cisa = (n: number, titre: string) => ({
  nom: `CISA, Wi-Fi de la maison, point ${n} (en anglais)`,
  titre,
  url: 'https://www.cisa.gov/audiences/high-risk-communities/projectupskill/module5',
});
const etsi = (n: string, titre: string) => ({
  nom: `ETSI EN 303 645, exigence ${n} (en anglais)`,
  titre,
  url: 'https://www.etsi.org/deliver/etsi_en/303600_303699/303645/02.01.01_60/en_303645v020101p.pdf',
});
export type Source = ReturnType<typeof hygiene>;

/** `partiel` : rien de mauvais, mais des appareils n'ont pas répondu. `inconnu` : rien ne permet de conclure. */
export type Verdict = 'mauvais' | 'inconnu' | 'partiel' | 'bon';
export type Preuve = { id: string; texte: string };
export type Constat = {
  /** `enonce` : ce qui devrait être vrai. `souci` : la même chose quand ça ne l'est pas. */
  id: string;
  enonce: string;
  souci: string;
  pourquoi: string;
  faire: string;
  sources: Source[];
  /** `sonde` : Vigie l'a regardé sur le réseau. `vigie` : elle le déduit de ce qu'elle sait. `box` : la box reliée l'a dit. `toi` : elle ne peut pas le voir. */
  par: 'sonde' | 'vigie' | 'box' | 'toi';
  verdict: Verdict;
  detail: string;
  preuves: Preuve[];
  reponse?: { oui: boolean; t: number };
};
export type LectureAudit = {
  constats: Constat[];
  enCours: LectureScan['enCours'] | 'questions';
  reste: number;
  dernier: number | null;
  echec: LectureScan['echec'];
};
/** Ce que la sonde demande en plus des ports : à la box si elle ouvre des ports pour les objets, aux caméras si leur vidéo est protégée. */
export type BrutAudit = { upnp: string | null; cameras: { id: string; port: number; code: number }[] };

const JOUR = 864e5,
  FRAIS = 7 * JOUR,
  VALABLE = 180 * JOUR; // une mesure vaut une semaine, une réponse six mois
const ADMIN: TypeId[] = ['box', 'repeteur', 'pont', 'camera'];
type Modele = Pick<Constat, 'id' | 'enonce' | 'souci' | 'pourquoi' | 'faire' | 'sources'>;

const PORTS: (Modele & { id: ConstatPort })[] = [
  {
    id: 'depasse',
    enonce: 'Aucune commande à distance dépassée n’est ouverte',
    souci: 'Une commande à distance dépassée est ouverte',
    pourquoi: 'Telnet et rlogin envoient tout en clair, mot de passe compris. Le chiffrement de PPTP peut être cassé.',
    faire: 'Coupe ce service dans les réglages de l’appareil, puis mets-le à jour.',
    sources: [
      hygiene(21, 'Utiliser des protocoles sécurisés dès qu’ils existent'),
      cis('4.6', 'Administrer les équipements de façon sûre, sans Telnet ni HTTP'),
    ],
  },
  {
    id: 'clair',
    enonce: 'Aucun partage de fichiers en clair (FTP) n’est ouvert',
    souci: 'Des fichiers se partagent en clair (FTP)',
    pourquoi: 'Quelqu’un déjà connecté au réseau pourrait lire les fichiers et le mot de passe.',
    faire: 'Coupe FTP dans les réglages de l’appareil. S’il faut partager, choisis une solution chiffrée.',
    sources: [
      hygiene(21, 'Utiliser des protocoles sécurisés dès qu’ils existent'),
      etsi('5.5-1', 'Communiquer avec un chiffrement à l’état de l’art'),
    ],
  },
  {
    id: 'commande',
    enonce: 'Aucun objet ne se laisse commander à distance sans raison',
    souci: 'Un objet se laisse commander à distance',
    pourquoi:
      'SSH, le partage d’écran ou le bureau à distance sur une caméra ou une télé donnent une prise de plus à un intrus.',
    faire: 'Coupe l’accès à distance dans les réglages de l’objet si personne ne s’en sert.',
    sources: [cis('4.8', 'Désactiver les services inutiles'), etsi('5.6-1', 'Désactiver les interfaces inutilisées')],
  },
  {
    id: 'partage',
    enonce: 'Aucun partage de fichiers inattendu n’est ouvert',
    souci: 'Un partage de fichiers inattendu est ouvert',
    pourquoi: 'Un dossier partagé par erreur se lit depuis toute la maison.',
    faire: 'Coupe le partage de fichiers sur l’appareil, ou limite-le aux personnes concernées.',
    sources: [cis('4.8', 'Désactiver les services inutiles'), etsi('5.6-5', 'N’activer que les services nécessaires')],
  },
  {
    id: 'sensible',
    enonce: 'Aucun service sensible n’est ouvert à toute la maison',
    souci: 'Un service sensible est ouvert à toute la maison',
    pourquoi:
      'Bases de données, Docker, débogage Android, relais, Modbus : ces services sont souvent sans mot de passe, et certains donnent le contrôle de la machine.',
    faire: 'Limite le service à la machine elle-même, ou coupe-le. L’analyse de l’appareil donne le geste exact.',
    sources: [cis('4.8', 'Désactiver les services inutiles'), etsi('5.6-5', 'N’activer que les services nécessaires')],
  },
];
const WEB: Modele = {
  id: 'web',
  enonce: 'Les pages de réglage de la box, du Wi-Fi et des caméras sont chiffrées',
  souci: 'Des pages de réglage ne sont pas chiffrées',
  pourquoi: 'Sur une page sans chiffrement, le mot de passe tapé circule en clair dans la maison.',
  faire:
    'Tape « https:// » devant l’adresse de la page. Le navigateur prévient que le certificat est inconnu : c’est courant pour une box ou une caméra, à condition d’être chez toi ou passé par ton VPN. Si rien ne s’ouvre, l’appareil ne le propose pas : règle-le depuis un appareil relié par câble, avec un mot de passe qui ne sert nulle part ailleurs.',
  sources: [
    wifi(16, 'Sécuriser l’administration du point d’accès'),
    cis('4.6', 'Administrer les équipements de façon sûre, sans Telnet ni HTTP'),
  ],
};
const VIDEO: Modele = {
  id: 'video',
  enonce: 'La vidéo des caméras demande un mot de passe',
  souci: 'Une caméra donne sa vidéo sans mot de passe',
  pourquoi: 'Sans mot de passe, tout appareil de la maison peut regarder l’image.',
  faire:
    'Dans l’app de la caméra, cherche « RTSP » ou « ONVIF ». Donne-lui un mot de passe, ou coupe-le si rien ne s’en sert.',
  sources: [
    etsi('5.5-5', 'N’ouvrir les fonctions sensibles qu’après authentification'),
    cyberObjets(5, 'Vérifier les paramètres de sécurité'),
  ],
};
const UPNP: Modele = {
  id: 'upnp',
  enonce: 'La box n’ouvre pas de port à la demande des objets (UPnP)',
  souci: 'La box peut ouvrir des ports à la demande des objets (UPnP)',
  pourquoi: 'Avec UPnP, un objet piraté peut demander à la box d’ouvrir la maison à Internet, sans prévenir personne.',
  faire:
    'Avec la TV d’Orange, laisse-le actif : le décodeur s’en sert, et le couper peut dégrader l’image. Regarde plutôt de temps en temps la liste des ports ouverts. Sinon, coupe-le dans les réglages avancés de la box. Une console de jeux ou un logiciel de partage peut en avoir besoin : si quelque chose ne marche plus, réactive-le.',
  sources: [cisa(8, 'Désactiver UPnP')],
};
const INVENTAIRE: Modele = {
  id: 'inventaire',
  enonce: 'Tous les appareils du réseau sont reconnus',
  souci: 'Il reste des appareils à reconnaître',
  pourquoi: 'On ne protège que ce qu’on connaît. Un appareil inconnu peut être un objet oublié, ou un intrus.',
  faire:
    'Demande à la famille ce que c’est, puis donne-lui un nom et un type. Si personne ne sait, change le mot de passe du Wi-Fi.',
  sources: [
    hygiene(7, 'Autoriser la connexion aux seuls équipements maîtrisés'),
    cyberWifi(8, 'Maîtriser les autorisations de connexion'),
    cis('1.1', 'Tenir un inventaire des équipements'),
  ],
};
const SEPARATION: Modele = {
  id: 'separation',
  enonce: 'Les objets connectés sont séparés des téléphones et des ordinateurs',
  souci: 'Les objets partagent le réseau des téléphones et des ordinateurs',
  pourquoi: 'Sur un seul réseau, un objet piraté peut s’attaquer directement aux ordinateurs.',
  faire:
    'Active le Wi-Fi « invité » de la box et mets-y les objets qui n’ont besoin que d’Internet. Essaie avec un seul d’abord : une enceinte ou une télé peut ne plus être vue par les téléphones. Vigie ne les verra plus non plus.',
  sources: [
    hygiene(19, 'Segmenter le réseau et mettre en place un cloisonnement'),
    cyberWifi(9, 'Créer un réseau séparé pour les invités et les objets'),
    cisa(10, 'Créer un Wi-Fi invité'),
  ],
};
const SUSPECT: Modele = {
  id: 'suspect',
  enonce: 'Aucun comportement suspect depuis 7 jours',
  souci: 'Un comportement suspect a été vu ces 7 derniers jours',
  pourquoi: 'Un appareil qui fouille le réseau, touche le honeypot ou distribue des adresses est peut-être piraté.',
  faire:
    'Ouvre l’événement dans les journaux pour voir quel appareil est en cause, puis débranche-le le temps de comprendre.',
  sources: [hygiene(36, 'Activer et configurer les journaux')],
};
const MAJS: Modele = {
  id: 'majs',
  enonce: 'Les mises à jour des objets ont été vérifiées depuis moins de six mois',
  souci: 'Des mises à jour sont à vérifier',
  pourquoi: 'Une faille connue et non corrigée est la porte d’entrée la plus courante.',
  faire: 'Réglages, « Mises à jour » donne les étapes par objet et un message prêt pour la famille.',
  sources: [
    hygiene(34, 'Définir une politique de mise à jour'),
    wifi(18, 'Maintenir les points d’accès à jour'),
    cyberObjets(3, 'Mettre à jour sans tarder'),
  ],
};

const EXPOSE: Modele = {
  id: 'expose',
  enonce: 'Aucun appareil de la maison n’est ouvert à Internet',
  souci: 'Un appareil de la maison est ouvert à Internet',
  pourquoi:
    'Un port ouvert laisse n’importe qui, partout dans le monde, essayer d’entrer. Des programmes les cherchent jour et nuit.',
  faire:
    'Demande à la famille si quelqu’un en a besoin. Sinon, supprime la règle dans les réglages réseau de la box (NAT/PAT, IPv6 ou DMZ).',
  sources: [
    hygiene(23, 'Cloisonner les services visibles depuis Internet'),
    cis('4.8', 'Désactiver les services inutiles'),
  ],
};
const PAREFEU: Modele = {
  id: 'parefeu',
  enonce: 'Le pare-feu de la box filtre ce qui vient d’Internet',
  souci: 'Le pare-feu de la box est réglé au plus faible',
  pourquoi: 'C’est la première barrière entre Internet et la maison.',
  faire:
    'Dans les réglages de la box, « Pare-feu », choisis « Moyen ». « Élevé » protège plus, mais peut gêner la télé.',
  sources: [hygiene(22, 'Mettre en place une passerelle d’accès sécurisé à Internet')],
};

/** Ce qu'aucune sonde ne peut voir sans essayer un mot de passe, ce que Vigie ne fait jamais. La box reliée répond à certaines. */
const QUESTIONS: Modele[] = [
  {
    id: 'q-box',
    enonce: 'Le mot de passe de réglage de la box a été changé',
    souci: 'La box a encore son mot de passe de réglage d’origine',
    pourquoi: 'Celui d’origine se devine ou se lit sur l’étiquette.',
    faire: 'Dans la page de la box, choisis un mot de passe long, différent de celui du Wi-Fi.',
    sources: [
      hygiene(12, 'Changer les éléments d’authentification par défaut'),
      cyberWifi(2, 'Modifier le mot de passe de la box'),
      cis('4.7', 'Gérer les comptes par défaut'),
    ],
  },
  {
    id: 'q-wifi',
    enonce: 'Le mot de passe du Wi-Fi est long et ne sert nulle part ailleurs',
    souci: 'Le mot de passe du Wi-Fi est court, ou sert ailleurs',
    pourquoi: 'Un mot de passe court se casse sans même entrer dans la maison.',
    faire: 'Vise une vingtaine de caractères. Tous les appareils seront à reconnecter.',
    sources: [wifi(10, 'Chiffrement robuste et mot de passe long'), cyberWifi(1, 'Modifier le mot de passe du Wi-Fi')],
  },
  {
    id: 'q-wpa',
    enonce: 'Le Wi-Fi utilise WPA2 ou WPA3',
    souci: 'Le Wi-Fi n’utilise ni WPA2 ni WPA3',
    pourquoi: 'Les anciens chiffrements, WEP et WPA, se cassent.',
    faire: 'Dans les réglages Wi-Fi de la box, choisis WPA2 (AES) ou WPA3.',
    sources: [wifi(10, 'Chiffrement robuste et mot de passe long'), cyberWifi(5, 'Utiliser WPA2 ou WPA3')],
  },
  {
    id: 'q-wps',
    enonce: 'Le bouton de connexion rapide (WPS) est coupé',
    souci: 'Le bouton de connexion rapide (WPS) est actif',
    pourquoi: 'WPS affaiblit un Wi-Fi par ailleurs bien protégé.',
    faire: 'Dans les réglages Wi-Fi de la box, coupe WPS.',
    sources: [wifi(15, 'Désactiver systématiquement WPS'), cyberWifi(3, 'Désactiver WPS'), cisa(7, 'Désactiver WPS')],
  },
  {
    id: 'q-distance',
    enonce: 'La box ne se règle pas depuis Internet',
    souci: 'La box peut se régler depuis Internet',
    pourquoi: 'L’administration à distance montre la page de réglage de la box au monde entier.',
    faire: 'Dans les réglages de la box, coupe « Administration à distance » ou « Accès à distance ».',
    sources: [
      cyberWifi(4, 'Désactiver l’administration à distance'),
      cisa(6, 'Désactiver l’administration à distance'),
    ],
  },
  {
    id: 'q-objets',
    enonce: 'Les mots de passe d’origine des caméras et des objets ont été changés',
    souci: 'Des caméras ou des objets ont encore leur mot de passe d’origine',
    pourquoi: 'Les mots de passe d’usine sont publics, et des programmes les essaient en continu.',
    faire: 'Dans l’app de chaque objet, commence par les caméras.',
    sources: [
      cyberObjets(2, 'Modifier les mots de passe par défaut'),
      etsi('5.1-1', 'Mot de passe propre à chaque appareil ou choisi'),
    ],
  },
];

/** Par où commencer : ce qu'un inconnu peut exploiter tout de suite, puis ce qui l'aide, puis l'entretien. */
const ORDRE = [
  'suspect',
  'expose',
  'sensible',
  'video',
  'depasse',
  'q-objets',
  'q-box',
  'q-distance',
  'parefeu',
  'upnp',
  'commande',
  'partage',
  'clair',
  'q-wpa',
  'q-wps',
  'q-wifi',
  'inventaire',
  'web',
  'majs',
  'separation',
];

const s = (n: number) => (n > 1 ? 's' : '');
/** Les services de chaque appareil, relus avec les règles et le type d'aujourd'hui. null : aucune réponse récente. */
const servicesDe = (db: DatabaseSync, a: AppareilBase, t: number): Ouvert[] | null => {
  const r = finies(db, a.lieu, 'analyse', a.id).find(
    (x) => x.etat === 'fait' && t - (x.fini ?? x.t) < FRAIS && (x.resultat as Resultat | null)?.services?.length,
  )?.resultat as Resultat | undefined;
  return r ? r.services.map(({ port, protocole, indice }) => ({ port, protocole, indice })) : null;
};
/** Le verdict commun à tout ce qui se vérifie appareil par appareil. */
function conclure(
  m: Modele,
  par: Constat['par'],
  cibles: number,
  vus: number,
  preuves: Preuve[],
  quoi = 'appareil',
): Constat {
  const e = quoi === 'caméra' ? 'e' : '',
    reste = cibles - vus,
    n = new Set(preuves.map((p) => p.id)).size,
    manque = reste ? ` ${reste} ${quoi}${s(reste)} sans réponse récente : Vigie ne peut rien en dire.` : '';
  const verdict: Verdict = n ? 'mauvais' : !vus ? 'inconnu' : reste ? 'partiel' : 'bon';
  return {
    ...m,
    par,
    verdict,
    preuves,
    detail: n
      ? `${n} ${quoi}${s(n)} concerné${e}${s(n)}.${manque}`
      : !vus
        ? 'Aucune réponse récente. Lance l’audit quand la maison est joignable.'
        : `Rien trouvé sur ${vus} ${quoi}${s(vus)} vérifié${e}${s(vus)}.${manque}`,
  };
}

export function lireAudit(db: DatabaseSync, lieu: string, t = Date.now()): LectureAudit {
  const l = lieux(db).find((x) => x.id === lieu);
  if (!l) throw new Refus('Ce lieu n’existe plus.');
  const tous = appareils(db, lieu).filter((a) => a.type !== 'internet'),
    apps = tous.filter((a) => !estPersonnel(a) && a.ip),
    vus = new Map(apps.map((a) => [a.id, servicesDe(db, a, t)]));
  const fait = finies(db, lieu, 'audit').find((x) => x.etat === 'fait' && t - (x.fini ?? x.t) < FRAIS),
    brut = (fait?.resultat ?? null) as BrutAudit | null;
  const box = tous.find((a) => a.type === 'box'),
    constats: Constat[] = [];

  const reconnus = apps.filter((a) => vus.get(a.id));
  for (const m of PORTS)
    constats.push(
      conclure(
        m,
        'sonde',
        apps.length,
        reconnus.length,
        reconnus.flatMap((a) => {
          const o = vus.get(a.id)!;
          return o
            .filter((x) => constatDe(x) === m.id)
            .flatMap((x) => {
              const j = juger(a.type, x, o);
              return j.risque === 'revoir' ? [{ id: a.id, texte: `${j.nom}, port ${nomPort(x)}` }] : [];
            });
        }),
      ),
    );

  const admin = apps.filter((a) => ADMIN.includes(a.type));
  if (admin.length)
    constats.push(
      conclure(
        WEB,
        'sonde',
        admin.length,
        admin.filter((a) => vus.get(a.id)).length,
        admin.flatMap((a) => {
          const o = vus.get(a.id) ?? [],
            page = o.find((x) => /^HTTP\/\S+ (2\d\d|3\d\d|401|403)\b/.test(x.indice ?? ''));
          return page && !o.some((x) => x.indice === 'TLS')
            ? [{ id: a.id, texte: `page sans chiffrement, port ${page.port}` }]
            : [];
        }),
      ),
    );

  const cameras = apps.filter((a) => a.type === 'camera');
  if (cameras.length) {
    const codes = (id: string) => brut?.cameras.filter((c) => c.id === id) ?? [],
      parle = (c: { code: number }) => c.code === 200 || c.code === 401 || c.code === 403;
    constats.push(
      conclure(
        VIDEO,
        'sonde',
        cameras.length,
        cameras.filter((a) => codes(a.id).some(parle)).length,
        cameras.flatMap((a) =>
          codes(a.id)
            .filter((c) => c.code === 200)
            .map((c) => ({ id: a.id, texte: `vidéo décrite sans mot de passe, port ${c.port}` })),
        ),
        'caméra',
      ),
    );
  }
  if (box) {
    const indice = (vus.get(box.id) ?? []).find((x) => constatDe(x) === 'upnp');
    constats.push({
      ...UPNP,
      par: 'sonde',
      ...(brut?.upnp
        ? {
            verdict: 'mauvais',
            detail: 'La box répond à la découverte UPnP, qui sert à ouvrir des ports à la demande.',
            preuves: [{ id: box.id, texte: brut.upnp }],
          }
        : {
            verdict: 'inconnu',
            preuves: indice ? [{ id: box.id, texte: `port ${nomPort(indice)}, d’habitude utilisé par UPnP` }] : [],
            detail: brut
              ? 'La box n’a pas répondu à la question. Elle peut refuser de répondre à travers un VPN : regarde dans ses réglages.'
              : agentPresent(db, lieu, t) || l.acces === 'agent'
                ? 'L’agent ne sait pas encore poser cette question. Regarde dans les réglages de la box.'
                : 'Pas encore demandé à la box. Lance l’audit.',
          }),
    });
  }

  const inconnus = tous.filter((a) => a.nouveau || a.type === 'inconnu'),
    caches = inconnus.filter(estPersonnel).length; // comptés, jamais nommés
  constats.push({
    ...INVENTAIRE,
    par: 'vigie',
    verdict: inconnus.length ? 'mauvais' : l.inventorie ? 'bon' : 'inconnu',
    preuves: inconnus
      .filter((a) => !estPersonnel(a))
      .map((a) => ({ id: a.id, texte: a.nouveau ? 'nouveau' : 'type inconnu' })),
    detail: inconnus.length
      ? `${inconnus.length} appareil${s(inconnus.length)} à reconnaître.${caches ? ` Dont ${caches} personnel${s(caches)}, à voir sur la carte.` : ''}`
      : l.inventorie
        ? `${tous.length} appareils, tous reconnus.`
        : 'L’inventaire n’est pas encore fait.',
  });

  // Vigie ne surveille qu'une plage : si elle y voit des deux, ils sont ensemble. L'inverse ne prouve rien. Aucun appareil personnel n'est nommé.
  const objets = apps.filter(
      (a) => !ADMIN.slice(0, 3).includes(a.type) && a.type !== 'serveur' && a.type !== 'inconnu',
    ),
    perso = tous.some((a) => estPersonnel(a) && a.ip);
  if (objets.length)
    constats.push({
      ...SEPARATION,
      par: 'vigie',
      preuves: [],
      verdict: perso ? 'mauvais' : 'inconnu',
      detail: perso
        ? `${objets.length} objet${s(objets.length)} et des appareils personnels partagent le même réseau, ${l.plage}.`
        : 'Aucun appareil personnel vu à côté des objets. Vigie ne peut pas conclure.',
    });

  const evts = db
      .prepare(
        `SELECT appareil, titre FROM evenement WHERE lieu = ? AND t >= ? AND ${SQL_OUVERTE} AND fait IN ('honeypot', 'balayage', 'ports', 'dhcp', 'usurpation')`,
      )
      .all(lieu, t - FRAIS) as { appareil: string | null; titre: string }[],
    { entend, raison } = ecouteDuLieu(db, lieu, t);
  constats.push({
    ...SUSPECT,
    par: 'vigie',
    verdict: evts.length ? 'mauvais' : entend ? 'bon' : 'inconnu',
    preuves: [], // sans dire qui : il peut s'agir d'un appareil personnel
    detail: evts.length
      ? `${evts.length} alerte${s(evts.length)} encore à traiter.`
      : entend
        ? 'L’agent n’a rien signalé.'
        : raison
          ? `L’agent est là, mais il n’entend pas le réseau : ${raison}.`
          : agentPresent(db, lieu, t)
            ? 'L’agent n’a pas dit s’il entend le réseau. S’il est ancien, mets-le à jour : Réglages, « Agents ».'
            : 'Seul un agent installé dans la maison peut le voir. Réglages, « Agents ».',
  });

  const suivis = tous.filter(suivi),
    retard = suivis.filter((a) => aVerifier(a, t));
  if (suivis.length)
    constats.push({
      ...MAJS,
      par: 'vigie',
      verdict: retard.length ? 'mauvais' : 'bon',
      preuves: retard.map((a) => ({ id: a.id, texte: 'à vérifier' })),
      detail: retard.length
        ? `${retard.length} objet${s(retard.length)} à vérifier.`
        : `${suivis.length} objet${s(suivis.length)}, d’après les dates notées dans les fiches.`,
    });

  // Ce que la box dit elle-même. Pas reliée, elle ne dit rien, et Vigie non plus.
  const p = box ? protections(db, lieu, t) : null,
    muetteBox =
      l.acces === 'agent'
        ? 'Seule la box peut le dire, et Vigie doit pouvoir la joindre directement.'
        : 'Seule la box peut le dire. Relie-la : Réglages, « Lieux », puis « La box ».';
  if (box) {
    const o = p?.ouvertures ?? [],
      manque = p?.manque.length ? ` La box n’a pas répondu pour ${p.manque.join(', ')}.` : '';
    constats.push({
      ...EXPOSE,
      par: 'box',
      verdict: o.length ? 'mauvais' : !p?.portsLus ? 'inconnu' : p.manque.length ? 'partiel' : 'bon',
      preuves: o.map((x) => ({ id: x.appareil ?? box.id, texte: [x.qui, x.quoi, x.cause].filter(Boolean).join(', ') })),
      detail: !p
        ? muetteBox
        : o.length
          ? `${o.length} ouverture${s(o.length)} vers la maison.${manque}`
          : !p.portsLus
            ? 'La box n’a pas voulu répondre à cette question.'
            : `Aucune ouverture dans la box.${manque}`,
    });
    const n = p?.parefeu ?? '';
    constats.push({
      ...PAREFEU,
      par: 'box',
      preuves: [],
      verdict: /^low$/i.test(n) ? 'mauvais' : /^(medium|high)$/i.test(n) ? 'bon' : 'inconnu',
      detail: !p
        ? muetteBox
        : !n
          ? 'La box n’a pas voulu répondre à cette question.'
          : `Réglé sur « ${niveau(n)} ».${/^(low|medium|high)$/i.test(n) ? '' : ' Vigie ne sait pas juger ce réglage : regarde dans la box.'}`,
    });
  }
  /** Une réponse de la box vaut mieux qu'un souvenir. null : elle ne tranche pas, on demande. */
  const parBox = (id: string): Partial<Constat> | null => {
    if (id === 'q-box' && p?.origine)
      return { verdict: 'mauvais', detail: 'Le mot de passe donné à Vigie est celui d’usine.' };
    if (id === 'q-wps' && p?.wifi?.length && p.wifi.every((w) => w.wps !== null)) {
      const n = p.wifi.filter((w) => w.wps).length;
      return {
        verdict: n ? 'mauvais' : 'bon',
        detail: n ? `Actif sur ${n} réseau${n > 1 ? 'x' : ''} Wi-Fi.` : 'Coupé sur tous les réseaux Wi-Fi.',
      };
    }
    if (id === 'q-wpa' && p?.wifi?.length) {
      const v = p.wifi.map((w) => wifiSolide(w.mode)),
        modes = [...new Set(p.wifi.map((w) => w.mode).filter(Boolean))].join(', ');
      return v.includes(false)
        ? {
            verdict: 'mauvais',
            souci: 'Le Wi-Fi accepte un ancien chiffrement, ou aucun',
            detail: `Réglé sur ${modes}.`,
          }
        : v.includes(null)
          ? null
          : { verdict: 'bon', detail: `Réglé sur ${modes}.` };
    }
    return null;
  };

  const reponses = lireReponses(db, lieu);
  for (const q of QUESTIONS) {
    const dit = parBox(q.id);
    if (dit) {
      constats.push({ ...q, par: 'box', preuves: [], verdict: 'inconnu', detail: '', ...dit });
      continue;
    }
    const r = Object.hasOwn(reponses, q.id) ? reponses[q.id] : undefined,
      vieux = !!r && t - r.t > VALABLE;
    constats.push({
      ...q,
      par: 'toi',
      preuves: [],
      ...(r && { reponse: r }),
      verdict: !r || vieux ? 'inconnu' : r.oui ? 'bon' : 'mauvais',
      detail: !r
        ? 'Vigie ne peut pas le voir. À toi de répondre.'
        : vieux
          ? 'Ta réponse a plus de six mois. Vérifie de nouveau.'
          : 'D’après ta réponse.',
    });
  }
  const scan = lireScan(db, lieu),
    questions = enCours(db, lieu).some((x) => x.genre === 'audit');
  constats.sort((a, b) => ORDRE.indexOf(a.id) - ORDRE.indexOf(b.id));
  return {
    constats,
    enCours: scan.enCours ?? (questions ? 'questions' : null),
    reste: scan.reste,
    dernier: scan.derniere?.fini ?? null,
    echec: scan.echec,
  };
}

const lireReponses = (db: DatabaseSync, lieu: string) =>
  JSON.parse(
    (db.prepare('SELECT audit FROM lieu WHERE id = ?').get(lieu) as { audit: string } | undefined)?.audit ?? '{}',
  ) as Record<string, { oui: boolean; t: number }>;
/** `oui` null : la réponse est retirée. */
export function repondre(db: DatabaseSync, lieu: string, question: string, oui: unknown, t = Date.now()) {
  if (!lieux(db).some((l) => l.id === lieu)) throw new Refus('Ce lieu n’existe plus.');
  if (!QUESTIONS.some((q) => q.id === question) || (oui !== null && typeof oui !== 'boolean'))
    throw new Refus('Réponse inconnue.');
  const { [question]: _, ...autres } = lireReponses(db, lieu);
  db.prepare('UPDATE lieu SET audit = ? WHERE id = ?').run(
    JSON.stringify(oui === null ? autres : { ...autres, [question]: { oui, t } }),
    lieu,
  );
}
/** Toujours notre propre mesure : un agent ne reçoit jamais ce travail. */
export function conclureAudit(db: DatabaseSync, t: Tache, brut: unknown): BrutAudit {
  if (!lieux(db).find((l) => l.id === t.lieu)?.joignable)
    throw new Refus('La maison ne répondait pas. Rien n’a pu être vérifié.');
  return brut as BrutAudit;
}
