// Les protections que la box montre une fois reliée : ce qui est ouvert vers Internet, le pare-feu, le Wi-Fi, son logiciel. Aucun accès au réseau ici.
import type { DatabaseSync } from 'node:sqlite';
import { appareils, noter, transaction } from './base.ts';
import { regleConnue } from './notions.ts';
import { estPersonnel } from './regles.ts';
import { boxDe, type Livebox, lireLivebox, modifierLivebox } from './volume.ts';

/** `dehors` vide : tout Internet est envoyé vers cet appareil (DMZ). `objet` : ouvert à la demande d'un appareil (UPnP), sans que personne ne le règle. */
export type Ouverture = { ip: string; dehors: string; dedans: string; proto: string; objet: boolean; nom: string };
export type Wifi = { mode: string; wps: boolean | null };
/** Une partie absente : la box n'a pas répondu à cette question. `origine` : le mot de passe de réglage est encore celui d'usine. */
export type Secu = {
  t: number;
  logiciel?: string;
  modele?: string;
  parefeu?: string;
  ports?: Ouverture[];
  ipv6?: Ouverture[];
  dmz?: Ouverture[];
  wifi?: Wifi[];
  origine?: boolean;
};

const cleDe = (o: Ouverture) =>
  o.dehors ? `${o.ip} ${o.dedans} ${o.proto}${o.objet ? '' : ` ${o.dehors}`}` : `${o.ip} dmz`; // un objet peut changer de port dehors à chaque fois
const toutes = (s: Secu) => [...(s.dmz ?? []), ...(s.ports ?? []), ...(s.ipv6 ?? [])];
const phrase = (o: Ouverture) =>
  o.dehors
    ? `port ${o.dehors}${o.proto ? `, ${o.proto}` : ''}${o.dedans && o.dedans !== o.dehors ? `, vers son port ${o.dedans}` : ''}`
    : 'tous les ports (DMZ)';
const cause = (o: Ouverture) => (o.objet ? 'ouvert à la demande d’un appareil (UPnP)' : 'réglé dans la box');

/** La première lecture sert de repère. Ensuite, une ouverture jamais vue prévient, et un pare-feu ou un logiciel qui change se note. */
export function noterSecu(db: DatabaseSync, lieu: string, lb: Livebox, s: Secu) {
  transaction(db, () => {
    const ici = lireLivebox(db, lieu),
      box = boxDe(db, lieu);
    if (ici?.motDePasse !== lb.motDePasse || ici.sansSecu || box?.ip !== lb.ip) return; // réglage changé pendant la lecture
    // Le nom d'une règle peut être celui d'une personne : il n'est gardé que pour un objet connu.
    const objets = new Set(
      appareils(db, lieu)
        .filter((a) => a.ip && !estPersonnel(a))
        .map((a) => a.ip),
    );
    for (const o of toutes(s)) if (!objets.has(o.ip)) o.nom = '';
    const lues = toutes(s),
      avant = ici.secu;
    const neuves = ici.connus ? lues.filter((x) => !ici.connus!.includes(cleDe(x))) : [];
    // Une box normale n'en ouvre pas dix d'un coup : une seule alerte, sinon une fausse box remplirait le journal.
    if (neuves.length > 5)
      noter(db, {
        lieu,
        appareil: box.id,
        type: 'Sécurité',
        vif: true,
        fait: 'ouverture',
        t: s.t,
        titre: `La box laisse entrer Internet : ${neuves.length} ouvertures nouvelles`,
        brut: 'la liste est dans Réglages, « La box »\nautant d’un coup n’est pas normal',
      });
    else
      for (const o of neuves) {
        const a = appareils(db, lieu).find((x) => x.ip === o.ip),
          vers = !a ? 'une adresse inconnue' : estPersonnel(a) ? 'un appareil personnel' : `{${a.id}}`;
        noter(db, {
          lieu,
          appareil: a && !estPersonnel(a) ? a.id : null,
          type: 'Sécurité',
          vif: true,
          fait: 'ouverture',
          t: s.t,
          titre: `La box laisse entrer Internet vers ${vers}`,
          brut: [
            phrase(o),
            cause(o),
            o.nom && `nom de la règle : ${o.nom}`,
            regleConnue(o.nom),
            'si personne ne l’a voulu, ferme-le dans les réglages de la box',
          ]
            .filter(Boolean)
            .join('\n'),
        });
      }
    if (avant?.parefeu && s.parefeu && avant.parefeu !== s.parefeu)
      noter(db, {
        lieu,
        appareil: box.id,
        type: 'Sécurité',
        vif: true,
        fait: 'parefeu',
        t: s.t,
        titre: `Le pare-feu de {${box.id}} a changé`,
        brut: `avant : ${niveau(avant.parefeu)}\nmaintenant : ${niveau(s.parefeu)}`,
      });
    if (avant?.logiciel && s.logiciel && avant.logiciel !== s.logiciel)
      noter(db, {
        lieu,
        appareil: box.id,
        type: 'Mise à jour',
        vif: false,
        t: s.t,
        titre: `{${box.id}} a un nouveau logiciel`,
        brut: `avant : ${avant.logiciel}\nmaintenant : ${s.logiciel}`,
      });
    // Sans réponse sur les ports, rien n'est « connu » : la prochaine lecture servira de repère.
    modifierLivebox(db, lieu, lb.motDePasse, {
      ...((s.ports || ici.connus) && {
        connus: [...new Set([...lues.map(cleDe), ...(ici.connus ?? [])])].slice(0, 500),
      }),
    });
    db.prepare("UPDATE lieu SET livebox = json_set(livebox, '$.secu', json(?)) WHERE id = ?").run(
      JSON.stringify(s),
      lieu,
    ); // remplacé en entier : une réponse absente ne laisse pas l'ancienne
  });
}

const NIVEAUX = new Map([
  ['low', 'Faible'],
  ['medium', 'Moyen'],
  ['high', 'Élevé'],
  ['custom', 'Personnalisé'],
]);
export const niveau = (v: string) => NIVEAUX.get(v.toLowerCase()) ?? v;
/** Le chiffrement d'un réseau. null : un nom que Vigie ne connaît pas, elle ne conclut pas. */
export const wifiSolide = (mode: string): boolean | null =>
  /^WPA[23]/i.test(mode) ? true : /^(none|open|wep|wpa)/i.test(mode) ? false : null;

const FRAICHE = 7 * 864e5;
/** Ce que l'interface et l'audit peuvent dire. Un appareil personnel n'est jamais nommé. null : box pas reliée, lecture coupée ou trop vieille. */
export function protections(db: DatabaseSync, lieu: string, t = Date.now()) {
  const l = lireLivebox(db, lieu),
    s = l?.secu;
  if (!l?.motDePasse || l.sansSecu || !s || t - s.t > FRAICHE) return null;
  const apps = appareils(db, lieu);
  return {
    t: s.t,
    logiciel: s.logiciel ?? '',
    modele: s.modele ?? '',
    parefeu: s.parefeu ?? '',
    niveau: niveau(s.parefeu ?? ''),
    wifi: s.wifi ?? null,
    origine: !!s.origine,
    portsLus: !!s.ports,
    manque: [!s.ports && 'les redirections de ports', !s.ipv6 && 'les ouvertures IPv6', !s.dmz && 'la DMZ'].filter(
      (x) => typeof x === 'string',
    ),
    ouvertures: toutes(s).map((o) => {
      const a = apps.find((x) => x.ip === o.ip),
        perso = !!a && estPersonnel(a);
      return {
        appareil: a && !perso ? a.id : null,
        qui: perso ? 'Un appareil personnel' : a ? '' : 'Une adresse inconnue de Vigie',
        quoi: phrase(o),
        cause: [cause(o), o.nom && `règle «\u00a0${o.nom}\u00a0»`, regleConnue(o.nom)].filter(Boolean).join(', '),
        objet: o.objet,
      };
    }),
  };
}
export type Protections = NonNullable<ReturnType<typeof protections>>;

// ---- Les branchements : par où chaque appareil rejoint la box ----
export type Prise = { ou: 'wifi' | 'invite' | 'cable'; detail: string };
/** Ce qui n'a pas de fiche dans Vigie : un invité (autre plage d'adresses), un téléphone fixe, une clé USB. */
export type Simple = { nom: string; detail: string };
/** `inviteOuvert` null, `tel` ou `usb` absent : la box n'a pas répondu à cette question. */
export type Branche = {
  t: number;
  de: Record<string, Prise>;
  invites: Simple[];
  inviteOuvert: boolean | null;
  tel?: Simple[];
  usb?: Simple[];
};

/** Remplacé en entier à chaque lecture : aucun historique, un invité parti disparaît. */
export function noterBranche(db: DatabaseSync, lieu: string, lb: Livebox, b: Branche) {
  db.prepare(
    "UPDATE lieu SET livebox = json_set(livebox, '$.branche', json(?)) WHERE id = ? AND livebox ->> 'motDePasse' = ? AND livebox ->> 'sansBranche' IS NULL",
  ).run(JSON.stringify(b), lieu, lb.motDePasse);
}
export function branchements(db: DatabaseSync, lieu: string, t = Date.now()): Branche | null {
  const l = lireLivebox(db, lieu);
  return l?.motDePasse && !l.sansBranche && l.branche && t - l.branche.t < 864e5 ? l.branche : null;
}
