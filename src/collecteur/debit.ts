// Le test de connexion fait depuis le serveur, sans agent sur place : des pings, puis un débit approché.
// Rien dans la maison n'est prévu pour ça. On relit donc les fichiers que la page d'accueil de la box sert à tout le monde.
import { Agent, type IncomingMessage, request } from 'node:http';
import { Refus } from '../lib/base.ts';
import type { BrutConnexion } from '../lib/connexion.ts';
import { dansUneUrl } from '../lib/regles.ts';
import { parPetitsGroupes, qualite } from './sonde.ts';

const DUREE = 8000,
  OCTETS = 20e6,
  ENSEMBLE = 4;
const PAGE_MAX = 300_000,
  FICHIERS_MAX = 24,
  MINIMUM = 200_000; // en dessous de 200 Ko reçus, le chiffre ne voudrait rien dire
/** Des fichiers fixes seulement : suivre un lien ou une adresse de réglage pourrait déclencher quelque chose sur la box. */
const FIXE = /\.(js|css|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|otf)$/i;

export async function executerConnexion(
  adresse: string,
  signal: AbortSignal,
  mesure = qualite,
): Promise<BrutConnexion> {
  const q = await mesure(adresse); // d'abord, tant que la ligne est au repos
  if (!q)
    throw new Refus(
      'La box ne répond pas. Vérifie qu’elle est allumée, et le relais VPN aussi si tu en as un, puis réessaie.',
    );
  return {
    source: 'vpn',
    latence: q.ms,
    pertes: q.pertes,
    debit: await mesurerDebit(`http://${dansUneUrl(adresse)}/`, q.ms, signal),
  };
}

type Demande = (url: URL, method: 'GET' | 'HEAD', signal: AbortSignal) => Promise<IncomingMessage>;
const memeAdresse = (u: URL | null, page: URL): u is URL =>
  !!u && u.origin === page.origin && !u.username && !u.password;

async function lirePage(demander: Demande, url: URL, signal: AbortSignal) {
  for (let i = 0; i < 4; i++) {
    const r = await demander(url, 'GET', signal),
      vers = r.headers.location;
    if (r.statusCode === 200) {
      let texte = '';
      r.setEncoding('latin1');
      for await (const m of r) {
        texte += m;
        if (texte.length > PAGE_MAX) break;
      }
      return { url, texte: texte.slice(0, PAGE_MAX) };
    }
    r.destroy();
    const suite = vers ? URL.parse(vers, url) : null;
    if (!memeAdresse(suite, url)) return null; // une autre adresse : on s'arrête là
    url = suite;
  }
  return null;
}
/** Les fichiers cités par la page, sur la même adresse. La page vient du réseau : tout est borné. */
export function fichiersCites(texte: string, page: URL): URL[] {
  const cites = texte
    .matchAll(/<(?:script|link|img)\b[^>]{0,300}?\s(?:src|href)\s*=\s*["']?([^"'\s>]{1,500})/gi)
    .map((m) => URL.parse(m[1].replaceAll('&amp;', '&'), page));
  return [
    ...new Map(
      cites
        .filter((u) => memeAdresse(u, page))
        .filter((u) => FIXE.test(u.pathname))
        .map((u) => [u.href, u]),
    ).values(),
  ].slice(0, FICHIERS_MAX);
}

/** En bits par seconde. null : la box sert trop peu de choses pour en tirer un chiffre honnête. */
export async function mesurerDebit(
  accueil: string,
  latence: number,
  signal: AbortSignal,
  duree = DUREE,
): Promise<number | null> {
  const agent = new Agent({ keepAlive: true, maxSockets: ENSEMBLE });
  // node:http plutôt que fetch : il ne suit aucune redirection et compte les octets reçus, sans rien décompresser.
  const demander: Demande = (url, method, s) =>
    new Promise((ok, non) => {
      request(url, { method, agent, signal: s, headers: { 'accept-encoding': 'identity' } }, ok)
        .on('error', non)
        .end();
    });
  try {
    const avant = AbortSignal.any([signal, AbortSignal.timeout(DUREE)]),
      page = await lirePage(demander, new URL(accueil), avant);
    const tailles = await parPetitsGroupes(page ? fichiersCites(page.texte, page.url) : [], ENSEMBLE, async (url) => {
      const r = await demander(url, 'HEAD', avant);
      r.resume();
      return { url, ok: r.statusCode === 200, n: Number(r.headers['content-length']) || 0 };
    });
    // Les plus gros seulement : avec de petits fichiers, on mesurerait le temps d'attente entre deux demandes.
    const max = Math.max(0, ...tailles.filter((x) => x.ok).map((x) => x.n)),
      gros = tailles.filter((x) => x.ok && x.n >= max / 2);
    if (!gros.length) return null;

    const fin = AbortSignal.any([signal, AbortSignal.timeout(duree)]),
      debut = performance.now();
    let octets = 0,
      demandes = 0;
    await Promise.all(
      Array.from({ length: ENSEMBLE }, async (_, k) => {
        try {
          for (let i = k; octets < OCTETS; i++) {
            const r = await demander(gros[i % gros.length].url, 'GET', fin);
            if (r.statusCode !== 200) {
              r.destroy();
              return;
            }
            demandes++;
            for await (const m of r) {
              octets += (m as Buffer).length;
              if (octets >= OCTETS) break;
            }
          }
        } catch {
          /* temps écoulé, ou la box a coupé : ce qui est arrivé compte */
        }
      }),
    );
    signal.throwIfAborted();
    const ms = performance.now() - debut,
      attente = (demandes / ENSEMBLE) * latence;
    return octets < MINIMUM || attente > ms / 2 ? null : Math.round((octets * 8000) / ms);
  } catch {
    signal.throwIfAborted();
    return null;
  } finally {
    // pas de page web sur la box : la latence reste valable
    agent.destroy();
  }
}
