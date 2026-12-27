// Les agents : inviter, relier, révoquer. Aucun code ni clé n'est gardé, seulement leur empreinte.

import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { lieux, lireReglage, noter, Refus, texte, transaction } from './base.ts';
import { clore } from './suivi.ts';

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789',
  DUREE_CODE = 15 * 60_000;
export const empreinte = (secret: string) => createHash('sha256').update(secret).digest('hex');
/** Un texte venu du réseau ou d'un agent : une seule ligne, rien d'invisible, et pas d'accolades (elles désignent un appareil dans le journal). */
export const propre = (v: unknown, max: number) =>
  typeof v === 'string'
    ? texte(
        v
          .slice(0, 4 * max)
          .replace(/[\p{Cf}\p{Zl}\p{Zp}{}]/gu, ' ')
          .replace(/\s+/g, ' '),
        max,
      )
    : '';

/** Un agent de ce lieu a donné signe de vie depuis moins de 3 minutes. */
export const agentPresent = (db: DatabaseSync, lieu: string, t = Date.now()) =>
  !!db.prepare('SELECT 1 FROM agent WHERE lieu = ? AND vu > ?').get(lieu, t - 180_000);
/** Ce qu'un agent présent dit de son écoute : `entend`, sinon la raison, vide si aucun ne la donne. */
export function ecouteDuLieu(db: DatabaseSync, lieu: string, t = Date.now()) {
  const l = (
    db.prepare('SELECT donnees FROM agent WHERE lieu = ? AND vu > ?').all(lieu, t - 180_000) as { donnees: string }[]
  ).map((a) => (JSON.parse(a.donnees) as Donnees).ecoute ?? '');
  return { entend: l.includes('ok'), raison: l.find((e) => e && e !== 'ok') ?? '' };
}
export const aUnAgent = (db: DatabaseSync, lieu: string) =>
  !!db.prepare('SELECT 1 FROM agent WHERE lieu = ?').get(lieu);

// ---- Les mises à jour de l'agent : signées ailleurs, installées après un accord. Vigie transmet, elle ne peut rien fabriquer. ----

/** null : l'agent n'a pas pu le savoir (un Linux sans apt). */
export type Systeme = {
  nom: string;
  auto: boolean | null;
  attente: number | null;
  securite: number | null;
  redemarrage: boolean;
  listes: number | null;
};
/** `dit` : quand l'accord a été transmis à l'agent. Avant, sa machine peut être éteinte. */
type Donnees = {
  accord?: { version: string; t: number; dit?: number };
  echec?: { version: string; erreur: string; t: number };
  systeme?: Systeme;
  /** « ok », ou pourquoi l'agent n'entend pas le réseau. Absent : un agent d'avant la 0.8.3, ou qui vient de démarrer. */
  ecoute?: string;
  /** Les ports ouverts par le honeypot. */
  pieges?: number[];
  sourdDit?: number;
};
const forme = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/;
/** Une version illisible n'est jamais plus récente. */
export function plusRecente(a: string, b: string): boolean {
  const x = forme.exec(a),
    y = forme.exec(b);
  if (!x || !y) return false;
  const i = [1, 2, 3].find((k) => Number(x[k]) !== Number(y[k]));
  return !!i && Number(x[i]) > Number(y[i]);
}
const SEULE = '0.6.0'; // la première version qui sait se mettre à jour

/** L'accord de l'utilisateur, pour la version servie en ce moment et aucune autre. */
export function accorderMaj(db: DatabaseSync, id: string, t = Date.now()) {
  transaction(db, () => {
    const a = agentsPublics(db).find((x) => x.id === id),
      version = portePublique(db)?.version ?? '';
    if (!a) throw new Refus('Cet agent n’existe plus.');
    if (a.maj !== 'prete') throw new Refus('Aucune mise à jour n’attend pour cet agent.');
    ecrireDonnees(db, id, { ...lireDonnees(db, id), accord: { version, t }, echec: undefined });
    noter(db, {
      lieu: a.lieu,
      appareil: null,
      type: 'Action',
      vif: false,
      titre: `Mise à jour acceptée pour l’agent « ${a.nom} »`,
      brut: `de la version ${a.version} à la version ${version}`,
      t,
    });
  });
}
const lireDonnees = (db: DatabaseSync, id: string) =>
  JSON.parse((db.prepare('SELECT donnees FROM agent WHERE id = ?').get(id) as { donnees: string }).donnees) as Donnees;
const ecrireDonnees = (db: DatabaseSync, id: string, d: Donnees) => {
  db.prepare('UPDATE agent SET donnees = ? WHERE id = ?').run(JSON.stringify(d), id);
};

const titreSourd = (nom: string) => `L’agent « ${nom} » n’entend plus le réseau`;
/** À chaque relevé, dans la transaction. Une alerte par jour au plus : un agent volé ne remplit pas le journal. */
export function suivreEcoute(
  db: DatabaseSync,
  a: { id: string; lieu: string; nom: string },
  r: { ecoute: string; pieges: number[] | null },
  t: number,
): boolean {
  const d = lireDonnees(db, a.id),
    avant = JSON.stringify(d),
    sourd = !!r.ecoute && r.ecoute !== 'ok',
    alerte = sourd && t - (d.sourdDit ?? 0) >= 864e5;
  if (d.ecoute && d.ecoute !== 'ok' && r.ecoute === 'ok')
    clore(
      db,
      { lieu: a.lieu, appareil: null, fait: 'muet', titre: titreSourd(a.nom) },
      'retablie',
      'L’agent entend de nouveau le réseau.',
      t,
    );
  d.ecoute = r.ecoute || undefined;
  d.pieges = r.pieges ?? undefined;
  if (alerte) {
    d.sourdDit = t;
    noter(db, {
      lieu: a.lieu,
      appareil: null,
      type: 'Surveillance',
      vif: true,
      titre: titreSourd(a.nom),
      brut: `${r.ecoute}\nil ne peut plus repérer un intrus, le reste continue`,
      t,
    });
  }
  if (JSON.stringify(d) !== avant) ecrireDonnees(db, a.id, d);
  return alerte;
}

const PATIENCE = 30 * 60_000;
/** À chaque relevé, dans la transaction. Rend la version acceptée, ou rien. Un seul événement par accord : un agent volé ne remplit pas le journal. */
export function suivreMaj(
  db: DatabaseSync,
  a: { id: string; lieu: string; nom: string },
  r: { version: string; echec: { erreur: string; t: number } | null; systeme: Systeme | null },
  t: number,
): string {
  const d = lireDonnees(db, a.id),
    avant = JSON.stringify(d),
    x = d.accord;
  if (r.systeme) d.systeme = r.systeme;
  if (x && !plusRecente(x.version, r.version)) {
    delete d.accord;
    noter(db, {
      lieu: a.lieu,
      appareil: null,
      type: 'Mise à jour',
      vif: false,
      titre: `L’agent « ${a.nom} » est à jour`,
      brut: `version ${r.version}, signature vérifiée par l’agent`,
      t,
    });
  } else if (x && x.version !== portePublique(db)?.version)
    delete d.accord; // Vigie sert autre chose maintenant : il faut un nouvel accord
  else if (x) {
    const erreur =
      x.dit && r.echec && r.echec.t >= x.dit - 5000
        ? r.echec.erreur || 'raison inconnue'
        : x.dit && t - x.dit > PATIENCE
          ? 'l’agent n’a rien fait en 30 minutes'
          : '';
    if (erreur) {
      delete d.accord;
      d.echec = { version: x.version, erreur, t };
      noter(db, {
        lieu: a.lieu,
        appareil: null,
        type: 'Mise à jour',
        vif: true,
        titre: `L’agent « ${a.nom} » n’a pas pu se mettre à jour`,
        brut: `${erreur}\nil continue avec la version ${r.version}`,
        t,
      });
    } else x.dit ??= t;
  }
  if (d.echec && !plusRecente(d.echec.version, r.version)) delete d.echec;
  if (JSON.stringify(d) !== avant) ecrireDonnees(db, a.id, d);
  return d.accord?.version ?? '';
}

/** Ce que l'interface peut savoir. Jamais la clé.
 * `maj` : `prete` attend un accord, `encours` est acceptée, `manuelle` demande de relancer l'installation. */
export function agentsPublics(db: DatabaseSync) {
  const servie = portePublique(db)?.version ?? '';
  return (
    db
      .prepare('SELECT id, lieu, nom, systeme, version, cree, vu, muet, honeypot, donnees FROM agent ORDER BY cree')
      .all() as {
      id: string;
      lieu: string;
      nom: string;
      systeme: string;
      version: string;
      cree: number;
      vu: number | null;
      muet: number;
      honeypot: number;
      donnees: string;
    }[]
  ).map(({ donnees, ...a }) => {
    const d = JSON.parse(donnees) as Donnees,
      maj = d.accord
        ? ('encours' as const)
        : !plusRecente(servie, a.version)
          ? null
          : plusRecente(SEULE, a.version)
            ? ('manuelle' as const)
            : ('prete' as const);
    return {
      ...a,
      journal: a.version !== '' && !plusRecente('0.8.0', a.version),
      maj,
      servie,
      echec: d.echec?.erreur ?? '',
      linux: d.systeme ?? null,
      ecoute: d.ecoute ?? '',
      pieges: d.pieges ?? null,
    };
  });
}

/** Ce que le collecteur dit de sa porte en démarrant. null : il n'a encore rien dit. */
export type Porte = { ouverte: boolean; programme: boolean; version?: string };
export const portePublique = (db: DatabaseSync): Porte | null => JSON.parse(lireReglage(db, 'porte') ?? 'null');

/** Rend un code à usage unique. Le précédent du même lieu ne vaut plus rien. */
export function inviter(db: DatabaseSync, lieu: string, t = Date.now()): string {
  const porte = portePublique(db);
  if (porte && !porte.ouverte)
    throw new Refus('La porte des agents est fermée sur ce serveur. Le guide explique comment l’ouvrir.');
  if (porte && !porte.programme) throw new Refus('Cette version de Vigie ne contient pas l’agent.');
  const c = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  transaction(db, () => {
    if (!lieux(db).some((l) => l.id === lieu)) throw new Refus('Ce lieu n’existe plus.');
    db.prepare('DELETE FROM invitation WHERE lieu = ? OR expire <= ?').run(lieu, t);
    db.prepare('INSERT INTO invitation VALUES (?, ?, ?)').run(empreinte(c), lieu, t + DUREE_CODE);
  });
  return `${c.slice(0, 4)}-${c.slice(4)}`;
}

/** Échange un code contre une clé. null pour un code faux, périmé ou déjà utilisé : la raison ne se dit pas. */
export function lier(db: DatabaseSync, d: Record<string, unknown>, t = Date.now()): { id: string; cle: string } | null {
  const code = typeof d.code === 'string' && d.code.length <= 20 ? d.code.replace(/[-\s]/g, '').toUpperCase() : '';
  return transaction(db, () => {
    const i = db.prepare('DELETE FROM invitation WHERE code = ? RETURNING lieu, expire').get(empreinte(code)) as
      | { lieu: string; expire: number }
      | undefined;
    if (!i || i.expire <= t) return null;
    if (!aUnAgent(db, i.lieu)) oublierLatences(db, i.lieu);
    const id = randomUUID(),
      cle = randomBytes(32).toString('base64url'),
      nom = propre(d.nom, 60) || 'Agent';
    db.prepare(
      'INSERT INTO agent (id, lieu, nom, cle, systeme, version, cree, vu) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(id, i.lieu, nom, empreinte(cle), propre(d.systeme, 30), propre(d.version, 20), t, t);
    noter(db, {
      lieu: i.lieu,
      appareil: null,
      type: 'Action',
      vif: false,
      titre: `Agent installé : « ${nom} »`,
      brut: 'relié avec un code à usage unique\ns’il ne vient pas de toi, révoque-le dans Réglages, Agents',
      t,
    });
    return { id, cle };
  });
}

/** Sa clé disparaît avec lui : son prochain appel est refusé. */
export function revoquer(db: DatabaseSync, id: string) {
  transaction(db, () => {
    const a = db.prepare('DELETE FROM agent WHERE id = ? RETURNING lieu, nom').get(id) as
      | { lieu: string; nom: string }
      | undefined;
    if (!a) return;
    if (!aUnAgent(db, a.lieu)) oublierLatences(db, a.lieu);
    noter(db, {
      lieu: a.lieu,
      appareil: null,
      type: 'Action',
      vif: false,
      titre: `Agent révoqué : « ${a.nom} »`,
      brut: 'il ne peut plus rien envoyer',
    });
  });
}
export function reglerHoneypot(db: DatabaseSync, id: string, actif: boolean) {
  if (!db.prepare('UPDATE agent SET honeypot = ? WHERE id = ?').run(Number(actif), id).changes)
    throw new Refus('Cet agent n’existe plus.');
}

/** Quelques ms sur place, bien plus à travers un VPN : comparer les deux ferait une fausse alerte « Connexion lente ». */
function oublierLatences(db: DatabaseSync, lieu: string) {
  db.prepare('DELETE FROM latence WHERE appareil IN (SELECT id FROM appareil WHERE lieu = ?)').run(lieu);
  db.prepare("UPDATE lieu SET qualite = '{}' WHERE id = ?").run(lieu);
}
