// Le journal du réseau : ce que les objets envoient à toute la maison, gardé 30 jours. Jamais une ligne pour un appareil personnel, ni qui le cite.
import type { DatabaseSync } from 'node:sqlite';
import { type AppareilBase, appareils } from './base.ts'; // boucle d'import sans danger : ce ne sont que des fonctions, appelées plus tard
import { type Dit, estProto, PROTOCOLES, phrase, SERVICE } from './protocoles.ts';
import { estPersonnel, sansAccent } from './regles.ts';

const HEURE = 36e5,
  PAGE = 200,
  MAX = 50_000,
  MAX_MAC = 5_000;
export const GARDE = 30 * 864e5;
/** `pic` : le plus de messages reçus en une minute, ce que les règles comparent. */
export const TABLE_TRAME = `CREATE TABLE IF NOT EXISTS trame (
  id INTEGER PRIMARY KEY, lieu TEXT NOT NULL REFERENCES lieu(id) ON DELETE CASCADE, appareil TEXT, mac TEXT NOT NULL, ip TEXT NOT NULL,
  proto TEXT NOT NULL, sens TEXT NOT NULL, quoi TEXT NOT NULL, nombre INTEGER NOT NULL, fois INTEGER NOT NULL, pic INTEGER NOT NULL, debut INTEGER NOT NULL, fin INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS trame_fin ON trame(fin);
DROP INDEX IF EXISTS trame_qui;
CREATE INDEX IF NOT EXISTS trame_meme ON trame(lieu, mac, proto, sens, quoi, fin);`;

export type Trame = Dit & {
  id: number;
  lieu: string;
  appareil: string | null;
  mac: string;
  ip: string;
  fois: number;
  pic: number;
  debut: number;
  fin: number;
};

/** Le même message, répété, tient en une ligne : elle s'allonge tant qu'il revient dans l'heure, pendant 6 heures au plus. */
export function garderTrame(db: DatabaseSync, x: Omit<Trame, 'id' | 'pic'>) {
  const l = db
    .prepare(
      'SELECT id FROM trame WHERE lieu = ? AND mac = ? AND fin > ? AND debut > ? AND appareil IS ? AND proto = ? AND sens = ? AND quoi = ? AND (nombre > 0) = ? ORDER BY fin DESC LIMIT 1',
    )
    .get(
      x.lieu,
      x.mac,
      x.debut - HEURE,
      x.debut - 6 * HEURE,
      x.appareil,
      x.proto,
      x.sens,
      x.quoi,
      Number(x.nombre > 0),
    ) as { id: number } | undefined;
  if (l)
    db.prepare(
      'UPDATE trame SET fin = max(fin, ?), fois = min(fois + ?, 1000000000), pic = max(pic, ?), nombre = max(nombre, ?), ip = ? WHERE id = ?',
    ).run(x.fin, x.fois, x.fois, x.nombre, x.ip, l.id);
  else
    db.prepare(
      'INSERT INTO trame (lieu, appareil, mac, ip, proto, sens, quoi, nombre, fois, pic, debut, fin) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(x.lieu, x.appareil, x.mac, x.ip, x.proto, x.sens, x.quoi, x.nombre, x.fois, x.fois, x.debut, x.fin);
}
/** Efface tout ce qui vient d'appareils personnels, et tout ce qui les cite. */
export function oublierTrames(db: DatabaseSync, lieu: string, l: Pick<AppareilBase, 'id' | 'ip'>[], macs: string[]) {
  const dans = (c: string, n: number) => `${c} IN (SELECT value FROM json_each(?${n}))`;
  if (l.length + macs.length)
    db.prepare(
      `DELETE FROM trame WHERE lieu = ?1 AND (${dans('appareil', 2)} OR ${dans('mac', 3)} OR ${dans('ip', 4)} OR (proto = 'arp' AND ${dans('quoi', 4)}))`,
    ).run(
      lieu,
      JSON.stringify(l.map((a) => a.id)),
      JSON.stringify(macs.filter(Boolean)),
      JSON.stringify(l.map((a) => a.ip).filter(Boolean)),
    );
}
/** Une limite par machine d'abord : une seule qui parle trop n'efface pas les traces des autres. */
export function limiterTrames(db: DatabaseSync, lieu: string, macs: Iterable<string>) {
  for (const [ou, garde, ...qui] of [
    ...[...new Set(macs)].map((mac) => ['lieu = ? AND mac = ?', MAX_MAC, lieu, mac] as const),
    ['lieu = ?', MAX, lieu] as const,
  ])
    db.prepare(
      `DELETE FROM trame WHERE id IN (SELECT id FROM trame WHERE ${ou} ORDER BY fin DESC, id DESC LIMIT -1 OFFSET ?)`,
    ).run(...qui, garde);
}
export const purgerTrames = (db: DatabaseSync, t = Date.now()) =>
  db.prepare('DELETE FROM trame WHERE fin < ?').run(t - GARDE);

/** Ce que les règles lisent : le titre et le détail d'un événement. Les mots viennent du réseau, sans accolades : ils ne peuvent pas citer un appareil. */
export const decrire = (x: Pick<Trame, keyof Dit | 'appareil' | 'mac' | 'ip'>) => ({
  titre: `${x.appareil ? `{${x.appareil}}` : 'Un appareil inconnu'} : ${PROTOCOLES[x.proto].nom} ${phrase(x)}`,
  brut: [
    `origine : ${x.ip || 'adresse IP cachée'}`,
    ...(x.mac ? [`adresse MAC : ${x.mac}`] : []),
    'vu dans le journal du réseau',
  ].join('\n'),
});

/** `texte` : la phrase à lire. `cherche` : la même sans nom d'appareil, celle qu'une règle peut chercher. */
export type LigneReseau = Pick<
  Trame,
  'id' | 'lieu' | 'appareil' | 'mac' | 'ip' | 'proto' | 'fois' | 'debut' | 'fin'
> & { texte: string; cherche: string };
export type PageReseau = { lignes: LigneReseau[]; encore: boolean };
/** Du plus récent au plus ancien. `n` : combien de lignes, 200 au départ. */
export function lireTrames(db: DatabaseSync, q: URLSearchParams): PageReseau {
  const apps = appareils(db),
    parId = new Map(apps.map((a) => [a.id, a])),
    parIp = new Map(apps.filter((a) => a.ip).map((a) => [`${a.lieu} ${a.ip}`, a]));
  const lieu = q.get('lieu') ?? '',
    app = q.get('appareil') ?? '',
    p = q.get('proto') ?? '',
    proto = estProto(p) ? p : '',
    mots = sansAccent((q.get('q') ?? '').trim().slice(0, 200));
  const n = Math.min(2000, Math.max(PAGE, Number(q.get('n')) || 0)),
    lignes: LigneReseau[] = [];
  for (const v of db
    .prepare(
      `SELECT * FROM trame WHERE (?1 = '' OR lieu = ?1) AND (?2 = '' OR appareil = ?2) AND (?3 = '' OR proto = ?3) ORDER BY fin DESC, id DESC`,
    )
    .iterate(lieu, app, proto) as Iterable<unknown>) {
    const x = v as Trame,
      a = x.appareil ? parId.get(x.appareil) : undefined,
      cible = x.proto === 'arp' && x.quoi ? parIp.get(`${x.lieu} ${x.quoi}`) : undefined;
    if ((a && estPersonnel(a)) || (cible && estPersonnel(cible))) continue; // déjà effacé en principe
    const texte = phrase(
      x,
      x.proto === 'arp'
        ? cible && cible !== a
          ? cible.nom
          : undefined
        : ['mdns', 'ssdp'].includes(x.proto) && Object.hasOwn(SERVICE, x.quoi)
          ? SERVICE[x.quoi]
          : undefined,
    );
    if (
      mots &&
      !sansAccent(`${a?.nom ?? 'appareil inconnu'} ${PROTOCOLES[x.proto].nom} ${texte} ${x.ip} ${x.mac}`).includes(mots)
    )
      continue;
    if (lignes.length >= n) return { lignes, encore: true };
    lignes.push({
      id: x.id,
      lieu: x.lieu,
      appareil: x.appareil,
      mac: x.mac,
      ip: x.ip,
      proto: x.proto,
      fois: x.fois,
      debut: x.debut,
      fin: x.fin,
      texte,
      cherche: `${PROTOCOLES[x.proto].nom} ${phrase(x)}`,
    });
  }
  return { lignes, encore: false };
}
