// L'audit, sur une fausse box et de fausses caméras locales (127.0.0.1). Aucun appareil réel.

import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { type AddressInfo, createServer } from 'node:net';
import test from 'node:test';
import { constatDe, juger, PORTS } from '../lib/analyse.ts';
import { lireAudit, repondre } from '../lib/audit.ts';
import { creerLieu, inserer, lieux, modifierAppareil, noter, ouvrir } from '../lib/base.ts';
import { TYPES, type TypeId } from '../lib/regles.ts';
import { demander, prendre } from '../lib/taches.ts';
import { demanderUpnp, demanderVideo, executerAudit } from './audit.ts';
import { terminerTache } from './taches.ts';

const ici = '127.0.0.1',
  IGD =
    'HTTP/1.1 200 OK\r\nST: urn:schemas-upnp-org:device:InternetGatewayDevice:1\r\nSERVER: Essai/1.0 UPnP/1.1\r\n\r\n';
function maison() {
  const db = ouvrir(':memory:'),
    lieu = creerLieu(db, 'Test', '10.99.0.0/24');
  db.prepare('UPDATE lieu SET inventorie = 1, joignable = 1').run();
  const cam = inserer(db, { lieu, nom: 'Caméra', type: 'camera', ip: '10.99.0.21' }),
    tele = inserer(db, { lieu, nom: 'Télé', type: 'tele', ip: '10.99.0.12' }),
    box = (db.prepare("SELECT id FROM appareil WHERE type = 'box'").get() as { id: string }).id;
  const analyser = (id: string, ouverts: unknown[]) => {
    demander(db, lieu, id, 'analyse');
    terminerTache(db, prendre(db, lieu)!, { ouverts, dureeMs: 1 });
  };
  const questions = (brut: unknown) => {
    demander(db, lieu, null, 'audit');
    terminerTache(db, prendre(db, lieu)!, brut);
  };
  const c = (id: string, t?: number) => lireAudit(db, lieu, t).constats.find((x) => x.id === id)!;
  return { db, lieu, cam, tele, box, analyser, questions, c };
}
const tcp = (port: number, indice?: string) => ({ port, protocole: 'tcp' as const, ...(indice && { indice }) }),
  WEB = 'HTTP/1.1 200 OK';

test('tout service « à revoir » appartient à un constat, et chaque constat cite une source', () => {
  for (const type of Object.keys(TYPES) as TypeId[])
    for (const p of PORTS.keys()) {
      const o = tcp(p);
      if (juger(type, o, [o]).risque === 'revoir') assert.ok(constatDe(o), `${type} ${p}`);
    }
  assert.equal(constatDe(tcp(2022, 'SSH-2.0-x')), 'commande');
  const m = maison(),
    l = lireAudit(m.db, m.lieu).constats;
  assert.equal(new Set(l.map((c) => c.id)).size, l.length);
  assert.ok(l.every((c) => c.souci && c.souci !== c.enonce));
  assert.equal(l.at(-1)!.id, 'separation'); // l'ordre des gestes
  for (const c of l) {
    assert.ok(c.sources.length, c.id);
    for (const s of c.sources)
      assert.match(
        s.url,
        /^https:\/\/(messervices\.cyber\.gouv\.fr|www\.(cybermalveillance\.gouv\.fr|cisecurity\.org|cisa\.gov|etsi\.org))\//,
      );
  }
});
test('sans réponse, jamais « bon » ; puis en partie, bon, mauvais, et de nouveau rien après une semaine', () => {
  const m = maison();
  assert.equal(m.c('depasse').verdict, 'inconnu');
  m.analyser(m.cam, []);
  assert.equal(m.c('depasse').verdict, 'inconnu'); // une analyse muette ne prouve rien
  m.analyser(m.cam, [tcp(554)]);
  assert.equal(m.c('depasse').verdict, 'partiel');
  assert.match(m.c('depasse').detail, /1 appareil vérifié\. 2 appareils sans réponse/);
  m.analyser(m.tele, [tcp(8009)]);
  m.analyser(m.box, [tcp(80, WEB), tcp(443, 'TLS')]);
  assert.equal(m.c('depasse').verdict, 'bon');
  assert.equal(m.c('web').verdict, 'bon');
  m.analyser(m.cam, [tcp(23), tcp(80, WEB)]);
  assert.deepEqual(
    [m.c('depasse').verdict, m.c('depasse').preuves[0].id, m.c('web').verdict],
    ['mauvais', m.cam, 'mauvais'],
  );
  assert.equal(m.c('depasse', Date.now() + 8 * 864e5).verdict, 'inconnu');
});
test('box et caméras : la réponse de la sonde décide, le silence ne conclut pas', () => {
  const m = maison();
  assert.equal(m.c('upnp').verdict, 'inconnu');
  m.questions({ upnp: null, cameras: [] });
  assert.deepEqual([m.c('upnp').verdict, m.c('video').verdict], ['inconnu', 'inconnu']);
  m.questions({ upnp: 'Essai/1.0', cameras: [{ id: m.cam, port: 554, code: 401 }] });
  assert.deepEqual([m.c('upnp').verdict, m.c('video').verdict], ['mauvais', 'bon']);
  m.questions({ upnp: null, cameras: [{ id: m.cam, port: 554, code: 200 }] });
  assert.equal(m.c('video').verdict, 'mauvais');
  m.questions({ upnp: null, cameras: [{ id: m.cam, port: 554, code: 404 }] });
  assert.equal(m.c('video').verdict, 'inconnu');
  m.db.prepare('UPDATE lieu SET joignable = 0').run();
  m.questions({ upnp: 'x', cameras: [] });
  assert.equal(m.c('upnp').verdict, 'inconnu'); // maison coupée : pas retenu
});
test('aucun appareil personnel n’est nommé ni jugé, même avec accord', () => {
  const m = maison(),
    tel = inserer(m.db, { lieu: m.lieu, nom: 'Secret', type: 'tel', ip: '10.99.0.50', personnel: true });
  modifierAppareil(m.db, tel, { analysable: true });
  m.analyser(tel, [tcp(23)]);
  const tout = JSON.stringify(lireAudit(m.db, m.lieu));
  assert.ok(!tout.includes(tel) && !tout.includes('10.99.0.50'));
  assert.equal(m.c('depasse').verdict, 'inconnu');
  assert.equal(m.c('separation').verdict, 'mauvais');
  noter(m.db, {
    lieu: m.lieu,
    appareil: tel,
    type: 'Honeypot',
    vif: true,
    titre: `Honeypot touché par {${tel}}`,
    brut: '',
  });
  assert.equal(m.c('suspect').verdict, 'mauvais');
  assert.ok(!JSON.stringify(m.c('suspect')).includes(tel));
  modifierAppareil(m.db, tel, { nouveau: true });
  assert.match(m.c('inventaire').detail, /1 appareil à reconnaître\. Dont 1 personnel/);
  assert.ok(!JSON.stringify(m.c('inventaire')).includes(tel));
});
test('réponses : gardées six mois, retirables, et refusées si elles n’ont pas de sens', () => {
  const m = maison(),
    T = Date.now();
  assert.equal(m.c('q-wps').verdict, 'inconnu');
  repondre(m.db, m.lieu, 'q-wps', true, T);
  assert.equal(m.c('q-wps', T).verdict, 'bon');
  assert.equal(m.c('q-wps', T + 200 * 864e5).verdict, 'inconnu');
  repondre(m.db, m.lieu, 'q-wps', false, T);
  assert.equal(m.c('q-wps').verdict, 'mauvais');
  repondre(m.db, m.lieu, 'q-wps', null);
  assert.equal(m.c('q-wps').reponse, undefined);
  for (const [q, v] of [
    ['upnp', true],
    ['__proto__', true],
    ['q-wps', 'oui'],
  ] as const)
    assert.throws(() => repondre(m.db, m.lieu, q, v), /inconnue/);
  assert.throws(() => repondre(m.db, 'x', 'q-wps', true), /n’existe plus/);
});
test('la sonde : une question à la box, une à chaque caméra, sans mot de passe', async (ctx) => {
  const recu: string[] = [],
    udp = createSocket('udp4');
  udp.on('message', (d, de) => {
    recu.push(d.toString());
    if (recu.length === 2) udp.send(IGD, de.port, de.address);
  }); // la première se perd
  udp.bind(0, ici);
  await once(udp, 'listening');
  ctx.after(() => udp.close());
  assert.equal(await demanderUpnp(ici, udp.address().port, 1000), 'Essai/1.0 UPnP/1.1');
  assert.match(recu[0], /^M-SEARCH \* HTTP\/1\.1\r\n/);
  const muet = createSocket('udp4');
  muet.bind(0, ici);
  await once(muet, 'listening');
  ctx.after(() => muet.close());
  muet.on('message', (_, de) => muet.send('HTTP/1.1 200 OK\r\nST: une-lampe\r\n\r\n', de.port, de.address));
  assert.equal(await demanderUpnp(ici, muet.address().port, 200), null); // une autre sorte d'appareil ne compte pas
  const camera = async (reponse: string) => {
    const s = createServer((x) => {
      x.on('error', () => {});
      x.once('data', (d) => {
        recu.push(d.toString());
        x.write(reponse);
      });
    });
    s.listen(0, ici);
    await once(s, 'listening');
    ctx.after(() => s.close());
    return (s.address() as AddressInfo).port;
  };
  assert.equal(await demanderVideo(ici, await camera('RTSP/1.0 200 OK\r\n\r\n')), 200);
  assert.doesNotMatch(recu.at(-1)!, /authorization/i);
  assert.equal(await demanderVideo(ici, await camera('RTSP/1.0 401 Unauthorized\r\n')), 401);
  assert.equal(await demanderVideo(ici, await camera('bonjour\r\n'), 200), 0);
  const m = maison(),
    vus: string[] = [],
    r = await executerAudit(
      '10.99.0.1',
      AbortSignal.timeout(5000),
      lieux(m.db)[0],
      m.db,
      async (a) => {
        vus.push(a);
        return null;
      },
      async (a, p) => {
        vus.push(`${a}:${p}`);
        return p === 554 ? 401 : 0;
      },
    );
  assert.deepEqual(vus, ['10.99.0.1', '10.99.0.21:554', '10.99.0.21:8554']);
  assert.deepEqual(r.cameras, [{ id: m.cam, port: 554, code: 401 }]);
});
