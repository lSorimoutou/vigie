// La porte des agents : la seule chose de Vigie qu'une maison piratée peut atteindre. Le contrat est dans docs/protocole-agent.md.
// Tout ce qui entre est faux jusqu'à preuve du contraire, et un agent n'agit que sur son propre lieu.

import { existsSync, readFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { pipeline } from 'node:stream/promises';
import { empreinte, lier, propre, type Systeme, suivreEcoute, suivreMaj } from '../lib/agents.ts';
import { type Fait, NIVEAUX } from '../lib/alertes.ts';
import {
  type AppareilBase,
  appareils,
  ecrireReglage,
  jour,
  type LieuBase,
  lieux,
  lireReglage,
  noter,
  transaction,
  trouver,
} from '../lib/base.ts';
import { envoyerAlertes } from '../lib/courriel.ts';
import { juger, lireRegles } from '../lib/moteur.ts';
import { type Dit, estProto, PROTOCOLES } from '../lib/protocoles.ts';
import { dansPlage, deviner, duree, estPersonnel, mesurable, versIp } from '../lib/regles.ts';
import { clore, poser } from '../lib/suivi.ts';
import { enCours, prendre } from '../lib/taches.ts';
import { decrire, garderTrame, limiterTrames, oublierTrames } from '../lib/trames.ts';
import type { Mesure } from './etat.ts';
import { appliquer, inscrire } from './index.ts'; // boucle d'import sans danger : ce ne sont que des fonctions, appelées plus tard
import { RECONNUS } from './sonde.ts';
import { echouer, terminerTache } from './taches.ts';

const MINUTE = 60_000,
  JOUR = 864e5,
  MO = 1_048_576;

// ---- Ce que l'agent envoie, vérifié champ par champ ----

type Objet = Record<string, unknown>;
const objet = (v: unknown): Objet => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Objet) : {});
const liste = (v: unknown, max = 200) => (Array.isArray(v) ? v.slice(0, max).map(objet) : []);
const entier = (v: unknown, min: number, max: number) =>
  typeof v === 'number' && v >= min && v <= max ? Math.round(v) : null;
/** Dans la plage du lieu, et écrite de la seule façon normale : « 10.99.0.007 » passerait sinon pour un autre appareil. */
const lireIp = (v: unknown, plage: string) =>
  typeof v === 'string' && dansPlage(v, plage) && versIp(v.split('.').reduce((t, x) => t * 256 + Number(x), 0)) === v
    ? v
    : '';
/** En majuscules, comme la Livebox. Une adresse de groupe ou vide ne désigne personne. */
const lireMac = (v: unknown) =>
  typeof v === 'string' && /^[0-9a-f][02468ace](:[0-9a-f]{2}){5}$/i.test(v) && !/^[0:]+$/.test(v)
    ? v.toUpperCase()
    : '';
const DEMANDES = 5;
const mots = (v: unknown, max: number, lire: (x: string) => string) =>
  Array.isArray(v) ? [...new Set(v.slice(0, max).flatMap((x) => (typeof x === 'string' && lire(x)) || []))] : [];
const lireNom = (v: unknown) => {
  const n =
    typeof v === 'string'
      ? v
          .slice(0, 255)
          .split('.')[0]
          .replace(/[^\w-]/g, '')
          .slice(0, 63)
      : '';
  return n.toLowerCase() === 'none' ? '' : n;
};
// Une liste fermée : sinon un agent volé fabriquerait autant d'alertes que de noms de service.
const SERVICES: Record<string, string> = {
  ssh: 'accès SSH',
  telnet: 'accès Telnet',
  smb: 'partage de fichiers',
  ftp: 'serveur FTP',
  http: 'site de caméra',
  rtsp: 'flux de caméra',
};

/** Les ports du honeypot, les mêmes que dans agent/honeypot.go. */
const PIEGES = [21, 22, 23, 80, 445, 554];

type Vu = { ip: string; mac: string; nom: string; latence: number | null; ports: number[] };
/** `cle` et `dit` (sa date, à l'horloge de l'agent) reconnaissent une ligne envoyée deux fois. */
type Ligne = { cle: string; dit: number };
type Contact = Ligne & {
  t: number;
  ip: string;
  service: string;
  port: number;
  identifiant: string;
  client: string;
  demandes: string[];
  essais: number;
  secondes: number;
};
const GENRES = ['balayage', 'dhcp', 'ports', 'usurpation'] as const;
type Alerte = Ligne & {
  genre: (typeof GENRES)[number];
  t: number;
  ip: string;
  mac: string;
  avant: string;
  adresses: number;
  ports: number;
  nmap: boolean;
  secondes: number;
};
/** Ce qu'un appareil dit de lui-même à tout le réseau. */
type Annonce = { mac: string; nom: string; systeme: string; par: string[]; services: string[] };
const PAR: Record<string, string> = { dhcp: 'DHCP', mdns: 'mDNS', ssdp: 'SSDP', llmnr: 'LLMNR', netbios: 'NetBIOS' };
/** Une ligne du journal du réseau : le même message, répété pendant une minute. */
type Message = Dit & { mac: string; ip: string; fois: number; debut: number; fin: number };
type Releve = {
  journal: Message[];
  version: string;
  complet: boolean;
  box: { ms: number; pertes: number } | null;
  vus: Map<string, Vu>;
  coupures: (Ligne & { debut: number; fin: number })[];
  alertes: Alerte[];
  honeypot: Contact[];
  annonces: Annonce[];
  resultats: { tache: number; brut: unknown; erreur: string }[];
  echec: { erreur: string; t: number } | null;
  systeme: Systeme | null;
  ecoute: string;
  pieges: number[] | null;
};

/** null : ce n'est pas un relevé. Une ligne fausse est laissée de côté, les autres comptent. */
export function lireReleve(corps: unknown, plage: string, depuis: number, t: number): Releve | null {
  const o = objet(corps),
    envoi = entier(o.t, 0, Number.MAX_SAFE_INTEGER);
  if (envoi === null || typeof o.complet !== 'boolean') return null;
  // L'horloge de l'agent peut être fausse : seul l'écart entre deux de ses dates compte. Jamais dans le futur, ni avant son installation.
  const date = (v: unknown) => {
    const d = entier(v, 0, Number.MAX_SAFE_INTEGER);
    return d === null ? null : Math.min(t, Math.max(t - envoi + d, t - 30 * JOUR, depuis));
  };
  const maj = objet(o.maj),
    majT = date(maj.t),
    s = objet(o.systeme),
    listes = entier(s.listes, 1, Number.MAX_SAFE_INTEGER);
  const vus = new Map<string, Vu>(),
    b = objet(o.box),
    ms = entier(b.ms, 0, MINUTE),
    pertes = entier(b.pertes, 0, 100);
  if (o.complet)
    for (const a of liste(o.appareils, 1024)) {
      const ip = lireIp(a.ip, plage);
      if (ip && !vus.has(ip))
        vus.set(ip, {
          ip,
          mac: lireMac(a.mac),
          nom: lireNom(a.nom),
          latence: entier(a.latence, 0, MINUTE),
          ports: Array.isArray(a.ports) ? RECONNUS.filter((p) => (a.ports as unknown[]).includes(p)) : [],
        });
    }
  return {
    version: propre(o.version, 20),
    complet: o.complet,
    vus,
    box: ms === null || pertes === null || pertes === 100 ? null : { ms, pertes },
    coupures: liste(o.coupures).flatMap((c) => {
      const debut = date(c.debut),
        fin = date(c.fin);
      return debut !== null && fin !== null && fin - debut >= 1000
        ? [{ cle: 'coupure', dit: c.fin as number, debut, fin }]
        : [];
    }),
    // Celui qui fouille le réseau peut cacher son adresse IP : sa MAC suffit.
    // Un vieux routeur rebranché distribue des adresses depuis une autre plage que celle de la maison : pour lui, toute adresse privée compte.
    alertes: liste(o.alertes).flatMap((a) => {
      const ip = lireIp(a.ip, a.genre === 'dhcp' ? `${a.ip}/24` : plage),
        d = date(a.t),
        genre = GENRES.find((g) => g === a.genre),
        cache = genre === 'balayage' && a.ip === undefined && !!lireMac(a.mac);
      return (ip || cache) && d !== null && genre
        ? [
            {
              cle: `${genre} ${ip}`,
              dit: a.t as number,
              genre,
              t: d,
              ip,
              mac: lireMac(a.mac),
              avant: lireMac(a.avant),
              adresses: entier(a.adresses, 0, 65535) ?? 0,
              ports: entier(a.ports, 0, 65535) ?? 0,
              nmap: a.nmap === true,
              secondes: entier(a.secondes, 0, 86400) ?? 0,
            },
          ]
        : [];
    }),
    honeypot: liste(o.honeypot).flatMap((h) => {
      const ip = lireIp(h.ip, plage),
        d = date(h.t),
        port = entier(h.port, 1, 65535),
        identifiant = propre(h.identifiant, 60),
        client = propre(h.client, 80),
        demandes = mots(h.demandes, DEMANDES, (x) => propre(x, 60).replaceAll(' ; ', ' ')),
        essais = Math.max(1, entier(h.essais, 0, 1e6) ?? 1),
        secondes = entier(h.secondes, 0, 86400) ?? 0;
      const service =
        typeof h.service === 'string' && Object.hasOwn(SERVICES, h.service) ? SERVICES[h.service] : 'service';
      return ip && d !== null && port
        ? [
            {
              cle: `${ip} ${port} ${service} ${essais} ${secondes} ${identifiant}`,
              dit: h.t as number,
              t: d,
              ip,
              port,
              service,
              identifiant,
              client,
              demandes,
              essais,
              secondes,
            },
          ]
        : [];
    }),
    annonces: o.complet
      ? liste(o.annonces).flatMap((a) => {
          const mac = lireMac(a.mac);
          return mac
            ? [
                {
                  mac,
                  nom: lireNom(a.nom),
                  systeme: propre(a.systeme, 60),
                  par: mots(a.par, 5, (x) => PAR[x] ?? ''),
                  services: mots(a.services, 12, (x) => (/^[a-z0-9-]{1,40}$/.test(x) ? x : '')),
                },
              ]
            : [];
        })
      : [],
    journal: o.complet
      ? liste(o.journal).flatMap((x) => {
          const mac = lireMac(x.mac),
            debut = date(x.debut),
            fin = date(x.fin),
            proto = estProto(x.proto) ? x.proto : null,
            sens = proto && PROTOCOLES[proto].sens.find((s) => s === x.sens),
            nombre = entier(x.nombre, 1, 65535) ?? 0;
          if (!mac || debut === null || fin === null || !proto || !sens) return [];
          const quoi = nombre
            ? ''
            : proto === 'arp'
              ? lireIp(x.quoi, plage)
              : proto === 'tcp'
                ? String(entier(Number(x.quoi), 1, 65535) ?? '')
                : propre(x.quoi, 80).replace(/[{}«»]/g, '');
          return (proto === 'arp' || proto === 'tcp') && !quoi && !nombre
            ? []
            : [
                {
                  mac,
                  ip: lireIp(x.ip, plage),
                  proto,
                  sens,
                  quoi,
                  nombre,
                  fois: entier(x.fois, 1, 1e9) ?? 1,
                  debut: Math.min(debut, fin),
                  fin,
                },
              ];
        })
      : [],
    resultats: liste(o.resultats).flatMap((r) => {
      const tache = entier(r.tache, 1, Number.MAX_SAFE_INTEGER);
      return tache === null
        ? []
        : [
            {
              tache,
              brut: r.brut,
              erreur: 'erreur' in r ? propre(r.erreur, 200) || 'L’agent n’a pas pu faire ce travail.' : '',
            },
          ];
    }),
    ecoute: propre(o.ecoute, 200),
    pieges: Array.isArray(o.pieges) ? PIEGES.filter((p) => (o.pieges as unknown[]).includes(p)) : null,
    echec: majT === null ? null : { erreur: propre(maj.erreur, 200), t: majT },
    systeme:
      typeof s.nom !== 'string'
        ? null
        : {
            nom: propre(s.nom, 60) || 'Linux',
            auto: typeof s.auto === 'boolean' ? s.auto : null,
            attente: entier(s.attente, 0, 99_999),
            securite: entier(s.securite, 0, 99_999),
            redemarrage: s.redemarrage === true,
            listes: listes && Math.min(t, t - envoi + listes),
          },
  };
}

// ---- La mémoire d'un lieu : jamais dans la base ----

/** `de` et `macs` portent aussi les MAC des appareils personnels : c'est pour ça que rien de tout ceci n'est écrit. */
type Memoire = {
  prochain: number;
  dernier: number; // le prochain tour permis, le dernier relevé complet compté
  macs: Map<string, string>;
  de: Map<string, string>; // MAC par adresse IP au dernier relevé, et par appareil
  partagees: Set<string>; // vues sur plusieurs adresses : un répéteur Wi-Fi prête la sienne à ce qui passe par lui
  ports: Map<string, number[]>; // par adresse IP et MAC : l'agent ne les donne qu'une fois
  taches: Map<number, { agent: string; t: number }>; // les travaux confiés, à qui et depuis quand
  telephones: Set<string>; // MAC d'inconnus qui se sont présentés comme un téléphone ou un ordinateur
  recus: Set<string>;
  vifs: number[]; // lignes déjà comptées, et heures des dernières alertes
};
const memoires = new Map<string, Memoire>();
function memoire(lieu: string, t: number): Memoire {
  let m = memoires.get(lieu);
  if (!m)
    memoires.set(
      lieu,
      (m = {
        prochain: 0,
        dernier: t,
        macs: new Map(),
        de: new Map(),
        partagees: new Set(),
        ports: new Map(),
        taches: new Map(),
        telephones: new Set(),
        recus: new Set(),
        vifs: [],
      }),
    );
  return m;
}
/** Un relevé en cours de lecture. */
type Ici = { db: DatabaseSync; lieu: LieuBase; m: Memoire; t: number; qui: Map<string, Origine> };
/** La MAC de chaque appareil : celle de la base (objets), sinon celle retenue en mémoire (téléphones et inconnus). */
function macsConnues(db: DatabaseSync, lieu: string, m: Memoire) {
  const r = new Map(m.de);
  for (const a of db.prepare("SELECT id, mac FROM appareil WHERE lieu = ? AND mac <> ''").all(lieu) as {
    id: string;
    mac: string;
  }[])
    r.set(a.id, a.mac.toUpperCase());
  return r;
}

// ---- Le relevé complet ----

/** La box ne connaît pas toujours le nom d'un appareil. Lui, il le dit. */
function nommerParAnnonces(r: Releve) {
  const noms = new Map(r.annonces.filter((a) => a.nom).map((a) => [a.mac, a.nom]));
  for (const v of r.vus.values()) v.nom ||= noms.get(v.mac) ?? '';
}

const RELAIS = ['internet', 'box', 'repeteur', 'pont']; // leur MAC peut couvrir celle des autres : elle ne prouve pas qui est là
/** Rend vrai si une alerte doit partir tout de suite. */
function inventaire(ici: Ici, r: Releve): boolean {
  const { db, lieu, m, t } = ici;
  const parMac = Map.groupBy(
    [...r.vus.values()].filter((v) => v.mac),
    (v) => v.mac,
  );
  for (const [mac, l] of parMac) if (l.length > 1 && m.partagees.size < 1000) m.partagees.add(mac);
  const connues = macsConnues(db, lieu.id, m),
    avant = appareils(db, lieu.id),
    relais = new Set(avant.filter((a) => RELAIS.includes(a.type)).map((a) => connues.get(a.id)));
  const sure = (mac: string | undefined): mac is string => !!mac && !m.partagees.has(mac) && !relais.has(mac);
  const proprietaires = Map.groupBy(
    avant.filter((a) => sure(connues.get(a.id))),
    (a) => connues.get(a.id)!,
  );
  const aQui = (mac: string) => {
    const l = sure(mac) ? proprietaires.get(mac) : undefined;
    return l?.length === 1 ? l[0] : undefined;
  };

  // Une adresse inconnue, ou tenue par un autre appareil que prévu. Au premier inventaire elle entre tout de suite, ensuite il faut la voir deux fois.
  const candidats = new Set(
    (db.prepare('SELECT ip FROM candidat WHERE lieu = ?').all(lieu.id) as { ip: string }[]).map((c) => c.ip),
  );
  db.prepare('DELETE FROM candidat WHERE lieu = ?').run(lieu.id);
  let connus = avant;
  for (const v of r.vus.values()) {
    const apps = connus,
      tenue = apps.find((a) => a.ip === v.ip),
      b = apps.find((a) => a.id === aQui(v.mac)?.id);
    // S'il répond aussi à son ancienne adresse sans qu'on voie sa MAC, on ne sait pas : il ne bouge pas.
    const deplace =
      b && b.ip !== v.ip && tenue?.type !== 'box' && (!r.vus.has(b.ip) || !!r.vus.get(b.ip)!.mac) ? b : undefined;
    if (tenue && !deplace) continue;
    const p = m.ports.get(`${v.ip} ${v.mac}`) ?? [];
    if (lieu.inventorie && !candidats.has(v.ip)) {
      db.prepare('INSERT INTO candidat VALUES (?, ?)').run(lieu.id, v.ip);
      continue;
    }
    const autres = sure(v.mac)
      ? apps.filter((a) => sure(connues.get(a.id)) && connues.get(a.id) !== v.mac).map((a) => a.id)
      : [];
    const id = inscrire(db, lieu, { ip: v.ip, ports: p, nom: v.nom, meme: deplace?.id, autres });
    if (id) {
      rattacher(db, lieu.id, id, v.ip, t);
      connus = appareils(db, lieu.id);
    }
  }
  if (!lieu.inventorie && r.vus.size) {
    db.prepare('UPDATE lieu SET inventorie = 1 WHERE id = ?').run(lieu.id);
    noter(db, {
      lieu: lieu.id,
      appareil: null,
      type: 'Action',
      vif: false,
      titre: 'Premier inventaire terminé',
      brut: `${appareils(db, lieu.id).length - avant.length} appareils trouvés`,
      t,
    });
  }

  // Qui porte quelle MAC. Dans la base, seulement pour un objet reconnu, jamais pour un appareil personnel ni un inconnu qui pourrait l'être.
  const apps = appareils(db, lieu.id),
    box = apps.find((a) => a.type === 'box');
  m.macs = new Map([...r.vus.values()].filter((v) => v.mac).map((v) => [v.ip, v.mac]));
  for (const id of m.de.keys()) if (!apps.some((a) => a.id === id)) m.de.delete(id);
  for (const a of apps) {
    const v = a.ip ? r.vus.get(a.ip) : undefined,
      qui = v && aQui(v.mac);
    if (!v || !sure(v.mac) || a === box || (qui && qui.id !== a.id)) continue;
    m.de.set(a.id, v.mac);
    if (mesurable(a) && !(deviner(v.nom, []).personnel && !deviner(a.nomReseau, []).personnel))
      db.prepare("UPDATE appareil SET mac = ? WHERE id = ? AND mac = ''").run(v.mac, a.id);
  }
  let vif = false;
  const vb = box && r.vus.get(box.ip);
  if (box && vb?.mac) {
    const mac = connues.get(box.id),
      autres = parMac
        .get(vb.mac)!
        .filter((v) => v.ip !== box.ip)
        .map((v) => apps.find((a) => a.ip === v.ip)),
      qui = aQui(vb.mac) ?? autres[0];
    // Derrière un répéteur, tout porte sa MAC : rien d'anormal. Sur la box et une seule autre machine, c'est une usurpation possible.
    const repeteur = relais.has(vb.mac) || autres.length > 1 || autres.some((a) => a && RELAIS.includes(a.type));
    if (mac && mac !== vb.mac && !repeteur) {
      vif = usurper(ici, box, mac, vb.mac, qui);
    }
    if (sure(vb.mac) && !qui) db.prepare('UPDATE appareil SET mac = ? WHERE id = ?').run(vb.mac, box.id);
  }

  appliquer(
    db,
    lieu.id,
    new Map(
      apps
        .filter((a) => a.ip)
        .map((a): [string, Mesure] => [a.id, { repond: r.vus.has(a.ip), latence: r.vus.get(a.ip)?.latence ?? null }]),
    ),
    r.box,
    t,
  );
  oublierPersonnels(db, lieu.id);
  m.dernier = t;
  return vif;
}
const usurper = (ici: Ici, box: AppareilBase, avant: string, mac: string, qui: AppareilBase | undefined, t?: number) =>
  signaler(
    ici,
    box,
    'usurpation',
    `{${box.id}} : une autre machine répond à sa place`,
    [
      `adresse MAC avant : ${avant}`,
      `adresse MAC maintenant : ${qui && estPersonnel(qui) ? 'non gardée, appareil personnel' : mac}`,
      ...(qui && !estPersonnel(qui) ? [`même adresse MAC que : {${qui.id}}`] : []),
      'la box a été remplacée, ou un appareil se fait passer pour elle',
    ],
    t,
  );
const SEMAINE = 7 * JOUR;
/** Garde sur la fiche ce qu'un objet annonce, sans jamais dire quand. Rien pour un appareil personnel, ni pour un inconnu qui se présente comme un téléphone. */
function noterAnnonces({ db, lieu, m, t }: Ici, l: Annonce[]) {
  const connues = macsConnues(db, lieu.id, m),
    apps = appareils(db, lieu.id);
  for (const x of l) {
    const [a, ...autres] = m.partagees.has(x.mac) ? [] : apps.filter((y) => connues.get(y.id) === x.mac);
    if (
      !a ||
      autres.length ||
      estPersonnel(a) ||
      (!mesurable(a) && (deviner(x.nom, []).personnel || PERSO.test(x.systeme)))
    )
      continue;
    const v = a.annonces,
      neufs = x.services.filter((s) => !v.services?.includes(s)),
      jamais = !v.depuis,
      plus = (de: string[] = [], n: string[], max: number) => [...new Set([...de, ...n])].slice(0, max);
    const apres = {
      depuis: v.depuis ?? jour(t),
      nom: x.nom || v.nom,
      systeme: x.systeme || v.systeme,
      par: plus(v.par, x.par, 5),
      services: plus(v.services, x.services, 30),
    };
    if (JSON.stringify(apres) === JSON.stringify(v)) continue;
    db.prepare('UPDATE appareil SET annonces = ? WHERE id = ?').run(JSON.stringify(apres), a.id);
    // La première semaine sert de repère : beaucoup d'objets ne parlent que de temps en temps.
    if (!jamais && t - v.depuis! > SEMAINE && neufs.length && (v.services?.length ?? 0) < 30 && mesurable(a))
      noter(db, {
        lieu: lieu.id,
        appareil: a.id,
        type: 'Changement',
        vif: true,
        fait: 'annonce',
        titre: `{${a.id}} annonce ${neufs.length > 1 ? 'de nouveaux services' : 'un nouveau service'}`,
        brut: `services : ${neufs.join(', ')}\nl’objet le dit lui-même à tout le réseau\nsouvent une mise à jour, ou une fonction activée`,
        t,
      });
  }
}
const PERSO = /android|iphone|ipad|\bios\b|msft|mac ?os/i;
/** Le journal du réseau. Une ligne reste dehors dès qu'elle vient d'un appareil personnel ou le cite, et tout s'efface quand un inconnu se révèle en être un. */
function noterJournal(ici: Ici, l: Message[]): boolean {
  const { db, lieu, m } = ici,
    apps = appareils(db, lieu.id),
    parId = new Map(apps.map((a) => [a.id, a])),
    parIp = new Map(apps.filter((a) => a.ip).map((a) => [a.ip, a])),
    qui = new Map<string, AppareilBase | null>();
  const noms = new Set(
      apps
        .filter(estPersonnel)
        .flatMap((a) => [a.nom, a.nomReseau])
        .filter(Boolean)
        .map((x) => x.toLowerCase()),
    ),
    suivies = lireRegles(db).some((r) => r.actif && r.fait === 'trame');
  for (const x of l)
    if (
      !m.partagees.has(x.mac) &&
      x.proto === 'dhcp' &&
      (PERSO.test(x.quoi) || deviner(x.quoi.split(' ')[0], []).personnel) &&
      m.telephones.size < 1000 &&
      !apps.some((a) => a.mac.toUpperCase() === x.mac && mesurable(a))
    ) {
      m.telephones.add(x.mac);
      db.prepare('DELETE FROM trame WHERE lieu = ? AND mac = ?').run(lieu.id, x.mac);
    }
  let alerte = false;
  for (const x of l) {
    const cle = `${x.mac} ${x.ip}`;
    if (!qui.has(cle)) qui.set(cle, origine(ici, x.ip, x.mac).a);
    const a = qui.get(cle)!,
      tenue = parIp.get(x.ip),
      cible = x.proto === 'arp' ? parIp.get(x.quoi) : undefined;
    if ((m.telephones.has(x.mac) && !(a && mesurable(a))) || [a, tenue, cible].some((y) => y && estPersonnel(y)))
      continue;
    if (!a && m.partagees.has(x.mac)) continue; // derrière un répéteur, un téléphone porte la même MAC que lui
    if (
      ['llmnr', 'netbios'].includes(x.proto) &&
      x.sens === 'cherche' &&
      (noms.has(x.quoi.toLowerCase()) || deviner(x.quoi, []).personnel)
    )
      continue; // il cherche un téléphone ou un ordinateur par son nom
    const ligne = { ...x, lieu: lieu.id, appareil: a?.id ?? null }; // la MAC reste : elle seule permet de tout effacer si c'est un téléphone
    garderTrame(db, ligne);
    if (suivies) alerte = signalerTrame(ici, ligne) || alerte;
  }
  // Un inconnu a sa fiche maintenant : ses premières lignes la rejoignent, ou disparaissent.
  for (const [id, mac] of macsConnues(db, lieu.id, m)) {
    const a = parId.get(id);
    if (a && !estPersonnel(a) && !m.partagees.has(mac))
      db.prepare('UPDATE trame SET appareil = ? WHERE lieu = ? AND mac = ? AND appareil IS NULL').run(id, lieu.id, mac);
  }
  const perso = apps.filter(estPersonnel);
  oublierTrames(
    db,
    lieu.id,
    perso,
    perso.flatMap((a) => m.de.get(a.id) ?? []).filter((x) => !m.partagees.has(x)),
  );
  limiterTrames(
    db,
    lieu.id,
    l.map((x) => x.mac),
  );
  return alerte;
}
/** Une règle suit ce message : un événement par appareil, par règle et par jour. */
function signalerTrame(ici: Ici, x: Message & { appareil: string | null }): boolean {
  const { db, lieu } = ici,
    d = decrire(x),
    e = { lieu: lieu.id, appareil: x.appareil, fait: 'trame' as const, ...d, n: x.fois, t: x.fin },
    j = juger(db, e);
  if (
    !j.regle ||
    db
      .prepare(
        "SELECT 1 FROM evenement WHERE lieu = ? AND fait = 'trame' AND regle = ? AND appareil IS ? AND t > ? AND (appareil IS NOT NULL OR brut LIKE ?)",
      )
      .get(lieu.id, j.regle, x.appareil, x.fin - JOUR, `%adresse MAC : ${x.mac}%`)
  )
    return false;
  return compter(ici, noter(db, { ...e, type: 'Sécurité', vif: true, sansMail: !resteAlertes(ici) }));
}
/** L'intrus touche souvent le honeypot avant d'avoir sa fiche : ses premiers événements la rejoignent. */
function rattacher(db: DatabaseSync, lieu: string, id: string, ip: string, t: number) {
  db.prepare(`UPDATE evenement SET appareil = ?1, titre = replace(replace(titre, 'Un appareil inconnu', '{' || ?1 || '}'), 'un appareil inconnu', '{' || ?1 || '}')
    WHERE lieu = ?2 AND appareil IS NULL AND type IN ('Honeypot', 'Sécurité') AND t > ?3 AND brut LIKE ?4`).run(
    id,
    lieu,
    t - 10 * MINUTE,
    `origine : ${ip}\n%`,
  );
}
/** Un inconnu s'est révélé être un appareil personnel : sa MAC s'efface, et l'heure aussi, sauf pour le honeypot (l'exception prévue). */
function oublierPersonnels(db: DatabaseSync, lieu: string) {
  const perso =
    "appareil IN (SELECT id FROM appareil WHERE lieu = ?1 AND (personnel = 1 OR type IN ('tel', 'tablette', 'ordi')))";
  for (const e of db
    .prepare(
      `SELECT id, brut FROM evenement WHERE lieu = ?1 AND type IN ('Honeypot', 'Sécurité') AND ${perso} AND brut LIKE '%\nadresse MAC : %'`,
    )
    .all(lieu) as { id: number; brut: string }[])
    db.prepare('UPDATE evenement SET brut = ? WHERE id = ?').run(e.brut.replace(/\nadresse MAC : .*/, ''), e.id);
  db.prepare(
    `UPDATE evenement SET t = t - t % 86400000 + 43200000 WHERE lieu = ?1 AND type = 'Sécurité' AND t % 86400000 <> 43200000 AND ${perso}`,
  ).run(lieu);
}

/** Aucun relevé complet depuis 90 secondes : ce silence compte comme un tour où rien ne répond. Trois de suite, et le lieu est injoignable, sans panne par appareil. */
export function tourSansReleve(db: DatabaseSync, lieu: LieuBase, t = Date.now()) {
  if (lieu.vuA === null || t - memoire(lieu.id, t).dernier < 90_000) return; // jamais vu : on attend encore le premier agent
  const m = new Map(
    appareils(db, lieu.id)
      .filter((a) => a.ip)
      .map((a): [string, Mesure] => [a.id, { repond: false, latence: null }]),
  );
  if (m.size) transaction(db, () => appliquer(db, lieu.id, m, null, t));
}

// ---- Les événements ----

type Origine = { a: AppareilBase | null; lignes: string[] };
/** À qui est cette adresse IP. La MAC tranche : prendre l'adresse d'un appareil autorisé ne donne pas son autorisation. */
function origine({ db, lieu, m }: Ici, ip: string, vue: string): Origine {
  const mac = vue || (m.macs.get(ip) ?? ''),
    apps = appareils(db, lieu.id),
    connues = macsConnues(db, lieu.id, m),
    sure = !!mac && !m.partagees.has(mac);
  const parMac = sure ? apps.filter((a) => connues.get(a.id) === mac) : [],
    parIp = ip ? apps.find((a) => a.ip === ip) : undefined,
    sienne = parIp && connues.get(parIp.id);
  const usurpe = sure && !!sienne && sienne !== mac && !m.partagees.has(sienne),
    a = parMac.length === 1 ? parMac[0] : usurpe ? null : (parIp ?? null);
  return {
    a,
    lignes: [
      `origine : ${ip || 'adresse IP cachée'}`,
      ...(mac && !(a && estPersonnel(a)) ? [`adresse MAC : ${mac}`] : []),
      ...(!a && usurpe ? [`adresse habituelle de : {${parIp!.id}}`] : []),
    ],
  };
}
/** Au-delà de 30 alertes en une heure, la suite garde son niveau mais part sans e-mail : un agent volé ne doit pas remplir ta boîte. */
const resteAlertes = ({ m, t }: Ici) => (m.vifs = m.vifs.filter((x) => x > t - 60 * MINUTE)).length < 30;

/** Une alerte « Sécurité », une fois par appareil et par 24 heures. Pour un appareil personnel, le jour sans l'heure. */
function signaler(
  ici: Ici,
  a: AppareilBase | null,
  fait: Fait,
  titre: string,
  lignes: string[],
  t = ici.t,
  n = 1,
): boolean {
  const { db, lieu } = ici,
    quand = a && estPersonnel(a) ? jour(t) : t;
  if (
    db
      .prepare(
        "SELECT 1 FROM evenement WHERE lieu = ? AND type = 'Sécurité' AND appareil IS ? AND titre = ? AND t > ? AND (appareil IS NOT NULL OR brut LIKE ?)",
      )
      .get(lieu.id, a?.id ?? null, titre, quand - JOUR, `${lignes[0]}\n%`)
  )
    return false;
  return compter(
    ici,
    noter(db, {
      lieu: lieu.id,
      appareil: a?.id ?? null,
      type: 'Sécurité',
      vif: true,
      fait,
      n,
      sansMail: !resteAlertes(ici),
      titre,
      brut: lignes.join('\n'),
      t: quand,
    }),
  );
}
/** Vrai si un e-mail doit partir sans attendre la minute. */
const compter = (ici: Ici, { niveau, mail }: { niveau: number; mail: boolean }) => {
  if (niveau) ici.m.vifs.push(ici.t);
  return mail;
};
function noterAlerte(ici: Ici, x: Alerte): boolean {
  const { a, lignes } = origine(ici, x.ip, x.mac),
    qui = a ? `{${a.id}}` : 'Un appareil inconnu';
  if (x.genre === 'dhcp')
    return (
      a?.type !== 'box' &&
      signaler(
        ici,
        a,
        'dhcp',
        `${qui} distribue des adresses à la place de la box`,
        [
          ...lignes,
          'les appareils peuvent perdre Internet, ou passer par lui sans le savoir',
          'souvent un répéteur mal réglé, parfois une attaque',
        ],
        x.t,
      )
    );
  if (x.genre === 'usurpation') {
    const box = appareils(ici.db, ici.lieu.id).find((b) => b.type === 'box'),
      relais = !!a && a.id !== box?.id && RELAIS.includes(a.type);
    return (
      !!box &&
      x.ip === box.ip &&
      !!x.mac &&
      !!x.avant &&
      !relais &&
      !ici.m.partagees.has(x.mac) &&
      usurper(ici, box, x.avant, x.mac, a && a.id !== box.id ? a : undefined, x.t)
    );
  }
  const mienne =
    ici.lieu.acces === 'relais'
      ? [
          'si c’est la machine de Vigie ou ton relais VPN, c’est Vigie qui travaille : mets-la en exception dans la règle',
        ]
      : [];
  if (x.genre === 'ports')
    return signaler(
      ici,
      a,
      'ports',
      x.nmap ? `${qui} a lancé un scan nmap` : `${qui} essaie les portes de l’agent`,
      [
        ...lignes,
        `ports essayés : ${x.ports} en ${x.secondes} s`,
        x.nmap
          ? 'ses messages portent la signature de nmap, un outil qui cherche des failles'
          : 'un appareil ordinaire n’en essaie qu’un ou deux',
        ...mienne,
      ],
      x.t,
      x.ports,
    );
  return signaler(
    ici,
    a,
    'balayage',
    `${qui} cherche les autres machines du réseau`,
    [
      ...lignes,
      `balayage : ${x.adresses} adresses en ${x.secondes} s`,
      'un appareil ordinaire en interroge quelques-unes',
      ...mienne,
    ],
    x.t,
    x.adresses,
  );
}

const lireBrut = (brut: string) =>
  Object.fromEntries(
    brut.split('\n').map((l) => {
      const i = l.indexOf(' : ');
      return [l.slice(0, i), l.slice(i + 3)];
    }),
  ) as Record<string, string | undefined>;
/** Les contacts d'un même appareil sur un même service se regroupent pendant 10 minutes. Gardé, avec l'heure, aussi pour un appareil personnel : il est peut-être piraté. */
function noterHoneypot(ici: Ici, h: Contact): boolean {
  const { db, lieu } = ici,
    o = ici.qui.get(h.ip) ?? origine(ici, h.ip, ''),
    { a, lignes } = o;
  ici.qui.set(h.ip, o); // un relevé peut porter 200 contacts de la même adresse
  const brut = (n: number, secondes: number, ids: string[], client: string, demandes: string[]) =>
    [
      ...lignes,
      `service : ${h.service}`,
      `port : ${h.port}`,
      `tentatives : ${n} en ${secondes} s`,
      `identifiants essayés : ${ids.join(', ') || 'aucun'}`,
      ...(client ? [`programme : ${client}`] : []),
      ...(demandes.length ? [`demandes : ${demandes.join(' ; ')}`] : []),
      'mot de passe : masqué',
      'rien n’a été ouvert, la connexion est fermée',
    ].join('\n');
  const deja = db
    .prepare(
      "SELECT id, t, titre, brut, niveau FROM evenement WHERE lieu = ? AND type = 'Honeypot' AND appareil IS ? AND t > ? AND t < ? AND brut LIKE ? ORDER BY t DESC LIMIT 1",
    )
    .get(
      lieu.id,
      a?.id ?? null,
      h.t - 10 * MINUTE,
      h.t + 10 * MINUTE,
      `origine : ${a ? '%' : h.ip}\n%service : ${h.service}\nport : %`,
    ) as { id: number; t: number; titre: string; brut: string; niveau: number } | undefined;
  if (!deja)
    return compter(
      ici,
      noter(db, {
        lieu: lieu.id,
        appareil: a?.id ?? null,
        type: 'Honeypot',
        vif: true,
        sansMail: !resteAlertes(ici),
        n: h.essais,
        titre: `Honeypot touché par ${a ? `{${a.id}}` : 'un appareil inconnu'}`,
        brut: brut(h.essais, h.secondes, h.identifiant ? [h.identifiant] : [], h.client, h.demandes),
        t: h.t,
      }),
    );
  const b = lireBrut(deja.brut),
    [avant = 0, s = 0] = (b.tentatives ?? '').match(/\d+/g)?.map(Number) ?? [],
    deja5 = (v: string | undefined, sep: string) => (v && v !== 'aucun' ? v.split(sep) : []);
  const ids = [
      ...new Set([...deja5(b['identifiants essayés'], ', '), ...(h.identifiant ? [h.identifiant] : [])]),
    ].slice(0, 5),
    demandes = [...new Set([...deja5(b.demandes, ' ; '), ...h.demandes])].slice(0, DEMANDES),
    n = Math.min(avant + h.essais, 1e6);
  const texte = brut(
    n,
    Math.max(s, h.secondes, Math.round((h.t - deja.t) / 1000) + h.secondes),
    ids,
    b.programme ?? h.client,
    demandes,
  );
  db.prepare('UPDATE evenement SET brut = ?, n = ? WHERE id = ?').run(texte, n, deja.id);
  // Il insiste : une règle plus haute peut s'appliquer maintenant.
  const j = juger(db, {
    id: deja.id,
    lieu: lieu.id,
    appareil: a?.id ?? null,
    fait: 'honeypot',
    titre: deja.titre,
    brut: texte,
    n,
    t: deja.t,
  });
  if (j.niveau <= deja.niveau) return false;
  const mail = j.mail && resteAlertes(ici) && !!lireReglage(db, 'courriel');
  db.prepare('UPDATE evenement SET niveau = ?, vif = 1, regle = ?, mail = max(mail, ?) WHERE id = ?').run(
    j.niveau,
    j.regle,
    Number(mail),
    deja.id,
  );
  // Déjà vue ou rangée : elle redevient nouvelle, sinon personne ne saurait que ça s'aggrave.
  poser(db, deja.id, 'nouvelle', `Le niveau monte : ${NIVEAUX[j.niveau].nom}.`, ici.t);
  return compter(ici, { niveau: j.niveau, mail });
}
function noterCoupure({ db, lieu }: Ici, c: { debut: number; fin: number }) {
  const box = appareils(db, lieu.id).find((a) => a.type === 'box');
  noter(db, {
    lieu: lieu.id,
    appareil: box?.id ?? null,
    type: 'Connexion',
    vif: false,
    titre: `${box ? `{${box.id}} : ` : ''}Internet coupé pendant ${duree(c.fin - c.debut)}`,
    brut: 'la box répondait toujours : la panne venait d’Internet\nvu par l’agent, envoyé au retour de la connexion',
    t: c.fin,
  });
}
/** Les plus anciens partent : une maison piratée ne remplit pas le disque du serveur. */
function limiter(db: DatabaseSync, lieu: string) {
  for (const [filtre, max] of [
    ["AND type = 'Honeypot'", 5000],
    ["AND type = 'Connexion'", 2000],
    ["AND type = 'Sécurité'", 2000],
    ['', 50_000],
  ] as const)
    db.prepare(
      `DELETE FROM evenement WHERE id IN (SELECT id FROM evenement WHERE lieu = ? ${filtre} ORDER BY t DESC, id DESC LIMIT -1 OFFSET ?)`,
    ).run(lieu, max);
}

const titreMuet = (nom: string) => `L’agent « ${nom} » ne donne plus signe`;
/** Chaque minute : les agents muets depuis 15 minutes, et les travaux qui n'aboutiront plus. `depuis` : avant, Vigie n'écoutait pas elle-même. */
export function surveillerAgents(db: DatabaseSync, depuis: number, t = Date.now()) {
  transaction(db, () => {
    for (const a of db
      .prepare('SELECT id, lieu, nom, vu FROM agent WHERE muet = 0 AND max(coalesce(vu, cree), ?) < ?')
      .all(depuis, t - 15 * MINUTE) as { id: string; lieu: string; nom: string; vu: number }[]) {
      db.prepare('UPDATE agent SET muet = 1 WHERE id = ?').run(a.id);
      noter(db, {
        lieu: a.lieu,
        appareil: null,
        type: 'Surveillance',
        vif: true,
        titre: titreMuet(a.nom),
        brut: `aucun signe depuis environ ${duree(t - a.vu)}\nmachine éteinte, Internet coupé ou agent arrêté`,
        t,
      });
    }
    for (const l of lieux(db)) {
      const m = memoires.get(l.id),
        present = !!db.prepare('SELECT 1 FROM agent WHERE lieu = ? AND vu > ?').get(l.id, t - 10 * MINUTE);
      for (const x of enCours(db, l.id)) {
        const pris = m?.taches.get(x.id);
        if (pris && pris.t < t - 10 * MINUTE) {
          m!.taches.delete(x.id);
          echouer(db, x, 'L’agent n’a pas rendu ce travail à temps. Relance-le.');
        } else if (x.etat === 'attente' && l.acces === 'agent' && !present && x.t < t - 10 * MINUTE)
          echouer(db, x, 'Aucun agent ne répond dans cette maison.');
      }
    }
  });
}

// ---- Un relevé, du début à la fin ----

type Agent = { id: string; lieu: string; nom: string; vu: number; cree: number; muet: number; honeypot: number };
const agentDe = (db: DatabaseSync, cle: string) =>
  db.prepare('SELECT id, lieu, nom, vu, cree, muet, honeypot FROM agent WHERE cle = ?').get(empreinte(cle)) as
    | Agent
    | undefined;

type Reponse = { statut: number; corps: Objet; alerte?: boolean };
const refus = (statut: number, erreur: string): Reponse => ({ statut, corps: { erreur } });
/** `alerte` : quelque chose de grave vient d'arriver, l'e-mail n'attend pas la minute. */
export function recevoir(db: DatabaseSync, cle: string, corps: unknown, t = Date.now()): Reponse {
  const lu = transaction(db, () => {
    const agent = agentDe(db, cle),
      lieu = agent && lieux(db).find((l) => l.id === agent.lieu); // relu ici : il a pu être révoqué pendant l'envoi
    if (!agent || !lieu) return refus(401, 'Agent inconnu.');
    const r = lireReleve(corps, lieu.plage, agent.cree, t);
    if (!r) return refus(400, 'Relevé illisible.');
    const m = memoire(lieu.id, t),
      ici: Ici = { db, lieu, m, t, qui: new Map() },
      cles = new Set<string>();
    // Si notre réponse s'est perdue, l'agent renvoie les mêmes lignes : elles ne comptent qu'une fois.
    // Il recalcule ses dates à chaque envoi : à deux secondes près, c'est la même.
    const neuves = <T extends Ligne>(l: T[]) =>
      l.filter((x) => {
        const n = Math.round(x.dit / 2000),
          [c, ...voisines] = [n, n - 1, n + 1].map((k) => `${agent.id} ${x.cle} ${k}`);
        return ![c, ...voisines].some((k) => m.recus.has(k) || cles.has(k)) && !!cles.add(c);
      });
    db.prepare('UPDATE agent SET vu = ?, muet = 0, version = ? WHERE id = ?').run(t, r.version, agent.id);
    if (agent.muet)
      clore(
        db,
        { lieu: agent.lieu, appareil: null, fait: 'muet', titre: titreMuet(agent.nom) },
        'retablie',
        'L’agent répond de nouveau.',
        t,
      );
    if (agent.muet)
      noter(db, {
        lieu: lieu.id,
        appareil: null,
        type: 'Surveillance',
        vif: false,
        titre: `L’agent « ${agent.nom} » est de retour`,
        brut: `silence d’environ ${duree(t - agent.vu)}`,
        t,
      });
    let alerte = false;
    if (m.ports.size > 2000) m.ports.clear();
    for (const v of r.vus.values()) if (v.ports.length) m.ports.set(`${v.ip} ${v.mac}`, v.ports);
    // Un tour par minute au plus, avec 15 secondes de souplesse : trois relevés en une seconde ne font pas trois absences.
    if (r.complet && t >= m.prochain - 15_000) {
      m.prochain = Math.max(m.prochain, t) + MINUTE;
      nommerParAnnonces(r);
      alerte = inventaire(ici, r);
      noterAnnonces(ici, r.annonces);
    }
    if (r.complet) alerte = noterJournal(ici, r.journal) || alerte;
    for (const c of neuves(r.coupures)) noterCoupure(ici, c);
    for (const x of neuves(r.alertes)) alerte = noterAlerte(ici, x) || alerte;
    for (const h of neuves(r.honeypot)) alerte = noterHoneypot(ici, h) || alerte;
    alerte = suivreEcoute(db, agent, r, t) || alerte;
    const maj = suivreMaj(db, agent, r, t);
    if (r.complet || cles.size) limiter(db, lieu.id);
    return { lieu, m, r, cles, alerte, agent, maj };
  });
  if ('statut' in lu) return lu;
  const { lieu, m, r, alerte, agent, maj } = lu;
  for (const c of lu.cles) m.recus.add(c);
  for (const c of m.recus) {
    if (m.recus.size <= 2000) break;
    m.recus.delete(c);
  }
  for (const x of r.resultats) rendre(db, lieu.id, m, x);
  const box = appareils(db, lieu.id).find((a) => a.type === 'box')?.ip ?? '';
  return {
    statut: 200,
    corps: {
      plage: lieu.plage,
      box,
      honeypot: !!agent.honeypot,
      taches: confier(db, lieu, m, agent.id, t),
      ...(maj && { maj }),
    },
    alerte,
  };
}
/** Un résultat n'est pris que pour un travail confié à ce lieu. `conclure` vérifie le contenu. */
function rendre(db: DatabaseSync, lieu: string, m: Memoire, x: Releve['resultats'][number]) {
  const tache = enCours(db, lieu).find((e) => e.id === x.tache);
  if (!m.taches.delete(x.tache) || !tache) return;
  try {
    if (x.erreur) {
      echouer(db, tache, x.erreur);
      return;
    }
    if ((JSON.stringify(x.brut) ?? '').length > 200_000) throw new Error('résultat trop long');
    terminerTache(db, tache, x.brut);
  } catch (e) {
    console.error('[agent]', (e as Error)?.message);
    echouer(db, tache, 'Le résultat de l’agent est illisible.');
  }
}
/** Une seule tâche à la fois par lieu, comme pour le serveur. Elle est redite au même agent tant qu'il n'a rien rendu : une réponse peut se perdre. */
function confier(db: DatabaseSync, lieu: LieuBase, m: Memoire, agent: string, t: number) {
  for (;;) {
    const prise = enCours(db, lieu.id).find((x) => x.etat === 'encours'),
      x = prise ?? prendre(db, lieu.id);
    if (!x || (prise && m.taches.get(x.id)?.agent !== agent)) return [];
    const ip = x.appareil ? trouver(db, x.appareil).ip : '';
    if (x.genre === 'scan' || x.genre === 'audit') {
      echouer(db, x, 'Un agent vient de prendre le relais. Relance le scan.');
      continue;
    } // il ne connaît pas ces travaux
    if (x.genre === 'analyse' && !lireIp(ip, lieu.plage)) {
      m.taches.delete(x.id);
      echouer(db, x, 'L’adresse IP manque dans la fiche.');
      continue;
    }
    if (!prise) m.taches.set(x.id, { agent, t });
    return [{ id: x.id, genre: x.genre, ...(x.genre === 'analyse' && { ip }) }];
  }
}

// ---- La porte ----

const FICHIERS: Record<string, string> = {
  '/agent.sh': 'agent.sh',
  '/agent/linux-amd64': 'linux-amd64',
  '/agent/linux-arm64': 'linux-arm64',
  '/agent/linux-arm': 'linux-arm',
  '/agent/MANIFESTE': 'MANIFESTE',
  '/agent/MANIFESTE.sig': 'MANIFESTE.sig',
};
const dossier = () => process.env.AGENT_DIR ?? './agent/dist';

/** La version de l'agent que Vigie sert, lue dans le manifeste signé. */
const versionServie = () => {
  try {
    return /^vigie-agent (\d+\.\d+\.\d+)$/m.exec(readFileSync(join(dossier(), 'MANIFESTE'), 'utf8'))?.[1] ?? '';
  } catch {
    return '';
  }
};

/** Compte par fenêtre de temps. Bornée : trop d'origines à la fois, et on repart de zéro (la limite globale, elle, tient toujours). */
function compteur(max: number, fenetre: number) {
  const vus = new Map<string, { n: number; fin: number }>();
  return {
    plein: (cle: string, t: number) => {
      const c = vus.get(cle);
      return !!c && c.fin > t && c.n >= max;
    },
    compter: (cle: string, t: number) => {
      const c = vus.get(cle);
      if (c && c.fin > t) {
        c.n++;
        return;
      }
      if (vus.size >= 1000) vus.clear();
      vus.set(cle, { n: 1, fin: t + fenetre });
    },
  };
}

function repondre(res: ServerResponse, { statut, corps }: Reponse, plus: Record<string, string> = {}) {
  res
    .writeHead(statut, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...plus,
    })
    .end(JSON.stringify(corps));
}
async function servir(res: ServerResponse, nom: string) {
  const f = await open(join(dossier(), nom)).catch(() => null);
  if (!f) {
    repondre(res, refus(404, 'Cette version de Vigie ne contient pas l’agent.'));
    return;
  }
  try {
    res.writeHead(200, {
      'content-type': nom.startsWith('linux') ? 'application/octet-stream' : 'text/plain; charset=utf-8',
      'content-length': (await f.stat()).size,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    await pipeline(f.createReadStream(), res);
  } finally {
    await f.close().catch(() => {});
  }
}
/** null : trop long. undefined : pas du JSON. */
async function lireCorps(req: IncomingMessage, max: number): Promise<unknown> {
  if (Number(req.headers['content-length'] ?? 0) > max) return null;
  const morceaux: Buffer[] = [];
  let n = 0;
  for await (const m of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    if ((n += m.length) > max) return null;
    morceaux.push(m);
  }
  try {
    return objet(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(morceaux))));
  } catch {
    return undefined;
  }
}

export function creerPorte(db: DatabaseSync, alerter = envoyerAlertes): Server {
  const essais = compteur(10, 15 * MINUTE),
    tousEssais = compteur(100, 15 * MINUTE),
    releves = compteur(90, MINUTE),
    connexions = new Map<string, number>();
  let envoi = 0;
  async function traiter(req: IncomingMessage, res: ServerResponse) {
    const { method, url = '' } = req,
      t = Date.now();
    if (method === 'GET' && Object.hasOwn(FICHIERS, url)) return servir(res, FICHIERS[url]);
    if (method !== 'POST' || (url !== '/lier' && url !== '/releve')) return repondre(res, refus(404, 'Rien ici.'));
    const trop = () => repondre(res, refus(413, 'Trop long.'), { connection: 'close' });
    if (url === '/lier') {
      const d = req.socket.remoteAddress ?? '';
      if (essais.plein(d, t) || tousEssais.plein('', t))
        return repondre(res, refus(429, 'Trop d’essais. Attends un quart d’heure.'));
      essais.compter(d, t);
      tousEssais.compter('', t); // compté avant de lire : cent demandes en même temps ne passent pas
      const c = await lireCorps(req, 4096);
      if (c === null) return trop();
      const fait = lier(db, objet(c));
      return repondre(res, fait ? { statut: 200, corps: fait } : refus(403, 'Code refusé.'));
    }
    // La clé d'abord : un inconnu ne nous fait pas lire un mégaoctet.
    const cle = /^Bearer ([\w-]{43})$/.exec(req.headers.authorization ?? '')?.[1],
      agent = cle && agentDe(db, cle);
    if (!agent) return repondre(res, refus(401, 'Agent inconnu.'));
    if (releves.plein(agent.id, t)) return repondre(res, refus(429, 'Trop de relevés.'));
    releves.compter(agent.id, t);
    const c = await lireCorps(req, MO);
    if (c === null) return trop();
    const r = recevoir(db, cle, c);
    repondre(res, r);
    if (r.alerte && t > envoi + 30_000) {
      envoi = t;
      await alerter(db).catch((e) => console.error('[courriel]', e));
    }
  }
  const porte = createServer(
    {
      maxHeaderSize: 8192,
      headersTimeout: 5000,
      requestTimeout: 15_000,
      keepAliveTimeout: 5000,
      connectionsCheckingInterval: 2000,
    },
    (req, res) => {
      traiter(req, res).catch((e) => {
        if (!req.socket.destroyed) console.error('[porte]', (e as Error)?.message); // une coupure en route n'est pas une erreur
        if (res.headersSent) res.destroy();
        else repondre(res, refus(500, 'Vigie n’a pas pu lire cette demande.'), { connection: 'close' });
      });
    },
  );
  porte.maxConnections = 200;
  porte.maxHeadersCount = 50;
  porte.setTimeout(30_000, (s) => s.destroy());
  porte.on('connection', (s) => {
    // une maison ne prend pas toute la place des autres
    const d = s.remoteAddress ?? '',
      n = (connexions.get(d) ?? 0) + 1;
    connexions.set(d, n);
    s.once('close', () => {
      const k = connexions.get(d)! - 1;
      if (k) connexions.set(d, k);
      else connexions.delete(d);
    });
    if (n > 32) s.destroy();
  });
  return porte;
}

/** Fermée par défaut : sans `PORTE`, Vigie n'ouvre aucun port. */
export function ouvrirPorte(db: DatabaseSync): Server | null {
  const port = Number(process.env.PORTE ?? 0),
    ouverte = Number.isInteger(port) && port > 0 && port < 65536;
  ecrireReglage(
    db,
    'porte',
    JSON.stringify({
      ouverte,
      programme: Object.values(FICHIERS).every((f) => existsSync(join(dossier(), f))),
      version: versionServie(),
    }),
  );
  if (!ouverte) return null;
  const porte = creerPorte(db);
  porte.on('error', (e) => {
    console.error('[porte]', e.message);
    ecrireReglage(db, 'porte', JSON.stringify({ ouverte: false, programme: false }));
  }); // la surveillance continue
  return porte.listen(port, () => console.log(`Porte des agents ouverte sur le port ${port}.`));
}
