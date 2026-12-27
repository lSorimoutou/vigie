// La Livebox d'Orange. Interface non officielle : une mise à jour d'Orange peut la casser.
// Que des lectures, toutes dans la liste `Lecture` plus bas. Aucune méthode qui change la box n'y figure.
import { type IncomingMessage, request } from 'node:http';
import { connect, type Socket } from 'node:net';
import { connect as chiffrer, type TLSSocket } from 'node:tls';
import { propre } from '../../lib/agents.ts';
import type { Ouverture, Prise, Secu, Simple } from '../../lib/box.ts';
import { EN_CLAIR, type Releve } from '../../lib/volume.ts';
import { AUTRE, CERTIFICAT, ErreurBox, type Hote, MUETTE, type Pilote, REFUS, SANS_VOLUME } from './pilote.ts';

const DELAI = 15_000,
  TAILLE_MAX = 8e6;
const DEBIT_MAX = 10e9; // bits par seconde : au-delà, le compteur est faux, pas le réseau

type Objet = Record<string, unknown>;
const objet = (v: unknown): Objet => (v && typeof v === 'object' ? (v as Objet) : {});

/** Par où parler à la box. `empreinte` : celle de son certificat, vérifiée avant d'envoyer quoi que ce soit. */
type Voie = { url: string; empreinte?: string };
/** Le certificat d'une box n'est signé par personne de connu. On retient donc son empreinte la première fois, et on refuse toute autre ensuite. */
const brancher = ({ url, empreinte }: Voie) =>
  new Promise<{ s: Socket; empreinte?: string }>((ok, non) => {
    const u = new URL(url),
      host = u.hostname.replace(/^\[|\]$/g, ''),
      tls = u.protocol === 'https:',
      port = Number(u.port) || (tls ? 443 : 80);
    const s: Socket = tls
      ? chiffrer({ host, port, rejectUnauthorized: false, minVersion: 'TLSv1.2', ciphers: 'DEFAULT:@SECLEVEL=0' })
      : connect({ host, port });
    s.setTimeout(DELAI, () => s.destroy(new Error('délai dépassé')));
    s.once('error', non);
    s.once(tls ? 'secureConnect' : 'connect', () => {
      const vue = tls ? (s as TLSSocket).getPeerCertificate().fingerprint256 : undefined;
      if (tls && !vue) s.destroy(new Error('sans certificat'));
      else if (empreinte && vue !== empreinte) {
        s.destroy();
        non(new ErreurBox(CERTIFICAT, true));
      } else ok({ s, empreinte: vue });
    });
  });
async function poster(voie: Voie, entetes: Record<string, string>, corps: Objet) {
  const { s, empreinte } = await brancher(voie),
    u = new URL(voie.url),
    envoi = JSON.stringify(corps),
    d = new TextDecoder();
  try {
    const r = await new Promise<IncomingMessage>((ok, non) => {
      // aucune redirection n'est suivie
      request(
        {
          method: 'POST',
          path: u.pathname,
          createConnection: () => s,
          signal: AbortSignal.timeout(DELAI),
          headers: {
            host: u.host,
            accept: '*/*',
            'content-type': 'application/x-sah-ws-4-call+json',
            'content-length': Buffer.byteLength(envoi),
            ...entetes,
          },
        },
        ok,
      )
        .on('error', non)
        .on('close', () => non(new Error('fermée sans réponse')))
        .end(envoi);
    });
    let texte = '',
      json: unknown = null;
    for await (const m of r as AsyncIterable<Uint8Array>) {
      texte += d.decode(m, { stream: true });
      if (texte.length > TAILLE_MAX) throw new Error('réponse trop longue');
    }
    try {
      json = JSON.parse(texte);
    } catch {
      /* pas une Livebox */
    }
    return {
      statut: r.statusCode ?? 0,
      json,
      empreinte,
      cookie: (r.headers['set-cookie'] ?? []).map((c) => c.split(';')[0]).join('; '),
    };
  } finally {
    s.destroy();
  }
}

/** La connexion chiffrée d'abord, essayée avec une question sans mot de passe. Une fois son certificat retenu, jamais de retour en arrière : un intrus pourrait bloquer le chiffrement exprès. */
async function choisirVoie(adresses: string[], lb: { empreinte?: string; clair?: boolean }): Promise<Voie> {
  const https = adresses.find((a) => a.startsWith('https:')),
    http = adresses.find((a) => a.startsWith('http:')),
    sonner = (url: string) => poster({ url }, {}, { service: 'sysbus.DeviceInfo', method: 'get', parameters: {} });
  if (lb.empreinte) return { url: https ?? '', empreinte: lb.empreinte };
  const r = https ? await sonner(https).catch(() => null) : null;
  if (https && r?.json && r.empreinte) return { url: https, empreinte: r.empreinte };
  if (!http) throw new ErreurBox(MUETTE);
  if (lb.clair) return { url: http };
  const { statut, json } = await sonner(http);
  throw statut >= 500 ? new ErreurBox(MUETTE) : new ErreurBox(json ? EN_CLAIR : AUTRE, true);
}

/** Tout ce que Vigie peut demander à la box. */
type Lecture =
  | 'HomeLan:getDevicesReadingInterval'
  | 'HomeLan:getDeviceResults'
  | 'Devices:get'
  | 'DeviceInfo:get'
  | 'Firewall:getFirewallLevel'
  | 'Firewall:getPortForwarding'
  | 'Firewall:getPinhole'
  | 'Firewall:getDMZ'
  | 'NeMo.Intf.lan:getMIBs'
  | 'NMC.Guest:get';
async function ouvrirSession(voie: Voie, motDePasse: string) {
  const applicationName = 'so_sdkut'; // le nom que la box attend d'un outil extérieur
  const s = await poster(
    voie,
    { authorization: 'X-Sah-Login' },
    {
      service: 'sah.Device.Information',
      method: 'createContext',
      parameters: { applicationName, username: 'admin', password: motDePasse },
    },
  );
  if (s.statut >= 500) throw new ErreurBox(MUETTE);
  const contexte = objet(objet(s.json).data).contextID;
  if (typeof contexte !== 'string' || !/^[\x21-\x7e]{1,500}$/.test(contexte))
    throw new ErreurBox(s.json ? REFUS : AUTRE, true);
  const envoyer = (service: string, method: string, parameters: Objet) =>
    poster(
      voie,
      { authorization: `X-Sah ${contexte}`, 'x-context': contexte, ...(s.cookie && { cookie: s.cookie }) },
      { service, method, parameters },
    );
  return {
    async lire(quoi: Lecture, parameters: Objet = {}) {
      const [service, method] = quoi.split(':'),
        j = objet((await envoyer(`sysbus.${service}`, method, parameters)).json),
        r = objet(j.result ?? j);
      if (!('status' in r) || [j.error, j.errors, r.error, r.errors].some((e) => (Array.isArray(e) ? e.length : e)))
        throw new ErreurBox(SANS_VOLUME);
      return r.status;
    },
    fermer: () => envoyer('sah.Device.Information', 'releaseContext', { applicationName }).catch(() => {}), // la box refuse parfois, sans conséquence
  };
}
type Session = Awaited<ReturnType<typeof ouvrirSession>>;

// ---- Lire ses réponses ----
// La réponse sur le Wi-Fi contient aussi la clé du Wi-Fi. Elle s'arrête dans lireWifi : jamais gardée, jamais montrée.

const enfants = (v: unknown) =>
  Object.values(objet(v))
    .filter((x) => x && typeof x === 'object')
    .map(objet);
const mot = (v: unknown, max = 40) => propre(typeof v === 'number' ? String(v) : v, max);
const PROTO = new Map([
  ['6', 'TCP'],
  ['17', 'UDP'],
]); // des Map : la box choisit la clé, « __proto__ » compris
const proto = (v: unknown) =>
  mot(v)
    .split(',')
    .map((p) => PROTO.get(p.trim()) ?? p.trim())
    .filter(Boolean)
    .join(' et ');

/** Redirections IPv4 et ouvertures IPv6 : un dictionnaire de règles. Une règle sans « Enable » compte comme ouverte : mieux vaut le dire à tort. */
const lireRegles = (v: unknown): Ouverture[] | undefined =>
  v && typeof v === 'object'
    ? enfants(v)
        .filter((r) => r.Enable !== false && r.DestinationIPAddress)
        .slice(0, 100)
        .map((r) => ({
          ip: mot(r.DestinationIPAddress, 45),
          dehors: mot(r.ExternalPort ?? r.DestinationPort) || 'tous',
          dedans: mot(r.InternalPort ?? r.DestinationPort),
          proto: proto(r.Protocol),
          objet: /upnp/i.test(mot(r.Origin)),
          nom: mot(r.Description),
        }))
    : undefined;
const lireDmz = (v: unknown): Ouverture[] | undefined =>
  v && typeof v === 'object'
    ? [objet(v), ...enfants(v)]
        .filter((r) => r.Enable !== false && r.DestinationIPAddress)
        .slice(0, 10)
        .map((r) => ({ ip: mot(r.DestinationIPAddress, 45), dehors: '', dedans: '', proto: '', objet: false, nom: '' }))
    : undefined;
/** Les réseaux Wi-Fi allumés. La clé sert une seule fois, ici : le mot de passe d'usine de la box est le début de cette clé. */
function lireWifi(v: unknown, motDePasse: string): Pick<Secu, 'wifi' | 'origine'> {
  const l = enfants(objet(v).wlanvap).filter((x) => x.VAPStatus !== 'Down');
  if (!l.length) return {};
  return {
    wifi: l.slice(0, 20).map((x) => {
      const wps = objet(x.WPS).Enable;
      return { mode: mot(objet(x.Security).ModeEnabled), wps: typeof wps === 'boolean' ? wps : null };
    }),
    origine:
      motDePasse.length >= 8 &&
      l.some((x) => {
        const k = objet(x.Security).KeyPassPhrase;
        return typeof k === 'string' && k.slice(0, 8) === motDePasse;
      }),
  };
}

const BANDES = new Map([
  ['2.4GHz', '2,4 GHz'],
  ['5GHz', '5 GHz'],
  ['6GHz', '6 GHz'],
]);
const etiquettes = (h: Objet) => mot(h.Tags, 400).split(' ');
/** Les étiquettes disent comment l'appareil est relié, l'interface par où il arrive à la box. Quand les deux diffèrent, il y a un répéteur entre eux. */
export function lirePrise(h: Objet): Prise | null {
  const e = etiquettes(h),
    i = mot(h.InterfaceName),
    parFil = /^(eth|lan)/i.test(i),
    parRadio = /^(vap|wl|wifi)/i.test(i);
  if (/guest/i.test(`${i} ${mot(h.Layer2Interface)}`) || e.includes('guest')) return { ou: 'invite', detail: '' };
  const wifi = e.includes('wifi') && !(e.includes('eth') && parFil),
    cable = !wifi && (e.includes('eth') || parFil);
  if (wifi) return { ou: 'wifi', detail: parFil ? 'répéteur' : (BANDES.get(mot(h.OperatingFrequencyBand)) ?? '') };
  return cable ? { ou: 'cable', detail: parRadio ? 'répéteur' : '' } : parRadio ? { ou: 'wifi', detail: '' } : null;
}
const liste = (v: unknown) =>
  Array.isArray(v)
    ? v
        .slice(0, 100)
        .filter((x) => x && typeof x === 'object')
        .map(objet)
    : undefined;
/** Les combinés, sans leur numéro. Une prise murale s'appelle « FXS1 » pour la box. */
const lireTelephones = (v: unknown): Simple[] | undefined =>
  liste(v)
    ?.filter((x) => etiquettes(x).includes('handset') && x.Active === true)
    .slice(0, 20)
    .map((x) => {
      const n = mot(x.Name),
        fil = /^FXS\s*(\d?)$/i.exec(n);
      return {
        nom: fil ? `Prise téléphone ${fil[1]}`.trim() : n || 'Téléphone',
        detail: etiquettes(x).includes('dect') ? 'Sans fil' : 'Sur la box',
      };
    });
/** Ce qui est branché, pas les prises elles-mêmes, que la box range aussi sous « usb ». */
const lireUsb = (v: unknown): Simple[] | undefined =>
  liste(v)
    ?.filter((x) => !etiquettes(x).includes('self') && x.Active === true)
    .slice(0, 20)
    .map((x) => ({ nom: mot(x.Name) || 'Appareil USB', detail: 'Branché à la box' }));

const lireHotes = (v: unknown): Hote[] =>
  (Array.isArray(v) ? v.slice(0, 1024) : []).map(objet).flatMap((h) => {
    const mac = [h.Key, h.PhysAddress].find(
      (x) => typeof x === 'string' && /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(x),
    ) as string | undefined;
    return mac
      ? [
          {
            mac,
            ips: [h.IPAddress, ...(Array.isArray(h.IPv4Address) ? h.IPv4Address.map((x) => objet(x).Address) : [])],
            actif: h.Active === true,
            nom: typeof h.Name === 'string' ? h.Name.slice(0, 200) : '',
            prise: lirePrise(h),
          },
        ]
      : [];
  });
/** Rx et Tx sont des quantités en bits pendant l'intervalle, vues de l'appareil : Tx, c'est ce qu'il envoie. */
export function lireReleves(reponse: unknown, mac: string, intervalle: number, t: number): Releve[] {
  const cle = Object.keys(objet(reponse)).find((k) => k.toLowerCase() === mac.toLowerCase()),
    l = cle && objet(objet(reponse)[cle]).Traffic;
  const bits = (v: unknown): v is number => typeof v === 'number' && v >= 0 && v <= intervalle * DEBIT_MAX;
  return (Array.isArray(l) ? l : [])
    .map(objet)
    .flatMap(({ Timestamp: s, Rx_Counter: r, Tx_Counter: e }) =>
      Number.isInteger(s) && (s as number) > 0 && (s as number) <= t / 1000 + 300 && bits(r) && bits(e)
        ? [{ t: s as number, envoye: e / 8, recu: r / 8 }]
        : [],
    );
}

const DIX_ANS = 10 * 365 * 86_400;
/** Des secondes depuis l'allumage. Tout ce qui n'y ressemble pas est ignoré. */
export function lireAllumage(v: unknown): number | null {
  const s = objet(v).UpTime;
  return typeof s === 'number' && s >= 0 && s <= DIX_ANS ? s : null;
}

/** Les protections de la box. Une question refusée laisse un vide, et n'arrête pas les autres. */
async function lireSecu(box: Session, motDePasse: string, t: number): Promise<Secu> {
  const essayer = (q: Lecture, p?: Objet) => box.lire(q, p).catch(() => undefined),
    info = objet(await essayer('DeviceInfo:get')),
    pf = await essayer('Firewall:getFirewallLevel');
  return JSON.parse(
    JSON.stringify({
      t,
      logiciel: propre(info.SoftwareVersion, 60) || undefined,
      modele: propre(info.ProductClass, 40) || undefined,
      parefeu: propre(pf, 20) || undefined,
      ports: lireRegles(await essayer('Firewall:getPortForwarding')),
      ipv6: lireRegles(await essayer('Firewall:getPinhole')),
      dmz: lireDmz(await essayer('Firewall:getDMZ')),
      ...lireWifi(await essayer('NeMo.Intf.lan:getMIBs', { mibs: 'wlanvap' }), motDePasse),
    }),
  );
}

export const livebox: Pilote = {
  adresses: (hote) => ['https', 'http'].map((p) => `${p}://${hote}/ws`),
  async ouvrir(adresses, motDePasse, reglage, retenir) {
    const voie = await choisirVoie(adresses, reglage);
    if (voie.empreinte && !reglage.empreinte) retenir(voie.empreinte);
    const box = await ouvrirSession(voie, motDePasse),
      essayer = (q: Lecture, p?: Objet) => box.lire(q, p).catch(() => undefined);
    return {
      hotes: async () => lireHotes(await box.lire('Devices:get', { expression: 'physical and !self and !voice' })),
      allumage: async () => lireAllumage(await essayer('DeviceInfo:get')),
      secu: (t) => lireSecu(box, motDePasse, t),
      async branche() {
        const ouvert = objet(await essayer('NMC.Guest:get')).Enable;
        return {
          inviteOuvert: typeof ouvert === 'boolean' ? ouvert : null,
          tel: lireTelephones(await essayer('Devices:get', { expression: 'voice' })),
          usb: lireUsb(await essayer('Devices:get', { expression: 'usb' })),
        };
      },
      async volume(t) {
        const intervalle = Number(await box.lire('HomeLan:getDevicesReadingInterval'));
        if (!(intervalle > 0 && intervalle <= 3600)) throw new ErreurBox(SANS_VOLUME);
        return async (mac, debut, fin) =>
          lireReleves(
            await box.lire('HomeLan:getDeviceResults', {
              DeviceName: mac,
              BeginTrafficTimestamp: debut,
              EndTrafficTimestamp: fin,
            }),
            mac,
            intervalle,
            t,
          );
      },
      fermer: () => box.fermer(),
    };
  },
};
