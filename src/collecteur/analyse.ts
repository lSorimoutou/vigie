// Regarde quels services répondent sur un appareil, par des connexions TCP ordinaires. Jamais de mot de passe, jamais de faille.
// À travers le relais, « refusé » et « rien à cette adresse » se ressemblent : seul un port OUVERT compte.
import { connect } from 'node:net';
import { connect as chiffrer } from 'node:tls';
import { type BrutAnalyse, lisible, type Ouvert, PORTS } from '../lib/analyse.ts';
import { Refus } from '../lib/base.ts';
import { dansUneUrl } from '../lib/regles.ts';
import { parPetitsGroupes } from './sonde.ts';

const CONNEXION = 4000,
  ECOUTE = 2500; // en millisecondes
/** La ligne d'état et l'en-tête Server, ou la première ligne d'une bannière. */
function resumer(recu: string): string {
  if (!recu.startsWith('HTTP/')) return lisible(recu.trimStart().split('\n')[0]);
  const serveur = /^server:(.*)$/im.exec(recu.split(/\r?\n\r?\n/)[0])?.[1].trim();
  return lisible(`${recu.split('\n')[0].trim()}${serveur ? ` · ${serveur}` : ''}`);
}
/** Une seule connexion par port. null : fermé, ou personne. */
const essayer = (adresse: string, port: number, sonde: 'http' | 'tls' | 'ecoute', signal: AbortSignal) =>
  new Promise<Ouvert | null>((ok) => {
    let ouvert = false,
      recu = '';
    const s = connect({ host: adresse, port, signal });
    const fin = (indice = resumer(recu)) => {
      clearTimeout(m);
      s.destroy();
      ok(ouvert ? { port, protocole: 'tcp', ...(indice && { indice }) } : null);
    };
    let m = setTimeout(() => fin(), CONNEXION);
    s.on('error', () => fin());
    s.on('close', () => fin());
    s.once('connect', () => {
      ouvert = true;
      clearTimeout(m);
      m = setTimeout(() => fin(), ECOUTE);
      // On constate que TLS répond, rien d'autre : les objets ont des certificats maison et de vieilles versions. Rien n'est envoyé dedans.
      if (sonde === 'tls') {
        chiffrer({ socket: s, rejectUnauthorized: false, minVersion: 'TLSv1', ciphers: 'DEFAULT:@SECLEVEL=0' }, () =>
          fin('TLS'),
        ).on('error', () => fin(''));
        return;
      }
      s.on('data', (d) => {
        recu += d.toString('utf8');
        if (recu.length >= 4096 || (sonde === 'http' ? /\r?\n\r?\n/ : /\S.*\n/).test(recu)) fin();
      });
      if (sonde === 'http')
        s.write(
          `GET / HTTP/1.1\r\nHost: ${dansUneUrl(adresse)}${port === 80 ? '' : `:${port}`}\r\nUser-Agent: Vigie\r\nConnection: close\r\n\r\n`,
        );
    });
  });

export async function executerAnalyse(
  adresse: string,
  signal: AbortSignal,
  ports: typeof PORTS = PORTS,
): Promise<BrutAnalyse> {
  const debut = Date.now(),
    r = await parPetitsGroupes([...ports], 6, async ([p, sonde]) =>
      signal.aborted ? null : essayer(adresse, p, sonde, signal),
    );
  // Une liste incomplète ferait croire que le reste est fermé.
  if (signal.aborted) throw new Refus('L’analyse a pris trop de temps. Relance-la.');
  return { ouverts: r.filter((o) => o !== null), dureeMs: Date.now() - debut };
}
