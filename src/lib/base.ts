// Base SQLite partagée par l'interface et le collecteur (deux processus : WAL et délai d'attente).

import { randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DEPART, type Fait, faitDuType } from './alertes.ts';
import { enfermer, estEnferme } from './coffre.ts';
import { ecrireRegle, juger, TABLE_REGLE } from './moteur.ts';
import type { Appareil, Champ, Evenement, Lieu, TypeEvenement, TypeId, Vue } from './regles.ts';
import {
  dansPlage,
  derriere,
  deviner,
  estNomParDefaut,
  estPersonnel,
  lienPossible,
  lirePlage,
  nomLisible,
  nomParDefaut,
  TYPES,
  versIp,
} from './regles.ts';
import { clore, migrerSuivi } from './suivi.ts';
import { oublierTrames, TABLE_TRAME } from './trames.ts';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS reglage (cle TEXT PRIMARY KEY, valeur TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS lieu (
  id TEXT PRIMARY KEY, nom TEXT NOT NULL, plage TEXT NOT NULL, joignable INTEGER NOT NULL DEFAULT 1,
  echecs INTEGER NOT NULL DEFAULT 0, vu_a INTEGER, inventorie INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE IF NOT EXISTS appareil (
  id TEXT PRIMARY KEY, lieu TEXT NOT NULL REFERENCES lieu(id) ON DELETE CASCADE, nom TEXT NOT NULL, type TEXT NOT NULL,
  parent TEXT REFERENCES appareil(id) ON DELETE SET NULL, piece TEXT NOT NULL DEFAULT '', ip TEXT NOT NULL DEFAULT '',
  nom_reseau TEXT NOT NULL DEFAULT '', ports TEXT NOT NULL DEFAULT '[]', important INTEGER NOT NULL DEFAULT 0,
  dort INTEGER NOT NULL DEFAULT 0, isole INTEGER NOT NULL DEFAULT 0, personnel INTEGER NOT NULL DEFAULT 0,
  nouveau INTEGER NOT NULL DEFAULT 0, manuel INTEGER NOT NULL DEFAULT 0, etat TEXT NOT NULL DEFAULT 'silencieux',
  echecs INTEGER NOT NULL DEFAULT 0, latence INTEGER, vu INTEGER NOT NULL, champs TEXT NOT NULL DEFAULT '[]',
  positions TEXT NOT NULL DEFAULT '{}'
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS appareil_ip ON appareil(lieu, ip) WHERE ip <> '';
CREATE TABLE IF NOT EXISTS candidat (lieu TEXT NOT NULL REFERENCES lieu(id) ON DELETE CASCADE, ip TEXT NOT NULL, PRIMARY KEY (lieu, ip)) STRICT;
CREATE TABLE IF NOT EXISTS evenement (
  id INTEGER PRIMARY KEY, lieu TEXT NOT NULL REFERENCES lieu(id) ON DELETE CASCADE, appareil TEXT, t INTEGER NOT NULL,
  type TEXT NOT NULL, vif INTEGER NOT NULL, titre TEXT NOT NULL, brut TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS evenement_t ON evenement(t);
CREATE TABLE IF NOT EXISTS latence (
  appareil TEXT NOT NULL REFERENCES appareil(id) ON DELETE CASCADE, h INTEGER NOT NULL, n INTEGER NOT NULL, somme INTEGER NOT NULL, PRIMARY KEY (appareil, h)
) STRICT, WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS volume (
  appareil TEXT NOT NULL REFERENCES appareil(id) ON DELETE CASCADE, jour TEXT NOT NULL, envoye INTEGER NOT NULL, recu INTEGER NOT NULL,
  dernier INTEGER NOT NULL, signale INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (appareil, jour)
) STRICT, WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS tache (
  id INTEGER PRIMARY KEY, lieu TEXT NOT NULL REFERENCES lieu(id) ON DELETE CASCADE, appareil TEXT REFERENCES appareil(id) ON DELETE CASCADE,
  genre TEXT NOT NULL, etat TEXT NOT NULL DEFAULT 'attente', t INTEGER NOT NULL, fini INTEGER, resultat TEXT NOT NULL DEFAULT 'null', erreur TEXT NOT NULL DEFAULT ''
) STRICT;
CREATE INDEX IF NOT EXISTS evenement_type ON evenement(lieu, type, t);
CREATE TABLE IF NOT EXISTS invitation (code TEXT PRIMARY KEY, lieu TEXT NOT NULL REFERENCES lieu(id) ON DELETE CASCADE, expire INTEGER NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS agent (
  id TEXT PRIMARY KEY, lieu TEXT NOT NULL REFERENCES lieu(id) ON DELETE CASCADE, nom TEXT NOT NULL, cle TEXT NOT NULL UNIQUE, systeme TEXT NOT NULL DEFAULT '',
  version TEXT NOT NULL DEFAULT '', cree INTEGER NOT NULL, vu INTEGER, muet INTEGER NOT NULL DEFAULT 0, honeypot INTEGER NOT NULL DEFAULT 0, donnees TEXT NOT NULL DEFAULT '{}'
) STRICT;
`;

export function ouvrir(fichier: string): DatabaseSync {
  const db = new DatabaseSync(fichier);
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA + TABLE_TRAME);
  // Bases créées par la 0.1.0. L'interface et le collecteur peuvent ouvrir en même temps : un seul des deux migre.
  transaction(db, () => {
    const v = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
    if (v < 2)
      db.exec(
        "ALTER TABLE evenement ADD COLUMN mail INTEGER NOT NULL DEFAULT 0; ALTER TABLE lieu ADD COLUMN qualite TEXT NOT NULL DEFAULT '{}'; PRAGMA user_version = 2;",
      );
    if (v < 3) {
      // jusqu'à la 0.3.0 : « Appareil 11 » pour un climatiseur, « air-de-lea » pour un Mac non reconnu
      for (const a of appareils(db)) {
        const d = a.type === 'inconnu' && a.nouveau ? deviner(a.nomReseau, a.ports) : null; // jamais un type choisi à la main
        const type = d?.type ?? a.type;
        if (d && type !== 'inconnu')
          db.prepare('UPDATE appareil SET type = ?, personnel = ?, nouveau = 0, vu = ? WHERE id = ?').run(
            type,
            Number(d.personnel),
            d.personnel ? jour(a.vu) : a.vu,
            a.id,
          );
        if (a.nomReseau ? a.nom === a.nomReseau : type !== 'inconnu' && /^Appareil \d+$/.test(a.nom))
          db.prepare('UPDATE appareil SET nom = ? WHERE id = ?').run(
            nomLisible(
              a.nomReseau,
              type,
              a.ip,
              appareils(db, a.lieu)
                .filter((x) => x.id !== a.id)
                .map((x) => x.nom),
            ),
            a.id,
          );
      }
      db.exec('PRAGMA user_version = 3');
    }
    // Le réglage de la box vit dans le lieu : son mot de passe disparaît avec lui.
    if (v < 4)
      db.exec(
        "ALTER TABLE lieu ADD COLUMN livebox TEXT NOT NULL DEFAULT '{}'; ALTER TABLE appareil ADD COLUMN mac TEXT NOT NULL DEFAULT ''; PRAGMA user_version = 4;",
      );
    if (v < 5)
      db.exec(`ALTER TABLE lieu ADD COLUMN acces TEXT NOT NULL DEFAULT 'relais'; ALTER TABLE lieu ADD COLUMN site INTEGER;
      ALTER TABLE appareil ADD COLUMN analysable INTEGER NOT NULL DEFAULT 0; ALTER TABLE appareil ADD COLUMN autorise INTEGER NOT NULL DEFAULT 0; PRAGMA user_version = 5;`);
    if (v < 6)
      db.exec(
        'ALTER TABLE appareil ADD COLUMN muet INTEGER NOT NULL DEFAULT 0; ALTER TABLE tache ADD COLUMN fond INTEGER NOT NULL DEFAULT 0; PRAGMA user_version = 6;',
      );
    if (v < 7) db.exec("ALTER TABLE lieu ADD COLUMN audit TEXT NOT NULL DEFAULT '{}'; PRAGMA user_version = 7;"); // les réponses données dans l'audit
    if (v < 8) migrerRegles(db);
    if (v < 9) migrerSuivi(db);
    if (v < 5) for (const a of appareils(db)) if (estPersonnel(a)) oublierPresence(db, a); // avant la 0.5.0, une panne citait aussi les téléphones touchés
  });
  // Les mots de passe notés avant que le serveur donne une clé. Sans clé, `enfermer` ne change rien.
  transaction(db, () => {
    for (const [lire, ecrire] of [
      ['SELECT id AS cle, livebox AS v FROM lieu', 'UPDATE lieu SET livebox = ? WHERE id = ?'],
      ["SELECT cle, valeur AS v FROM reglage WHERE cle = 'courriel'", 'UPDATE reglage SET valeur = ? WHERE cle = ?'],
    ])
      for (const { cle, v } of db.prepare(lire).all() as { cle: string; v: string }[]) {
        const d = JSON.parse(v);
        if (d.motDePasse && !estEnferme(d.motDePasse))
          db.prepare(ecrire).run(JSON.stringify({ ...d, motDePasse: enfermer(d.motDePasse) }), cle);
      }
  });
  for (const cle of ['secret', 'secret_appareils'])
    db.prepare('INSERT OR IGNORE INTO reglage VALUES (?, ?)').run(cle, randomBytes(32).toString('hex'));
  return db;
}
/** 0.11.0 : des niveaux et des règles. Ce qui était coupé dans les alertes le reste. */
function migrerRegles(db: DatabaseSync) {
  db.exec(`${TABLE_REGLE} ALTER TABLE evenement ADD COLUMN niveau INTEGER NOT NULL DEFAULT 0; ALTER TABLE evenement ADD COLUMN fait TEXT NOT NULL DEFAULT '';
    ALTER TABLE evenement ADD COLUMN regle TEXT NOT NULL DEFAULT ''; ALTER TABLE evenement ADD COLUMN n INTEGER NOT NULL DEFAULT 1; ALTER TABLE appareil ADD COLUMN annonces TEXT NOT NULL DEFAULT '{}';
    UPDATE evenement SET niveau = CASE WHEN type IN ('Honeypot', 'Sécurité') THEN 3 WHEN type IN ('Volume', 'Surveillance') THEN 2 ELSE 1 END WHERE vif = 1;`);
  const poser = db.prepare('UPDATE evenement SET fait = ?, n = ? WHERE id = ?');
  const SECU: [RegExp, Fait][] = [
    [/cherche les autres/, 'balayage'],
    [/distribue des adresses/, 'dhcp'],
    [/à sa place/, 'usurpation'],
    [/laisse entrer/, 'ouverture'],
    [/pare-feu/i, 'parefeu'],
    [/services? /, 'service'],
  ];
  for (const e of db.prepare('SELECT id, type, titre, brut FROM evenement WHERE vif = 1').all() as {
    id: number;
    type: TypeEvenement;
    titre: string;
    brut: string;
  }[]) {
    const fait = e.type === 'Sécurité' ? SECU.find(([m]) => m.test(e.titre))?.[1] : faitDuType(e.type);
    if (fait) poser.run(fait, Number(/^(?:tentatives|balayage) : (\d+)/m.exec(e.brut)?.[1] ?? 1), e.id);
  }
  // Un interrupteur par famille, jusqu'à la 0.10.0.
  const avant: Record<string, boolean> = {
    ...(JSON.parse(lireReglage(db, 'alertes') ?? '{}') as Record<string, boolean>),
    injoignable: lireReglage(db, 'mail_injoignable') === '1',
  };
  const FAMILLE: Partial<Record<Fait, string>> = {
    panne: 'panne',
    nouveau: 'nouveau',
    lente: 'connexion',
    volume: 'volume',
    honeypot: 'honeypot',
    muet: 'agent',
    maj: 'maj',
    injoignable: 'injoignable',
    balayage: 'securite',
    ports: 'securite',
    dhcp: 'securite',
    usurpation: 'securite',
    ouverture: 'securite',
    parefeu: 'securite',
    tout: 'securite',
  };
  for (const r of DEPART)
    ecrireRegle(db, {
      ...r,
      mail: r.fait === 'injoignable' ? avant.injoignable : r.mail && avant[FAMILLE[r.fait] ?? ''] !== false,
    });
  db.exec("DELETE FROM reglage WHERE cle IN ('alertes', 'mail_injoignable'); PRAGMA user_version = 8;");
}
const partage = globalThis as { vigieDb?: DatabaseSync };
export function base(): DatabaseSync {
  if (!partage.vigieDb) {
    const dossier = process.env.DATA_DIR ?? './data';
    const cle = process.env.VIGIE_CLE ?? '';
    if (cle && cle.length < 32)
      throw new Error('VIGIE_CLE est trop courte : 32 signes au moins. Par exemple : openssl rand -hex 32');
    // La base ne se lit que par Vigie, pas par les autres comptes de la machine.
    process.umask(0o077);
    mkdirSync(dossier, { recursive: true });
    for (const f of ['vigie.db', 'vigie.db-wal', 'vigie.db-shm']) {
      const chemin = join(/*turbopackIgnore: true*/ dossier, f);
      if (existsSync(/*turbopackIgnore: true*/ chemin)) chmodSync(/*turbopackIgnore: true*/ chemin, 0o600);
    }
    partage.vigieDb = ouvrir(join(dossier, 'vigie.db'));
  }
  return partage.vigieDb;
}

type Ligne = Record<string, string | number | null>;
/** Erreur à montrer telle quelle à l'utilisateur. */
export class Refus extends Error {}

export function transaction<T>(db: DatabaseSync, f: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = f();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export const lireReglage = (db: DatabaseSync, cle: string) =>
  (db.prepare('SELECT valeur FROM reglage WHERE cle = ?').get(cle) as Ligne | undefined)?.valeur as string | undefined;
export const ecrireReglage = (db: DatabaseSync, cle: string, valeur: string) =>
  db
    .prepare('INSERT INTO reglage VALUES (?, ?) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur')
    .run(cle, valeur);

export type AppareilBase = Appareil & { echecs: number; ports: number[]; mac: string; annonces: Annonces }; // mac et annonces : jamais gardées pour un appareil personnel
/** Ce que l'appareil dit de lui-même à tout le réseau. `depuis` : le jour où Vigie a commencé à l'écouter. Rien ne dit quand il a parlé. */
export type Annonces = { depuis?: number; nom?: string; systeme?: string; par?: string[]; services?: string[] };
const versAppareil = (l: Ligne): AppareilBase => ({
  id: l.id as string,
  lieu: l.lieu as string,
  nom: l.nom as string,
  type: l.type as TypeId,
  parent: l.parent as string | null,
  piece: l.piece as string,
  ip: l.ip as string,
  nomReseau: l.nom_reseau as string,
  important: !!l.important,
  dort: !!l.dort,
  isole: !!l.isole,
  personnel: !!l.personnel,
  analysable: !!l.analysable,
  autorise: !!l.autorise,
  nouveau: !!l.nouveau,
  manuel: !!l.manuel,
  muet: !!l.muet,
  etat: l.etat as Appareil['etat'],
  latence: l.latence as number | null,
  vu: l.vu as number,
  champs: JSON.parse(l.champs as string),
  positions: JSON.parse(l.positions as string),
  echecs: l.echecs as number,
  ports: JSON.parse(l.ports as string),
  mac: (l.mac as string | undefined) ?? '',
  annonces: JSON.parse((l.annonces as string | undefined) ?? '{}'),
});
export type LieuBase = Lieu & { echecs: number; inventorie: boolean };
const versLieu = (l: Ligne): LieuBase => ({
  id: l.id as string,
  nom: l.nom as string,
  plage: l.plage as string,
  acces: l.acces as Lieu['acces'],
  site: l.site as number | null,
  joignable: !!l.joignable,
  vuA: l.vu_a as number | null,
  echecs: l.echecs as number,
  inventorie: !!l.inventorie,
});

const HEURE = 36e5;
export function noterLatence(db: DatabaseSync, appareil: string, ms: number, t = Date.now()) {
  db.prepare(
    'INSERT INTO latence VALUES (?, ?, 1, ?) ON CONFLICT DO UPDATE SET n = n + 1, somme = somme + excluded.somme',
  ).run(appareil, Math.floor(t / HEURE), ms);
}
/** Moyenne par heure des 24 dernières heures, de la plus ancienne à l'heure en cours. null : aucune réponse cette heure-là. */
export function latences24h(db: DatabaseSync, t = Date.now()): Record<string, (number | null)[]> {
  const debut = Math.floor(t / HEURE) - 23,
    r: Record<string, (number | null)[]> = {};
  for (const l of db
    .prepare('SELECT appareil, h, round(somme * 1.0 / n) AS ms FROM latence WHERE h BETWEEN ? AND ?')
    .all(debut, debut + 23) as { appareil: string; h: number; ms: number }[])
    (r[l.appareil] ??= Array(24).fill(null))[l.h - debut] = l.ms;
  return r;
}
/** Latence habituelle : la médiane des 7 derniers jours. null tant qu'il n'y a pas une journée entière de mesures. */
export function latenceHabituelle(db: DatabaseSync, appareil: string, t = Date.now()): number | null {
  const l = (
    db
      .prepare('SELECT somme * 1.0 / n AS ms FROM latence WHERE appareil = ? AND h >= ? ORDER BY ms')
      .all(appareil, Math.floor(t / HEURE) - 168) as { ms: number }[]
  ).map((x) => x.ms);
  return l.length < 24 ? null : Math.round(l[l.length >> 1]);
}

export const lieux = (db: DatabaseSync) =>
  (db.prepare('SELECT * FROM lieu ORDER BY rowid').all() as Ligne[]).map(versLieu);
export const appareils = (db: DatabaseSync, lieu?: string) =>
  (
    (lieu
      ? db.prepare('SELECT * FROM appareil WHERE lieu = ? ORDER BY rowid').all(lieu)
      : db.prepare('SELECT * FROM appareil ORDER BY rowid').all()) as Ligne[]
  ).map(versAppareil);
// ponytail: les 1000 derniers suffisent pour quelques maisons ; recherche plein texte côté SQLite le jour où ça ne suffit plus.
export const evenements = (db: DatabaseSync, max = 1000): Evenement[] =>
  (db.prepare('SELECT * FROM evenement ORDER BY t DESC, id DESC LIMIT ?').all(max) as Ligne[]).map(
    (l) => ({ ...l, vif: !!l.vif }) as unknown as Evenement,
  );

export function trouver(db: DatabaseSync, id: string): AppareilBase {
  const l = db.prepare('SELECT * FROM appareil WHERE id = ?').get(id) as Ligne | undefined;
  if (!l) throw new Refus('Cet appareil n’existe plus.');
  return versAppareil(l);
}
const renommerSelonType = (db: DatabaseSync, a: AppareilBase, type: TypeId) =>
  db.prepare('UPDATE appareil SET nom = ? WHERE id = ?').run(
    nomParDefaut(
      type,
      a.ip,
      appareils(db, a.lieu)
        .filter((x) => x.id !== a.id)
        .map((x) => x.nom),
    ),
    a.id,
  );
export const jour = (t: number) => Math.floor(t / 864e5) * 864e5 + 432e5; // midi UTC : la date, jamais l'heure

/** `vif` : à voir. Les règles donnent alors son niveau et décident de l'e-mail. `fait` : ce que c'est, quand le type ne suffit pas. `n` : la quantité qui se compare aux seuils. */
export function noter(
  db: DatabaseSync,
  e: {
    lieu: string;
    appareil: string | null;
    type: TypeEvenement;
    vif: boolean;
    titre: string;
    brut: string;
    t?: number;
    sansMail?: boolean;
    fait?: Fait;
    finit?: Fait; // ce retour à la normale range les alertes de ce genre
    n?: number;
  },
): { niveau: number; mail: boolean } {
  const t = e.t ?? Date.now(),
    n = e.n ?? 1,
    fait = e.vif ? (e.fait ?? faitDuType(e.type)) : undefined;
  const j = fait
    ? juger(db, { lieu: e.lieu, appareil: e.appareil, fait, titre: e.titre, brut: e.brut, n, t })
    : { niveau: Number(e.vif), regle: '', mail: false };
  if (e.type === 'Retour') Object.assign(j, suiteDe(db, e, t));
  if (e.finit) clore(db, { lieu: e.lieu, appareil: e.appareil, fait: e.finit }, 'retablie', e.brut.split('\n')[0], t);
  const mail = j.mail && !e.sansMail && !!lireReglage(db, 'courriel'); // rien ne part tant que l'envoi n'est pas réglé, ni après coup
  db.prepare(
    'INSERT INTO evenement (lieu, appareil, t, type, vif, titre, brut, mail, niveau, fait, regle, n) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    e.lieu,
    e.appareil,
    t,
    e.type,
    Number(j.niveau > 0),
    e.titre,
    e.brut,
    Number(mail),
    j.niveau,
    fait ?? '',
    j.regle,
    n,
  );
  return { niveau: j.niveau, mail };
}
export const DELAI_INJOIGNABLE = 12 * 60_000; // en plus des 3 minutes d'absence : 15 minutes en tout
/** Un retour part si la panne est partie : il suit la même règle. */
function suiteDe(
  db: DatabaseSync,
  e: { lieu: string; appareil: string | null },
  t: number,
): { regle: string; mail: boolean } {
  // Revenu avant 15 minutes : ni l'alerte ni le retour ne partent.
  if (
    !e.appareil &&
    db
      .prepare("UPDATE evenement SET mail = 0 WHERE mail = 1 AND lieu = ? AND type = 'Lieu injoignable' AND t > ?")
      .run(e.lieu, t - DELAI_INJOIGNABLE).changes
  )
    return { regle: '', mail: false };
  const p = db
    .prepare(
      'SELECT e.regle, coalesce(r.mail, 0) AS mail FROM evenement e LEFT JOIN regle r ON r.id = e.regle WHERE e.lieu = ? AND e.appareil IS ? AND e.fait = ? ORDER BY e.t DESC, e.id DESC LIMIT 1',
    )
    .get(e.lieu, e.appareil, e.appareil ? 'panne' : 'injoignable') as { regle: string; mail: number } | undefined;
  return { regle: p?.regle ?? '', mail: !!p?.mail };
}

export function creerLieu(
  db: DatabaseSync,
  nom: unknown,
  plage: unknown,
  acces: unknown = 'relais',
  site: unknown = null,
): string {
  const n = texte(nom, 60),
    p = typeof plage === 'string' ? lirePlage(plage) : null;
  if (!n) throw new Refus('Donne un nom à ce lieu.');
  if (!p) throw new Refus('Écris une plage privée de 256 adresses au plus, par exemple 192.168.1.0/24.');
  if (acces !== 'relais' && acces !== 'agent') throw new Refus('Choisis comment Vigie voit cette maison.');
  const s = acces === 'agent' || site === null || site === '' ? null : Number(site);
  if (s !== null && !(Number.isInteger(s) && s >= 0 && s <= 65535))
    throw new Refus('Le numéro de site va de 0 à 65535.');
  // Un agent travaille chez lui : seuls deux relais joints de la même façon se confondraient.
  if (acces === 'relais')
    for (const l of lieux(db))
      if (l.acces === 'relais' && l.site === s) {
        const q = lirePlage(l.plage)!;
        if (p.debut <= q.fin && q.debut <= p.fin)
          throw new Refus(
            `« ${l.nom} » utilise déjà ces adresses. Donne un numéro de site 4via6 à ce lieu, ou choisis un agent.`,
          );
      }
  const id = randomUUID(),
    net = randomUUID();
  transaction(db, () => {
    db.prepare('INSERT INTO lieu (id, nom, plage, acces, site) VALUES (?, ?, ?, ?, ?)').run(
      id,
      n,
      `${versIp(p.debut)}/${(plage as string).trim().split('/')[1]}`,
      acces,
      s,
    );
    inserer(db, { id: net, lieu: id, nom: 'Internet', type: 'internet' });
    inserer(db, { lieu: id, nom: 'Box', type: 'box', parent: net, ip: versIp(p.debut + 1), important: true });
  });
  return id;
}

export function inserer(
  db: DatabaseSync,
  a: Partial<AppareilBase> & { lieu: string; nom: string; type: TypeId },
): string {
  const id = a.id ?? randomUUID(),
    t = Date.now();
  db.prepare(`INSERT INTO appareil (id, lieu, nom, type, parent, ip, nom_reseau, ports, important, dort, personnel, nouveau, manuel, muet, etat, vu)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    id,
    a.lieu,
    a.nom,
    a.type,
    a.parent ?? null,
    a.ip ?? '',
    a.nomReseau ?? '',
    JSON.stringify(a.ports ?? []),
    Number(!!a.important),
    Number(!!a.dort),
    Number(!!a.personnel),
    Number(!!a.nouveau),
    Number(!!a.manuel),
    Number(!!a.muet),
    a.etat ?? 'silencieux',
    a.personnel ? jour(t) : t,
  );
  return id;
}

export const texte = (v: unknown, max: number) =>
  typeof v === 'string'
    ? v
        .replace(/\p{Cc}/gu, ' ')
        .trim()
        .slice(0, max)
    : '';
const estType = (v: unknown): v is TypeId => typeof v === 'string' && Object.hasOwn(TYPES, v) && v !== 'internet';

function verifierIp(db: DatabaseSync, lieu: string, ip: unknown, sauf?: string): string {
  const v = texte(ip, 15);
  if (!v) return '';
  const l = lieux(db).find((x) => x.id === lieu);
  if (!l || !dansPlage(v, l.plage))
    throw new Refus(`Cette adresse n’est pas dans la plage du lieu${l ? ` (${l.plage})` : ''}.`);
  const pris = appareils(db, lieu).find((a) => a.ip === v && a.id !== sauf);
  if (pris) throw new Refus(`« ${pris.nom} » a déjà cette adresse.`);
  return v;
}

export function ajouterAppareil(db: DatabaseSync, d: Record<string, unknown>): string {
  const lieu = lieux(db).find((l) => l.id === d.lieu),
    nom = texte(d.nom, 60);
  if (!lieu) throw new Refus('Ce lieu n’existe plus.');
  if (!nom) throw new Refus('Donne un nom à cet appareil.');
  const apps = appareils(db, lieu.id),
    type = estType(d.type) ? d.type : 'inconnu';
  const parent = apps.find((a) => a.id === d.parent) ?? apps.find((a) => a.type === 'box');
  const personnel = ['tel', 'tablette', 'ordi'].includes(type);
  return inserer(db, {
    lieu: lieu.id,
    nom,
    type,
    parent: parent?.id ?? null,
    ip: verifierIp(db, lieu.id, d.ip),
    manuel: true,
    muet: true,
    personnel,
  });
}

const VUES: Vue[] = ['dependance', 'famille', 'piece'];
export function modifierAppareil(db: DatabaseSync, id: string, d: Record<string, unknown>) {
  transaction(db, () => {
    const a = trouver(db, id),
      poser = (col: string, v: string | number | null) =>
        db.prepare(`UPDATE appareil SET ${col} = ? WHERE id = ?`).run(v, id);
    if ('positions' in d) {
      // déplacement d'un bloc : la seule chose permise aussi sur Internet
      const p = { ...a.positions };
      for (const v of VUES) {
        const q = (d.positions as Record<string, { x?: unknown; y?: unknown }>)?.[v];
        if (q && Number.isFinite(q.x) && Number.isFinite(q.y))
          p[v] = { x: Math.round(q.x as number), y: Math.round(q.y as number) };
      }
      poser('positions', JSON.stringify(p));
    }
    if (a.type === 'internet') return;
    if ('nom' in d) {
      const n = texte(d.nom, 60);
      if (!n) throw new Refus('Le nom ne peut pas être vide.');
      poser('nom', n);
    }
    if ('type' in d && estType(d.type)) {
      poser('type', d.type);
      if (!('nom' in d) && estNomParDefaut(a.nom, a.type)) renommerSelonType(db, a, d.type);
    }
    if ('piece' in d) poser('piece', texte(d.piece, 40));
    if ('ip' in d) {
      poser('ip', verifierIp(db, a.lieu, d.ip, id));
      poser('ports', '[]');
      poser('mac', '');
    }
    if ('parent' in d) {
      if (d.parent !== null && !lienPossible(appareils(db, a.lieu), id, String(d.parent)))
        throw new Refus('Ce lien ferait une boucle.');
      poser('parent', d.parent as string | null);
    }
    if (d.nouveau === false && a.nouveau)
      clore(db, { lieu: a.lieu, appareil: id, fait: 'nouveau' }, 'normal', 'Appareil reconnu.');
    for (const c of ['important', 'dort', 'isole', 'nouveau', 'analysable', 'autorise'] as const)
      if (typeof d[c] === 'boolean') poser(c, Number(d[c]));
    if (Array.isArray(d.champs))
      poser(
        'champs',
        JSON.stringify(
          d.champs
            .slice(0, 20)
            .map((c): Champ => ({ nom: texte(c?.nom, 40), valeur: String(c?.valeur ?? '').slice(0, 1000) })),
        ),
      );
    if (typeof d.personnel === 'boolean') poser('personnel', Number(d.personnel));
    const apres = trouver(db, id);
    if (estPersonnel(apres)) oublierPresence(db, apres);
    // Un réglage qui change ce qu'on attend de lui remet son compteur à zéro.
    if (['dort', 'isole', 'personnel', 'type', 'nouveau', 'ip'].some((c) => c in d) && a.etat === 'panne') {
      poser('etat', 'silencieux');
      poser('echecs', 0);
    }
  });
}

/** Efface d'un appareil personnel tout ce qui dirait quand il était là. À appeler dans une transaction. */
function oublierPresence(db: DatabaseSync, a: AppareilBase) {
  for (const t of ['latence', 'volume']) db.prepare(`DELETE FROM ${t} WHERE appareil = ?`).run(a.id);
  // Avec son accord, il garde son dernier résultat, sans l'heure. Les règles de finir().
  db.prepare(
    "DELETE FROM tache WHERE appareil = ? AND (? OR (etat IN ('fait', 'echec') AND id < (SELECT max(id) FROM tache WHERE appareil = ? AND etat IN ('fait', 'echec'))))",
  ).run(a.id, Number(!a.analysable), a.id);
  for (const x of db.prepare('SELECT id, t, fini FROM tache WHERE appareil = ? AND fini IS NOT NULL').all(a.id) as {
    id: number;
    t: number;
    fini: number;
  }[])
    db.prepare('UPDATE tache SET t = ?, fini = ? WHERE id = ?').run(jour(x.t), jour(x.fini), x.id);
  db.prepare("DELETE FROM evenement WHERE appareil = ? AND type IN ('Panne', 'Retour', 'Volume')").run(a.id);
  // Un contact avec le honeypot garde son heure, seule exception : l'appareil est peut-être piraté. Son adresse MAC, elle, s'efface partout.
  for (const e of db.prepare('SELECT id, t, type, brut FROM evenement WHERE appareil = ?').all(a.id) as {
    id: number;
    t: number;
    type: string;
    brut: string;
  }[])
    db.prepare('UPDATE evenement SET t = ?, brut = ? WHERE id = ?').run(
      e.type === 'Honeypot' ? e.t : jour(e.t),
      e.brut.replace(/\nadresse MAC : .*/, ''),
      e.id,
    );
  oublierTrames(db, a.lieu, [a], [a.mac]);
  const cite = `{${a.id}}`; // dans la liste des touchés d'une panne, qui porte l'heure
  for (const e of db
    .prepare("SELECT id, brut FROM evenement WHERE type = 'Panne' AND instr(brut, ?) > 0")
    .all(cite) as { id: number; brut: string }[])
    db.prepare('UPDATE evenement SET brut = ? WHERE id = ?').run(
      e.brut.replace(`${cite}, `, '').replace(`, ${cite}`, '').replace(`\ntouchés : ${cite}`, ''),
      e.id,
    );
  db.prepare("UPDATE appareil SET vu = ?, mac = '', annonces = '{}' WHERE id = ?").run(jour(a.vu), a.id);
}

/** « C'est le même que… » : l'ancien garde son nom, ses réglages et son journal, et prend l'adresse du nouveau. */
export function fusionner(db: DatabaseSync, nouveau: string, ancien: string) {
  transaction(db, () => {
    const n = trouver(db, nouveau),
      a = trouver(db, ancien);
    if (n.id === a.id || n.lieu !== a.lieu || [n.type, a.type].includes('internet'))
      throw new Refus('Ces deux appareils ne peuvent pas être réunis.');
    if (derriere(appareils(db, n.lieu), n.id).some((x) => x.id === a.id))
      db.prepare('UPDATE appareil SET parent = ? WHERE id = ?').run(n.parent, a.id);
    db.prepare('UPDATE appareil SET parent = ? WHERE parent = ? AND id <> ?').run(a.id, n.id, a.id);
    for (const t of ['evenement', 'trame']) db.prepare(`DELETE FROM ${t} WHERE appareil = ?`).run(n.id);
    db.prepare('UPDATE regle SET qui = replace(qui, ?1, ?2), sauf = replace(sauf, ?1, ?2)').run(n.id, a.id);
    db.prepare('DELETE FROM appareil WHERE id = ?').run(n.id);
    db.prepare(
      "UPDATE appareil SET ip = ?, nom_reseau = ?, ports = ?, etat = ?, echecs = 0, latence = ?, muet = ?, mac = '', annonces = '{}' WHERE id = ?",
    ).run(n.ip, n.nomReseau, JSON.stringify(n.ports), n.etat, n.latence, Number(n.muet), a.id);
  });
}

export function retirerAppareil(db: DatabaseSync, id: string) {
  transaction(db, () => {
    const a = trouver(db, id);
    if (a.type === 'internet') throw new Refus('Internet ne peut pas être retiré.');
    db.prepare('UPDATE appareil SET parent = ? WHERE parent = ?').run(a.parent, id); // ce qui était derrière remonte d'un cran
    for (const t of ['evenement', 'trame']) db.prepare(`DELETE FROM ${t} WHERE appareil = ?`).run(id);
    db.prepare('DELETE FROM appareil WHERE id = ?').run(id);
  });
}
export function ranger(db: DatabaseSync, lieu: string, vue: unknown) {
  if (VUES.includes(vue as Vue))
    db.prepare('UPDATE appareil SET positions = json_remove(positions, ?) WHERE lieu = ?').run(`$.${vue}`, lieu);
}
export function modifierLieu(db: DatabaseSync, id: string, nom: unknown) {
  const n = texte(nom, 60);
  if (!n) throw new Refus('Donne un nom à ce lieu.');
  db.prepare('UPDATE lieu SET nom = ? WHERE id = ?').run(n, id);
}
export const retirerLieu = (db: DatabaseSync, id: string) => db.prepare('DELETE FROM lieu WHERE id = ?').run(id);
