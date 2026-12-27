// Les seuls accès au réseau de Vigie. À travers un relais VPN : le ping passe, et un port ouvert aussi,
// mais « connexion refusée » est aussi la réponse d'une adresse vide. Seuls un ping ou un port OUVERT prouvent une présence.
import { execFile } from 'node:child_process';
import { Resolver } from 'node:dns/promises';
import { connect } from 'node:net';
import { adresseDe, type Lieu } from '../lib/regles.ts';
import type { Mesure } from './etat.ts';

export const ping = (ip: string, delai = 4000) =>
  new Promise<Mesure>((ok) => {
    execFile('ping', ['-n', '-c', '1', ip], { timeout: delai }, (err, out) => {
      const ms = /time[=<]([\d.]+)/.exec(out)?.[1];
      ok({ repond: !err, latence: !err && ms ? Math.round(Number(ms)) : null });
    });
  });
/** Qualité du lien, mesurée sur la box : cinq pings. null si elle n'y répond pas du tout. */
export const qualite = (ip: string) =>
  new Promise<{ ms: number; pertes: number } | null>((ok) => {
    execFile('ping', ['-n', '-c', '5', '-i', '0.5', ip], { timeout: 12_000 }, (_, out) => ok(lireQualite(out)));
  });
/** Les deux formats : « rtt min/avg/max/mdev » (Linux) et « round-trip min/avg/max/stddev » (Mac). */
export function lireQualite(out: string): { ms: number; pertes: number } | null {
  const pertes = /([\d.]+)% packet loss/.exec(out)?.[1],
    ms = /min\/avg\/max\S* = [\d.]+\/([\d.]+)\//.exec(out)?.[1];
  return pertes && ms ? { ms: Math.round(Number(ms)), pertes: Math.round(Number(pertes)) } : null;
}
export const port = (ip: string, p: number, delai = 4000) =>
  new Promise<Mesure>((ok) => {
    const t = Date.now(),
      s = connect({ host: ip, port: p });
    const fin = (repond: boolean) => {
      clearTimeout(m);
      s.destroy();
      ok({ repond, latence: repond ? Date.now() - t : null });
    };
    const m = setTimeout(() => fin(false), delai);
    s.once('connect', () => fin(true));
    s.once('error', () => fin(false));
  });
const COURANTS = [80, 443, 62078];
/** Ping d'abord, puis les ports déjà vus ouverts sur cet appareil. */
export async function joindre(ip: string, ports: number[]): Promise<Mesure> {
  const p = await ping(ip);
  if (p.repond) return p;
  for (const n of ports.length ? ports.slice(0, 3) : COURANTS) {
    const m = await port(ip, n);
    if (m.repond) return m;
  }
  return p;
}
export const RECONNUS = [80, 443, 554, 631, 4070, 6444, 8009, 9100, 55443, 62078];
export async function portsOuverts(ip: string): Promise<number[]> {
  const r = await Promise.all(RECONNUS.map(async (p) => ((await port(ip, p)).repond ? p : 0)));
  return r.filter(Boolean);
}
/** Le nom que la box donne à cet appareil. Il vient du réseau : on ne garde que des lettres, chiffres et tirets. */
export async function nomDonneParLaBox(box: string, ip: string): Promise<string> {
  const r = new Resolver({ timeout: 3000, tries: 1 });
  r.setServers([box]);
  const n =
    (await r.reverse(ip).catch(() => []))[0]
      ?.split('.')[0]
      ?.replace(/[^\w-]/g, '')
      .slice(0, 63) ?? '';
  return n.toLowerCase() === 'none' ? '' : n;
}
/** La même sonde, vue d'un lieu : les adresses passent en 4via6 quand il a un numéro de site. */
export function pourLieu(lieu: Pick<Lieu, 'site'>): Sonde {
  if (lieu.site === null) return TOUT;
  const v = (ip: string) => adresseDe(lieu, ip);
  return {
    joindre: (ip, p) => joindre(v(ip), p),
    ping: (ip, d) => ping(v(ip), d),
    qualite: (ip) => qualite(v(ip)),
    port: (ip, p, d) => port(v(ip), p, d),
    portsOuverts: (ip) => portsOuverts(v(ip)),
    nomDonneParLaBox: (box, ip) => nomDonneParLaBox(v(box), ip),
  };
}
/** Applique f à chaque élément, n à la fois : on ne sature ni un petit relais VPN, ni le Wi-Fi de la maison. */
export async function parPetitsGroupes<T, R>(liste: T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> {
  const sortie: R[] = [];
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, liste.length) }, async () => {
      while (i < liste.length) {
        const k = i++;
        sortie[k] = await f(liste[k]);
      }
    }),
  );
  return sortie;
}
const TOUT = { joindre, ping, qualite, port, portsOuverts, nomDonneParLaBox };
export type Sonde = typeof TOUT;
