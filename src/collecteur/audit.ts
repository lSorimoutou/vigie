// Deux questions que l'essai des ports ne pose pas. Aucun mot de passe n'est essayé, rien n'est ouvert ni modifié.
import { createSocket } from 'node:dgram';
import { connect, isIPv6 } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { lisible } from '../lib/analyse.ts';
import type { BrutAudit } from '../lib/audit.ts';
import { appareils, type LieuBase, Refus } from '../lib/base.ts';
import { adresseDe, dansUneUrl, estPersonnel } from '../lib/regles.ts';
import { parPetitsGroupes } from './sonde.ts';

const CIBLE = 'urn:schemas-upnp-org:device:InternetGatewayDevice:1';
/** « Es-tu une passerelle qui ouvre des ports ? » (SSDP, envoyé à la box seule). Rend ce qu'elle annonce, ou null. */
export const demanderUpnp = (adresse: string, port = 1900, delai = 3000) =>
  new Promise<string | null>((ok) => {
    const s = createSocket(isIPv6(adresse) ? 'udp6' : 'udp4'),
      fin = (r: string | null) => {
        clearTimeout(m);
        clearTimeout(encore);
        s.close();
        ok(r);
      };
    const envoyer = () =>
      s.send(
        `M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 1\r\nST: ${CIBLE}\r\n\r\n`,
        port,
        adresse,
        () => {},
      );
    const m = setTimeout(() => fin(null), delai),
      encore = setTimeout(envoyer, delai / 2); // UDP peut se perdre : deux envois
    s.on('error', () => fin(null));
    s.on('message', (d, de) => {
      const r = d.toString('utf8');
      if (de.port === port && /^HTTP\/1\.\d 200/.test(r) && /InternetGatewayDevice/i.test(r))
        fin(lisible(/^server:(.*)$/im.exec(r)?.[1] ?? '') || 'réponse sans nom');
    });
    envoyer();
  });
/** Demande la description de la vidéo sans mot de passe, jamais l'image. 200 : donnée à n'importe qui. 401 : mot de passe demandé. 0 : pas de réponse claire. */
export const demanderVideo = (adresse: string, port: number, delai = 4000) =>
  new Promise<number>((ok) => {
    let recu = '';
    const s = connect({ host: adresse, port }),
      fin = (n: number) => {
        clearTimeout(m);
        s.destroy();
        ok(n);
      },
      m = setTimeout(() => fin(0), delai);
    s.on('error', () => fin(0));
    s.on('close', () => fin(0));
    s.once('connect', () =>
      s.write(
        `DESCRIBE rtsp://${dansUneUrl(adresse)}:${port}/ RTSP/1.0\r\nCSeq: 1\r\nAccept: application/sdp\r\nUser-Agent: Vigie\r\n\r\n`,
      ),
    );
    s.on('data', (d) => {
      recu += d.toString('latin1');
      const code = /^RTSP\/\d\.\d (\d{3})[^\n]*\n/.exec(recu)?.[1];
      if (code) fin(Number(code));
      else if (recu.length > 512) fin(0);
    });
  });

export async function executerAudit(
  box: string,
  signal: AbortSignal,
  lieu: LieuBase,
  db: DatabaseSync,
  upnp = demanderUpnp,
  video = demanderVideo,
): Promise<BrutAudit> {
  const cameras = appareils(db, lieu.id)
    .filter((a) => a.type === 'camera' && a.ip && !estPersonnel(a))
    .flatMap((a) => [554, 8554].map((port) => ({ id: a.id, ip: a.ip, port })));
  const r = {
    upnp: await upnp(box),
    cameras: await parPetitsGroupes(cameras, 4, async ({ id, ip, port }) => ({
      id,
      port,
      code: signal.aborted ? 0 : await video(adresseDe(lieu, ip), port),
    })),
  };
  if (signal.aborted) throw new Refus('La vérification a pris trop de temps. Relance l’audit.');
  return { ...r, cameras: r.cameras.filter((c) => c.code) };
}
