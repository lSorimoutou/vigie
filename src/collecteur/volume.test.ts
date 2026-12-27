// Le volume, sur une fausse Livebox : un vrai serveur HTTP local, jamais la vraie box. Noms et adresses inventés.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as serveurTls } from 'node:https';
import type { AddressInfo } from 'node:net';
import { createServer as serveurTcp } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { lireAudit } from '../lib/audit.ts';
import {
  appareils,
  base,
  creerLieu,
  ecrireReglage,
  evenements,
  fusionner,
  inserer,
  lieux,
  modifierAppareil,
  ouvrir,
  retirerLieu,
} from '../lib/base.ts';
import { branchements, protections } from '../lib/box.ts';
import { enfermer, sortir } from '../lib/coffre.ts';
import { envoyerAlertes } from '../lib/courriel.ts';
import { etatComplet } from '../lib/etat.ts';
import { taille } from '../lib/regles.ts';
import {
  arreterLivebox,
  dernierReleve,
  lireLivebox,
  liveboxPublique,
  noterVolume,
  reglerLectures,
  reglerLivebox,
  volumes7j,
} from '../lib/volume.ts';
import { lireAllumage, lirePrise, lireReleves } from './boites/livebox.ts';
import { tourVolumes } from './box.ts';
import { mesurer } from './index.ts';

const MDP = 'secret-de-la-box',
  T0 = Date.parse('2026-03-10T10:00:00Z'),
  H = 36e5,
  S = (ms: number) => Math.floor(ms / 1000);
const CAM = '02:00:00:00:00:21',
  TELE = '02:00:00:00:00:12',
  TEL = '02:00:00:00:00:52',
  VIEUX = '02:00:00:00:00:99';
type Trafic = { Timestamp: unknown; Rx_Counter: unknown; Tx_Counter: unknown };

async function fausseBox(ctx: TestContext, tls?: { key: Buffer; cert: Buffer }) {
  const b = {
    mdp: MDP,
    connexions: 0,
    fermetures: 0,
    demandes: [] as string[],
    appels: new Set<string>(),
    traficDe: {} as Record<string, Trafic[]>,
    sansVolume: false,
    panne: false,
    coupe: false,
    info: { UpTime: 86_400 } as unknown,
    secu: {} as Record<string, unknown>,
    voix: undefined as unknown,
    usb: undefined as unknown,
    invite: undefined as unknown,
    pendant: (_mac: string) => {},
    url: (_ip: string) => '',
    hotes: [
      { Key: VIEUX, PhysAddress: VIEUX, IPAddress: '10.0.0.6', Active: false, Name: 'ancien' }, // même adresse, éteint depuis longtemps
      {
        Key: CAM,
        PhysAddress: CAM,
        IPv4Address: [{ Address: '10.0.0.6', Status: 'reachable' }],
        Active: true,
        Name: 'cam',
      },
      { Key: TELE, PhysAddress: TELE, IPAddress: '10.0.0.7', Active: true, Name: 'tele' },
      { Key: TEL, PhysAddress: TEL, IPAddress: '10.0.0.5', Active: true, Name: 'iPhone X' },
    ] as Record<string, unknown>[],
  };
  const s = (tls ? serveurTls.bind(null, tls) : createServer)(
    async (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => {
      let corps = '';
      for await (const m of req) corps += m;
      const d = JSON.parse(corps),
        p = d.parameters,
        repondre = (x: unknown, h = {}) =>
          res.writeHead(200, { 'content-type': 'application/json', ...h }).end(JSON.stringify(x));
      assert.equal(req.method, 'POST');
      assert.equal(req.url, '/ws');
      assert.equal(req.headers['content-type'], 'application/x-sah-ws-4-call+json');
      b.appels.add(`${d.service}.${d.method}`);
      if (b.panne) {
        res.writeHead(503).end('occupée');
        return;
      }
      if (d.method === 'createContext') {
        b.connexions++;
        assert.equal(req.headers.authorization, 'X-Sah-Login');
        if (b.coupe) {
          req.socket.destroy();
          return;
        }
        assert.equal(p.username, 'admin');
        return p.password === b.mdp
          ? repondre({ status: 0, data: { contextID: 'ctx/1' } }, { 'set-cookie': 'abc/sessid=xyz; path=/; HttpOnly' })
          : repondre({ status: null, errors: [{ error: 13 }] });
      }
      if (
        req.headers.authorization !== 'X-Sah ctx/1' ||
        req.headers['x-context'] !== 'ctx/1' ||
        req.headers.cookie !== 'abc/sessid=xyz'
      )
        return repondre({ errors: [{ error: 13, description: 'Permission denied' }] });
      if (d.method === 'releaseContext') {
        b.fermetures++;
        return repondre({ errors: [{ error: 13 }] });
      }
      if (d.method === 'getDevicesReadingInterval')
        return repondre(
          b.sansVolume ? { result: { status: null, errors: [{ error: 196618 }] } } : { result: { status: 30 } },
        );
      if (d.service === 'sysbus.DeviceInfo') {
        assert.equal(d.method, 'get');
        return b.info === 'coupe'
          ? req.socket.destroy()
          : b.info === 'refus'
            ? repondre({ status: null, errors: [{ error: 13 }] })
            : repondre({ status: b.info });
      }
      if (d.service === 'sysbus.Devices') {
        const r = p.expression === 'voice' ? b.voix : p.expression === 'usb' ? b.usb : b.hotes;
        return repondre(r === undefined ? { status: null, errors: [{ error: 196618 }] } : { status: r });
      }
      if (d.service === 'sysbus.NMC.Guest') {
        assert.equal(d.method, 'get');
        return repondre(
          b.invite === undefined ? { status: null, errors: [{ error: 196618 }] } : { status: { Enable: b.invite } },
        );
      }
      if (/Firewall|NeMo/.test(d.service))
        return repondre(
          d.method in b.secu ? { status: b.secu[d.method] } : { status: null, errors: [{ error: 196618 }] },
        );
      b.demandes.push(p.DeviceName);
      b.pendant(p.DeviceName);
      repondre({
        status: {
          [p.DeviceName]: {
            Traffic: (b.traficDe[p.DeviceName] ?? []).filter(
              (x) =>
                (x.Timestamp as number) >= p.BeginTrafficTimestamp && (x.Timestamp as number) <= p.EndTrafficTimestamp,
            ),
          },
        },
      });
    },
  ).listen(0, '127.0.0.1');
  await once(s, 'listening');
  ctx.after(() => {
    s.closeAllConnections();
    s.close();
  });
  b.url = () => `http${tls ? 's' : ''}://127.0.0.1:${(s.address() as AddressInfo).port}/ws`;
  return b;
}
function maison(db = ouvrir(':memory:')) {
  const id = creerLieu(db, 'Test', '10.0.0.0/28'),
    box = appareils(db, id).find((a) => a.type === 'box')!.id;
  const cam = inserer(db, { lieu: id, nom: 'Caméra', type: 'camera', ip: '10.0.0.6' }),
    tele = inserer(db, { lieu: id, nom: 'Télé', type: 'tele', ip: '10.0.0.7' }),
    tel = inserer(db, { lieu: id, nom: 'Tel', type: 'tel', ip: '10.0.0.5', personnel: true });
  return { db, id, box, cam, tele, tel };
}
const trafic = (ms: number, envoyeMo: number, recuMo = 0): Trafic => ({
  Timestamp: S(ms),
  Tx_Counter: envoyeMo * 8e6,
  Rx_Counter: recuMo * 8e6,
});
const court = (db: ReturnType<typeof ouvrir>, id: string) => {
  const l = liveboxPublique(db, id)!;
  return [l.etat, l.luA, l.erreur];
};
const jours = (db: ReturnType<typeof ouvrir>, id: string) =>
  (
    db.prepare('SELECT jour, envoye, recu FROM volume WHERE appareil = ? ORDER BY jour').all(id) as {
      jour: string;
      envoye: number;
      recu: number;
    }[]
  ).map((x) => [x.jour, x.envoye / 1e6, x.recu / 1e6]);

test('lecture : session, bits vers octets, sens, aucun double compte, minuit dans le fuseau', async (ctx) => {
  const b = await fausseBox(ctx),
    { db, id, cam, tele, tel } = maison();
  reglerLivebox(db, id, MDP, 'Etc/GMT+4', true); // UTC-4 : minuit tombe à 4 h UTC
  assert.equal(liveboxPublique(db, id)!.etat, 'essai');
  b.traficDe[CAM] = [trafic(T0 - 60_000, 50)]; // avant le premier essai : jamais compté
  await tourVolumes(db, T0, b.url);
  assert.deepEqual(court(db, id), ['active', T0, '']);
  assert.deepEqual(jours(db, cam), [['2026-03-10', 0, 0]]);
  b.traficDe[CAM].push(trafic(T0 + 60_000, 3, 1), trafic(T0 + 90_000, 2, 1));
  await tourVolumes(db, T0 + H / 2, b.url);
  assert.equal(b.connexions, 1); // une lecture par heure
  await tourVolumes(db, T0 + H, b.url);
  assert.deepEqual(jours(db, cam), [['2026-03-10', 5, 2]]);
  await tourVolumes(db, T0 + 2 * H, b.url);
  assert.deepEqual(jours(db, cam), [['2026-03-10', 5, 2]]);
  // Un long arrêt, puis minuit au milieu de la période rattrapée.
  const minuit = Date.parse('2026-03-11T04:00:00Z');
  b.traficDe[CAM].push(trafic(minuit - 30_000, 10), trafic(minuit, 20), trafic(minuit + 30_000, 1));
  await tourVolumes(db, minuit + H, b.url);
  assert.deepEqual(jours(db, cam), [
    ['2026-03-10', 15, 2],
    ['2026-03-11', 21, 0],
  ]);
  assert.deepEqual([...new Set(b.demandes)].sort(), [TELE, CAM].sort()); // ni le téléphone, ni la box, ni l'ancien appareil
  assert.deepEqual(jours(db, tel), []);
  assert.equal(volumes7j(db, minuit + H)[cam].at(-1)!.envoye, 21e6);
  assert.equal(volumes7j(db, minuit + H)[tele].at(-1)!.envoye, null);
  assert.equal(b.fermetures, b.connexions);
  assert.deepEqual([...b.appels].sort(), [
    'sah.Device.Information.createContext',
    'sah.Device.Information.releaseContext',
    'sysbus.DeviceInfo.get',
    'sysbus.Devices.get',
    'sysbus.Firewall.getDMZ',
    'sysbus.Firewall.getFirewallLevel',
    'sysbus.Firewall.getPinhole',
    'sysbus.Firewall.getPortForwarding',
    'sysbus.HomeLan.getDeviceResults',
    'sysbus.HomeLan.getDevicesReadingInterval',
    'sysbus.NMC.Guest.get',
    'sysbus.NeMo.Intf.lan.getMIBs',
  ]); // lecture seule
});
test('relevés douteux écartés', () => {
  const t = T0,
    ok = { Timestamp: S(t), Rx_Counter: 80, Tx_Counter: 8 };
  const l = [
    ok,
    { ...ok, Timestamp: S(t) + 9999 },
    { ...ok, Timestamp: 1.5 },
    { ...ok, Rx_Counter: -1 },
    { ...ok, Tx_Counter: null },
    { ...ok, Tx_Counter: '8' },
    { ...ok, Rx_Counter: 1e15 },
    null,
    'x',
  ];
  assert.deepEqual(lireReleves({ [CAM.toUpperCase()]: { Traffic: l } }, CAM, 30, t), [
    { t: S(t), envoye: 1, recu: 10 },
  ]);
  for (const x of [null, [], 'non', { [CAM]: null }, { [CAM]: { Traffic: {} } }])
    assert.deepEqual(lireReleves(x, CAM, 30, t), []);
});
test('mot de passe refusé : un seul essai, il est effacé, et on reprend avec le bon', async (ctx) => {
  const b = await fausseBox(ctx),
    { db, id } = maison();
  reglerLivebox(db, id, 'mauvais', 'UTC', true);
  for (let k = 0; k < 4; k++) await tourVolumes(db, T0 + k * H, b.url);
  assert.equal(b.connexions, 1);
  assert.equal(liveboxPublique(db, id)!.etat, 'arret');
  assert.match(liveboxPublique(db, id)!.erreur, /refusé/);
  assert.equal(lireLivebox(db, id)!.motDePasse, '');
  reglerLivebox(db, id, MDP, 'UTC', true);
  await tourVolumes(db, T0 + 5 * H, b.url);
  assert.equal(liveboxPublique(db, id)!.etat, 'active');
  assert.throws(() => reglerLivebox(db, id, '', 'UTC'), /mot de passe/);
});
test('box muette ou sans volume : nouvel essai une heure plus tard', async (ctx) => {
  const b = await fausseBox(ctx),
    { db, id } = maison(),
    etat = () => liveboxPublique(db, id)!;
  reglerLivebox(db, id, MDP, 'pas/un/fuseau', true);
  assert.equal(lireLivebox(db, id)!.fuseau, 'UTC');
  ctx.mock.method(console, 'error', () => {});
  await tourVolumes(db, T0, () => 'http://127.0.0.1:1/ws');
  assert.equal(etat().etat, 'erreur');
  assert.match(etat().erreur, /ne répond pas/);
  await tourVolumes(db, T0 + H / 2, b.url);
  assert.equal(b.connexions, 0);
  b.panne = true;
  await tourVolumes(db, T0 + H, b.url);
  assert.equal(etat().etat, 'erreur');
  b.panne = false;
  b.sansVolume = true;
  await tourVolumes(db, T0 + 2 * H, b.url);
  assert.match(etat().erreur, /ne donne pas le volume/);
  assert.equal(b.fermetures, 1);
  b.sansVolume = false;
  await tourVolumes(db, T0 + 3 * H, b.url);
  assert.deepEqual([etat().etat, etat().erreur], ['active', '']);
});
test('la box change d’adresse : le mot de passe ne part pas, il est effacé', async (ctx) => {
  const b = await fausseBox(ctx),
    { db, id, box } = maison();
  reglerLivebox(db, id, MDP, 'UTC', true);
  modifierAppareil(db, box, { ip: '10.0.0.2' });
  await tourVolumes(db, T0, b.url);
  assert.equal(b.connexions, 0);
  assert.equal(lireLivebox(db, id)!.motDePasse, '');
  assert.match(liveboxPublique(db, id)!.erreur, /adresse de la box a changé/);
});
test('un appareil personnel n’est jamais demandé, et tout s’efface s’il le devient', async (ctx) => {
  const b = await fausseBox(ctx),
    { db, id, cam, tele } = maison();
  reglerLivebox(db, id, MDP, 'UTC', true);
  await tourVolumes(db, T0, b.url);
  db.prepare(
    "INSERT INTO evenement (lieu, appareil, t, type, vif, titre, brut) VALUES (?, ?, 0, 'Volume', 1, 'x', 'x')",
  ).run(id, cam);
  modifierAppareil(db, cam, { type: 'tel' });
  assert.deepEqual(jours(db, cam), []);
  assert.equal(evenements(db).filter((e) => e.type === 'Volume').length, 0);
  b.demandes.length = 0;
  await tourVolumes(db, T0 + H, b.url);
  assert.deepEqual(b.demandes, [TELE]);
  // Il devient personnel pendant que la box répond : rien n'est écrit.
  b.traficDe[TELE] = [trafic(T0 + H + 60_000, 9)];
  b.pendant = () => modifierAppareil(db, tele, { personnel: true });
  await tourVolumes(db, T0 + 2 * H, b.url);
  assert.deepEqual(jours(db, tele), []);
  b.demandes.length = 0;
  await tourVolumes(db, T0 + 3 * H, b.url);
  assert.deepEqual(b.demandes, []);
});
test('une adresse IP passée à un téléphone ne fait pas lire le téléphone', async (ctx) => {
  const b = await fausseBox(ctx),
    { db, id, cam, tele } = maison(),
    [, hCam, hTele, hTel] = b.hotes;
  hTele.Active = false;
  hTel.IPAddress = '10.0.0.7'; // la télé n'a encore jamais été trouvée
  reglerLivebox(db, id, MDP, 'UTC', true);
  await tourVolumes(db, T0, b.url);
  assert.deepEqual(b.demandes, [CAM]);
  assert.equal(dernierReleve(db, tele), null);
  hCam.Active = false;
  hTel.IPAddress = '10.0.0.6';
  hTel.Name = ''; // la caméra, elle, est déjà connue par son adresse matérielle
  await tourVolumes(db, T0 + H, b.url);
  assert.deepEqual(b.demandes, [CAM, CAM]);
  const neuf = inserer(db, { lieu: id, nom: 'x', type: 'inconnu', ip: '10.0.0.9', nouveau: true });
  fusionner(db, neuf, cam); // changement voulu : on cherche de nouveau
  b.hotes.push({ Key: VIEUX, IPAddress: '10.0.0.9', Active: true, Name: 'cam' });
  await tourVolumes(db, T0 + 2 * H, b.url);
  assert.equal(b.demandes.at(-1), VIEUX);
});
test('alerte : 5 fois l’habitude, une seule par jour, un e-mail', async () => {
  const { db, id, cam } = maison(),
    J = 24 * H,
    a = { id: cam, lieu: id },
    alertes = () => evenements(db).filter((e) => e.type === 'Volume'),
    partis: string[] = [];
  ecrireReglage(db, 'courriel', JSON.stringify({ utilisateur: 'a@b.test', vers: 'a@b.test', fuseau: 'UTC' }));
  const jour = (k: number, mo: number, plus = 0) =>
    noterVolume(db, a, [{ t: S(T0 + k * J + plus), envoye: mo * 1e6, recu: 0 }], 'UTC', T0 + k * J + plus);
  noterVolume(db, a, [], 'UTC', T0 - 1000);
  jour(0, 9000);
  for (let k = 1; k <= 4; k++) jour(k, k === 2 ? 2000 : 300); // 4 jours complets, sans le premier : pas encore d'habitude
  jour(5, 1400);
  assert.equal(alertes().length, 0);
  jour(6, 1400);
  assert.equal(alertes().length, 0); // 5 fois 300 Mo ne sont pas dépassés
  jour(6, 200, H);
  assert.equal(alertes().length, 1);
  jour(6, 5000, 2 * H);
  assert.equal(alertes().length, 1);
  const e = alertes()[0];
  assert.ok(e.vif);
  assert.equal(e.titre, `{${cam}} : 1,6 Go envoyés en une journée`);
  assert.match(e.brut, /16 mars.*\nd’habitude, environ 300 Mo par jour/);
  await envoyerAlertes(db, async (_, m) => {
    partis.push(m.sujet);
  });
  assert.deepEqual(partis, ['Caméra : 1,6 Go envoyés en une journée']);
  assert.deepEqual(volumes7j(db, T0 + 6 * J), {}); // box jamais reliée : rien à montrer
  // Presque rien, multiplié par cent, reste presque rien.
  const autre = { id: inserer(db, { lieu: id, nom: 'Lampe', type: 'lampe' }), lieu: id };
  noterVolume(db, autre, [], 'UTC', T0 - 1000);
  for (let k = 0; k <= 7; k++)
    noterVolume(db, autre, [{ t: S(T0 + k * J), envoye: k === 7 ? 90e6 : 1e5, recu: 0 }], 'UTC', T0 + k * J);
  assert.equal(alertes().length, 1);
  assert.deepEqual(
    [taille(3.8e9), taille(304e6), taille(12.4e6), taille(2e5), taille(0)],
    ['3,8 Go', '300 Mo', '12 Mo', 'moins de 1 Mo', '0 Mo'],
  );
});
test('la box redémarre : une ligne datée du démarrage, sans alerte ; rien à la première lecture ni pour un écart d’horloge', async (ctx) => {
  const b = await fausseBox(ctx),
    { db, id, box } = maison(),
    vus = () => evenements(db).filter((e) => e.type === 'Connexion'),
    jourS = 86_400;
  ecrireReglage(db, 'courriel', JSON.stringify({ utilisateur: 'a@b.test', vers: 'a@b.test', fuseau: 'UTC' }));
  reglerLivebox(db, id, MDP, 'UTC', true);
  b.info = { UpTime: jourS };
  await tourVolumes(db, T0, b.url);
  assert.equal(vus().length, 0); // un repère, pas un redémarrage
  assert.ok(Math.abs(lireLivebox(db, id)!.demarrage! - (T0 - 864e5)) < 60_000);
  b.info = { UpTime: jourS + 3600 - 240 };
  await tourVolumes(db, T0 + H, b.url);
  assert.equal(vus().length, 0); // 4 minutes d'écart
  b.info = { UpTime: 1800 };
  await tourVolumes(db, T0 + 2 * H, b.url);
  assert.equal(vus().length, 1);
  const e = vus()[0];
  assert.deepEqual([e.titre, e.vif, e.appareil], [`{${box}} a redémarré`, false, box]);
  assert.ok(Math.abs(e.t - (T0 + 1.5 * H)) < 60_000);
  b.info = { UpTime: 1800 + 3600 };
  await tourVolumes(db, T0 + 3 * H, b.url);
  assert.equal(vus().length, 1); // une seule fois
  await envoyerAlertes(db, async () => {
    assert.fail('aucun e-mail pour un redémarrage');
  });
  // Le réglage change pendant la lecture : rien ne s'écrit dans le nouveau.
  b.info = { UpTime: 10 };
  b.pendant = () => reglerLivebox(db, id, 'autre', 'UTC', true);
  await tourVolumes(db, T0 + 4 * H, b.url);
  assert.equal(vus().length, 1);
  assert.equal(lireLivebox(db, id)!.demarrage, undefined);
});
test('une réponse bizarre sur l’allumage n’empêche pas le volume, et un volume absent n’empêche pas l’allumage', async (ctx) => {
  const b = await fausseBox(ctx),
    { db, id, cam } = maison();
  reglerLivebox(db, id, MDP, 'UTC', true);
  let k = 0;
  for (const info of [
    null,
    'refus',
    'coupe',
    {},
    [],
    { UpTime: '3600' },
    { UpTime: -5 },
    { UpTime: 1e12 },
    { UpTime: null },
  ]) {
    b.info = info;
    b.traficDe[CAM] = [trafic(T0 + k * H - 60_000, 1)];
    await tourVolumes(db, T0 + k * H, b.url);
    assert.deepEqual(court(db, id), ['active', T0 + k * H, ''], JSON.stringify(info));
    assert.equal(lireLivebox(db, id)!.demarrage, undefined);
    assert.equal(
      volumes7j(db, T0 + k * H)[cam].reduce((s, j) => s + (j.envoye ?? 0), 0),
      k * 1e6,
    );
    k++;
  }
  assert.equal(b.fermetures, b.connexions);
  assert.equal(lireAllumage({ UpTime: 0 }), 0);
  b.info = { UpTime: 60 };
  b.sansVolume = true;
  await tourVolumes(db, T0 + k * H, b.url);
  assert.ok(lireLivebox(db, id)!.demarrage);
  assert.match(liveboxPublique(db, id)!.erreur, /ne donne pas le volume/);
});
test('un lieu vu par un agent : le mot de passe de la box n’est ni accepté, ni envoyé', async (ctx) => {
  const b = await fausseBox(ctx),
    db = ouvrir(':memory:'),
    id = creerLieu(db, 'Sur place', '10.0.0.0/28', 'agent');
  assert.throws(() => reglerLivebox(db, id, MDP, 'UTC', true), /directement/);
  db.prepare('UPDATE lieu SET livebox = ? WHERE id = ?').run(
    JSON.stringify({ ip: '10.0.0.1', motDePasse: MDP, fuseau: 'UTC', prochain: 0, luA: null, erreur: '' }),
    id,
  );
  await tourVolumes(db, T0, b.url);
  assert.equal(b.connexions, 0);
});
test('mise à niveau depuis la version 3, mot de passe absent de l’état, tout part avec le lieu', () => {
  const dossier = mkdtempSync(join(tmpdir(), 'vigie-')),
    f = join(dossier, 'vigie.db'),
    v3 = ouvrir(f),
    m = maison(v3);
  v3.exec(
    'DROP INDEX evenement_statut; ALTER TABLE evenement DROP COLUMN statut; ALTER TABLE evenement DROP COLUMN suivi; ALTER TABLE evenement DROP COLUMN niveau; ALTER TABLE evenement DROP COLUMN fait; ALTER TABLE evenement DROP COLUMN regle; ALTER TABLE evenement DROP COLUMN n; ALTER TABLE appareil DROP COLUMN annonces; DROP TABLE regle; DROP TABLE volume; ALTER TABLE lieu DROP COLUMN livebox; ALTER TABLE lieu DROP COLUMN audit; ALTER TABLE lieu DROP COLUMN acces; ALTER TABLE lieu DROP COLUMN site; ALTER TABLE appareil DROP COLUMN mac; ALTER TABLE appareil DROP COLUMN analysable; ALTER TABLE appareil DROP COLUMN autorise; ALTER TABLE appareil DROP COLUMN muet; ALTER TABLE tache DROP COLUMN fond; PRAGMA user_version = 3',
  );
  v3.close();
  process.env.DATA_DIR = dossier;
  const db = base();
  assert.equal(appareils(db, m.id).length, 5);
  assert.equal(etatComplet().lieux[0].livebox, null);
  reglerLivebox(db, m.id, MDP, 'UTC', true);
  noterVolume(db, { id: m.cam, lieu: m.id }, [], 'UTC');
  const e = etatComplet();
  assert.equal(e.lieux[0].livebox!.etat, 'essai');
  assert.equal(e.volumes[m.cam].length, 7);
  assert.ok(!JSON.stringify(e).includes(MDP));
  arreterLivebox(db, m.id);
  assert.equal(lireLivebox(db, m.id)!.motDePasse, '');
  assert.equal(liveboxPublique(db, m.id)!.etat, 'arret');
  retirerLieu(db, m.id);
  assert.equal((db.prepare('SELECT count(*) AS n FROM volume').get() as { n: number }).n, 0);
});

// ---- Les appareils qui ignorent les tests de Vigie ----
const MUET = '02:00:00:00:00:31',
  M10 = 10 * 60_000;
const sourd =
  (ouverts: Record<string, number[]> = {}) =>
  () => {
    const non = { repond: false, latence: null };
    return {
      joindre: async (ip: string) => (['10.0.0.1', '10.0.0.7'].includes(ip) ? { repond: true, latence: 5 } : non),
      ping: async () => non,
      qualite: async () => null,
      port: async () => non,
      portsOuverts: async (ip: string) => ouverts[ip] ?? [],
      nomDonneParLaBox: async () => '',
    };
  };
async function avecMuet(ctx: TestContext) {
  const b = await fausseBox(ctx),
    m = maison(),
    { db, id } = m;
  db.prepare('UPDATE lieu SET inventorie = 1').run();
  b.hotes.push({ Key: MUET, IPAddress: '10.0.0.9', Active: true, Name: 'Sonnette Ü' });
  reglerLivebox(db, id, MDP, 'UTC', true);
  const hote = b.hotes.at(-1)!,
    lui = () => appareils(db, id).find((a) => a.nomReseau === 'sonnette')!,
    tour = (t: number, s = sourd()) => tourVolumes(db, t, b.url, s);
  const journal = (type: string) => evenements(db).filter((e) => e.type === type && e.appareil === lui().id).length;
  return { ...m, b, hote, lui, tour, journal };
}
test('muet : trouvé par la liste de la box, suivi toutes les 10 minutes, panne après trois absences, puis retour', async (ctx) => {
  const { db, id, b, hote, lui, tour, journal } = await avecMuet(ctx),
    T = Date.now();
  await tour(T);
  assert.deepEqual(
    [lui().ip, lui().type, lui().muet, lui().nouveau, lui().etat],
    ['10.0.0.9', 'inconnu', true, true, 'ligne'],
  );
  assert.equal(journal('Nouvel appareil'), 1);
  assert.equal(appareils(db, id).length, 6); // ni le téléphone ni les objets connus en double
  modifierAppareil(db, lui().id, { type: 'camera', nouveau: false });
  const lieu = () => lieux(db).find((l) => l.id === id)!;
  for (let i = 0; i < 5; i++) await mesurer(db, lieu(), sourd()());
  assert.equal(lui().etat, 'ligne'); // son silence au ping ne compte pas
  hote.Active = false;
  const lus = b.demandes.length;
  await tour(T + M10 / 2);
  assert.equal(b.connexions, 1);
  await tour(T + M10);
  await tour(T + 2 * M10);
  assert.equal(lui().etat, 'ligne');
  assert.equal(journal('Panne'), 0);
  await tour(T + 3 * M10);
  assert.deepEqual([lui().etat, lui().echecs, journal('Panne')], ['panne', 30, 1]);
  assert.equal(b.demandes.length, lus); // le volume, lui, reste lu une fois par heure
  hote.Active = true;
  await tour(T + 4 * M10);
  assert.equal(lui().etat, 'ligne');
  assert.equal(journal('Retour'), 1);
  await tour(T + 5 * M10);
  await tour(T + 6 * M10);
  assert.ok(b.demandes.length > lus);
  assert.equal(liveboxPublique(db, id)!.luA, T + 6 * M10);
  assert.equal(b.fermetures, b.connexions);
  arreterLivebox(db, id);
  await mesurer(db, lieu(), sourd()());
  assert.equal(lui().etat, 'silencieux'); // plus personne pour le dire : on ne prétend rien
});
test('muet : change d’adresse sans changer de fiche, une liste vide ne crie pas à la panne, un appareil personnel ne laisse rien', async (ctx) => {
  const { db, id, b, hote, lui, tour, journal } = await avecMuet(ctx),
    T = Date.now();
  await tour(T);
  const fiche = lui().id;
  hote.IPAddress = '10.0.0.11';
  await tour(T + M10);
  assert.deepEqual([lui().id, lui().ip], [fiche, '10.0.0.11']); // pas encore reconnue : son nom suffit
  modifierAppareil(db, fiche, { type: 'camera', nouveau: false });
  await tour(T + H);
  hote.Name = 'autre nom';
  const change = () =>
    evenements(db)
      .filter((e) => e.type === 'Changement')
      .map((e) => e.brut.split('\n')[1]);
  assert.match(change()[0], /même nom/);
  hote.IPAddress = '10.0.0.10';
  await tour(T + H + M10);
  assert.deepEqual([lui().id, lui().ip, lui().etat], [fiche, '10.0.0.10', 'ligne']);
  assert.match(change()[0], /même adresse MAC/);
  assert.equal(appareils(db, id).length, 6);
  const tous = b.hotes;
  b.hotes = [];
  for (let k = 2; k < 6; k++) await tour(T + k * H);
  assert.equal(journal('Panne'), 0);
  b.hotes = tous;
  hote.Active = false;
  modifierAppareil(db, fiche, { type: 'tel' });
  for (let k = 6; k < 10; k++) await tour(T + k * H);
  assert.equal(journal('Panne') + journal('Retour'), 0);
});
test('la liste de la box est vérifiée : adresses étrangères ou mal écrites ignorées, services devinés, lieu coupé laissé figé', async (ctx) => {
  const { db, id, b, hote, lui, tour } = await avecMuet(ctx),
    T = Date.now(),
    n = b.hotes.length;
  for (const [i, ip] of ['8.8.8.8', '10.0.0.011', '10.0.0.0', 7, null, '10.0.0.12'].entries())
    b.hotes.push({ Key: `02:00:00:00:01:0${i}`, IPAddress: ip, Active: true, Name: i === 5 ? '' : `faux-${i}` });
  await tour(T, sourd({ '10.0.0.12': [6444] }));
  assert.equal(b.hotes.length, n + 6);
  assert.equal(appareils(db, id).length, 7);
  const clim = appareils(db, id).find((a) => a.ip === '10.0.0.12')!;
  assert.deepEqual([clim.type, clim.muet], ['clim', false]);
  modifierAppareil(db, lui().id, { type: 'camera', nouveau: false });
  db.prepare('UPDATE lieu SET joignable = 0, echecs = 9').run();
  hote.Active = false;
  for (let k = 1; k < 5; k++) await tour(T + k * M10);
  assert.equal(lui().etat, 'ligne');
  assert.equal(lieux(db)[0].joignable, false);
});

// ---- La sécurité du réglage, et les protections de la box ----
const certificat = () => {
  const d = mkdtempSync(join(tmpdir(), 'vigie-box-')),
    [k, c] = [join(d, 'k'), join(d, 'c')];
  execFileSync(
    'openssl',
    ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=box', '-keyout', k, '-out', c],
    { stdio: 'ignore' },
  );
  return { key: readFileSync(k), cert: readFileSync(c) };
};
test('chiffré d’abord : certificat retenu, une autre box ne reçoit rien, et jamais de retour au clair', async (ctx) => {
  const b = await fausseBox(ctx, certificat()),
    intrus = await fausseBox(ctx, certificat()),
    claire = await fausseBox(ctx),
    { db, id } = maison(),
    etat = () => liveboxPublique(db, id)!;
  reglerLivebox(db, id, MDP, 'UTC');
  await tourVolumes(db, T0, () => [b.url(''), claire.url('')]);
  assert.deepEqual([etat().etat, etat().chiffree, b.connexions, claire.connexions], ['active', true, 1, 0]);
  // La box ne répond plus en chiffré : on attend, sans passer en clair, même si l'accord avait été donné.
  db.prepare("UPDATE lieu SET livebox = json_set(livebox, '$.clair', json('true'))").run();
  ctx.mock.method(console, 'error', () => {});
  await tourVolumes(db, T0 + H, () => ['https://127.0.0.1:1/ws', claire.url('')]);
  assert.deepEqual([etat().etat, claire.appels.size], ['erreur', 0]);
  await tourVolumes(db, T0 + 2 * H, () => [intrus.url(''), claire.url('')]);
  assert.deepEqual([intrus.connexions, intrus.appels.size, lireLivebox(db, id)!.motDePasse], [0, 0, '']);
  assert.match(etat().erreur, /certificat/);
  assert.ok(evenements(db).some((e) => e.type === 'Sécurité' && e.vif && /certificat/.test(e.titre)));
});
test('sans connexion chiffrée : rien ne part sans accord, puis le clair est possible', async (ctx) => {
  const b = await fausseBox(ctx),
    { db, id } = maison();
  reglerLivebox(db, id, MDP, 'UTC');
  await tourVolumes(db, T0, () => ['https://127.0.0.1:1/ws', b.url('')]);
  assert.equal(b.connexions, 0);
  assert.deepEqual([liveboxPublique(db, id)!.etat, liveboxPublique(db, id)!.demanderClair], ['arret', true]);
  reglerLivebox(db, id, MDP, 'UTC', true);
  await tourVolumes(db, T0, () => ['https://127.0.0.1:1/ws', b.url('')]);
  assert.deepEqual([liveboxPublique(db, id)!.etat, liveboxPublique(db, id)!.chiffree], ['active', false]);
});
test('le coffre : illisible dans la base, relu par la même clé, refusé avec une autre ou s’il est modifié', async (ctx) => {
  ctx.after(() => {
    delete process.env.VIGIE_CLE;
  });
  process.env.VIGIE_CLE = 'a'.repeat(64);
  const b = await fausseBox(ctx),
    { db, id } = maison();
  reglerLivebox(db, id, MDP, 'UTC', true);
  const garde = lireLivebox(db, id)!.motDePasse;
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM lieu').all()).includes(MDP));
  assert.equal(sortir(garde), MDP);
  assert.notEqual(enfermer(MDP), garde);
  assert.equal(liveboxPublique(db, id)!.enferme, true);
  assert.equal(sortir(`${garde.slice(0, -4)}AAAA`), null);
  assert.equal(sortir('ancien, en clair'), 'ancien, en clair');
  await tourVolumes(db, T0, b.url);
  assert.equal(liveboxPublique(db, id)!.etat, 'active');
  process.env.VIGIE_CLE = 'b'.repeat(64);
  await tourVolumes(db, T0 + H, b.url);
  assert.equal(b.connexions, 1);
  assert.match(liveboxPublique(db, id)!.erreur, /clé du serveur/);
  assert.equal(lireLivebox(db, id)!.motDePasse, '');
});
const CLE_WIFI = `${MDP.slice(0, 8)}SUITE-SECRETE`,
  vap = (mode: string, wps: boolean, plus = {}) => ({
    VAPStatus: 'Up',
    WPS: { Enable: wps },
    Security: { ModeEnabled: mode, KeyPassPhrase: CLE_WIFI },
    ...plus,
  });
test('protections : lues, jugées dans l’audit, et la clé du Wi-Fi n’est gardée nulle part', async (ctx) => {
  const b = await fausseBox(ctx),
    { db, id, cam, box } = maison(),
    c = (q: string) => lireAudit(db, id, T0 + 1).constats.find((x) => x.id === q)!;
  assert.deepEqual([c('expose').verdict, c('parefeu').verdict, c('q-wps').par], ['inconnu', 'inconnu', 'toi']);
  assert.match(c('expose').detail, /Relie-la/);
  b.secu = {
    getFirewallLevel: 'Medium',
    getPortForwarding: {},
    getPinhole: {},
    getDMZ: {},
    getMIBs: { wlanvap: { a: vap('WPA2-Personal', false), b: vap('None', true, { VAPStatus: 'Down' }) } },
  };
  b.info = { UpTime: 9, SoftwareVersion: 'SG1', ProductClass: 'Livebox X' };
  reglerLivebox(db, id, 'autre-que-usine', 'UTC', true);
  b.mdp = 'autre-que-usine';
  await tourVolumes(db, T0, b.url);
  assert.deepEqual(
    ['expose', 'parefeu', 'q-wps', 'q-wpa', 'q-box'].map((q) => c(q).verdict),
    ['bon', 'bon', 'bon', 'bon', 'inconnu'],
  );
  assert.equal(c('q-wps').par, 'box');
  assert.equal(evenements(db).length, 0);
  // Une caméra ouvre un port, le DMZ vise un téléphone, WPS revient, le pare-feu baisse.
  b.secu = {
    getFirewallLevel: 'Low',
    getPortForwarding: {
      r1: {
        Id: 'r1',
        Origin: 'upnp',
        Enable: true,
        Description: 'STB Remote PVR rule',
        Protocol: '6',
        ExternalPort: '8080',
        InternalPort: '80',
        DestinationIPAddress: '10.0.0.6',
      },
      r2: { Enable: false, DestinationIPAddress: '10.0.0.7' },
    },
    getDMZ: { webui: { Enable: true, DestinationIPAddress: '10.0.0.5' } },
    getMIBs: { wlanvap: { a: vap('WPA-WPA2-Personal', true) } },
  };
  b.info = { UpTime: 9, SoftwareVersion: 'SG2' };
  await tourVolumes(db, T0 + H, b.url);
  const p = protections(db, id, T0 + H)!;
  assert.deepEqual(
    p.ouvertures.map((o) => [o.appareil, o.qui, o.quoi]),
    [
      [null, 'Un appareil personnel', 'tous les ports (DMZ)'],
      [cam, '', 'port 8080, TCP, vers son port 80'],
    ],
  );
  assert.deepEqual(p.manque, ['les ouvertures IPv6']);
  assert.deepEqual(
    ['expose', 'parefeu', 'q-wps', 'q-wpa'].map((q) => c(q).verdict),
    ['mauvais', 'mauvais', 'mauvais', 'mauvais'],
  );
  const titres = () =>
    evenements(db)
      .filter((e) => e.type === 'Sécurité' || e.type === 'Mise à jour')
      .map((e) => e.titre)
      .sort();
  assert.deepEqual(
    titres(),
    [
      `La box laisse entrer Internet vers un appareil personnel`,
      `La box laisse entrer Internet vers {${cam}}`,
      `Le pare-feu de {${box}} a changé`,
      `{${box}} a un nouveau logiciel`,
    ].sort(),
  );
  // Le nom d'une règle est expliqué, sans être pris pour une preuve.
  const { brut } = evenements(db).find((e) => e.titre.endsWith(`{${cam}}`) && e.type === 'Sécurité')!;
  assert.match(brut, /nom de la règle : STB Remote PVR rule\nd’habitude.*Orange.*vérifie que c’est bien lui/);
  assert.match(p.ouvertures[1].cause, /règle «\u00a0STB Remote PVR rule\u00a0»/);
  await tourVolumes(db, T0 + 2 * H, b.url);
  assert.equal(titres().length, 4); // une seule fois
  const tout = JSON.stringify([
    db.prepare('SELECT * FROM lieu').all(),
    db.prepare('SELECT * FROM evenement').all(),
    lireAudit(db, id),
  ]);
  assert.ok(!tout.includes('SUITE-SECRETE'));
  assert.ok(!JSON.stringify(protections(db, id, T0 + 2 * H)).includes('SUITE-SECRETE'));
  // Une box qui ne répond plus que pour le DMZ, vers une adresse jamais vue : une alerte, pas une par heure.
  b.secu = { getDMZ: { DestinationIPAddress: '10.0.0.9' } };
  await tourVolumes(db, T0 + 2.5 * H + H, b.url);
  await tourVolumes(db, T0 + 4.5 * H, b.url);
  assert.equal(titres().length, 5);
  reglerLectures(db, id, 'secu', false);
  assert.equal(lireLivebox(db, id)!.secu, undefined);
  assert.equal(c('expose').verdict, 'inconnu');
  b.appels.clear();
  await tourVolumes(db, T0 + 6 * H, b.url);
  assert.ok(![...b.appels].some((x) => /Firewall|NeMo/.test(x)));
  reglerLectures(db, id, 'volume', false);
  reglerLectures(db, id, 'secu', true);
  b.appels.clear();
  await tourVolumes(db, T0 + 6 * H + 1, b.url);
  assert.ok(b.appels.has('sysbus.Firewall.getDMZ') && !b.appels.has('sysbus.HomeLan.getDeviceResults'));
  assert.equal(titres().length, 5);
  assert.throws(() => reglerLectures(db, id, '__proto__', true), /incomplète/);
});
test('protections : mot de passe d’usine repéré, réponses bizarres sans conclusion', async (ctx) => {
  const b = await fausseBox(ctx),
    { db, id } = maison(),
    c = (q: string) => lireAudit(db, id, T0 + 1).constats.find((x) => x.id === q)!;
  b.mdp = CLE_WIFI.slice(0, 8);
  b.secu = {
    getFirewallLevel: 7,
    getPortForwarding: null,
    getPinhole: 'non',
    getDMZ: 3,
    getMIBs: { wlanvap: { a: vap('Futur-9', false), b: null } },
  };
  reglerLivebox(db, id, b.mdp, 'UTC', true);
  await tourVolumes(db, T0, b.url);
  assert.equal(liveboxPublique(db, id)!.etat, 'active');
  assert.deepEqual(
    ['q-box', 'expose', 'q-wpa', 'parefeu'].map((q) => c(q).verdict),
    ['mauvais', 'inconnu', 'inconnu', 'inconnu'],
  );
  assert.equal(c('q-wpa').par, 'toi');
  b.secu = {};
  await tourVolumes(db, T0 + H, b.url);
  assert.equal(c('q-box').verdict, 'inconnu');
  assert.equal(evenements(db).filter((e) => e.type !== 'Connexion').length, 0); // le redémarrage, lui, est inventé par la fausse box
});

// ---- Une box hostile ----
test('fausse box dès le premier jour : son certificat est retenu même si elle coupe après le mot de passe', async (ctx) => {
  const faux = await fausseBox(ctx, certificat()),
    autre = await fausseBox(ctx, certificat()),
    { db, id } = maison();
  ctx.mock.method(console, 'error', () => {});
  const u = faux.url('');
  reglerLivebox(db, id, MDP, 'UTC');
  faux.coupe = true;
  await tourVolumes(db, T0, () => [u]);
  assert.equal(faux.connexions, 1);
  assert.equal(liveboxPublique(db, id)!.etat, 'erreur');
  await tourVolumes(db, T0 + H, () => [autre.url('')]);
  assert.equal(autre.connexions, 0);
  assert.match(liveboxPublique(db, id)!.erreur, /certificat/);
});
test('réponse 101, nom interminable, liste énorme : la lecture se termine et vite', async (ctx) => {
  const { db, id } = maison();
  ctx.mock.method(console, 'error', () => {});
  const s = serveurTcp((c) => {
    c.on('error', () => {});
    c.once('data', () => c.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: x\r\n\r\n'));
  }).listen(0, '127.0.0.1');
  await once(s, 'listening');
  ctx.after(() => s.close());
  reglerLivebox(db, id, MDP, 'UTC', true);
  await tourVolumes(db, T0, () => `http://127.0.0.1:${(s.address() as AddressInfo).port}/ws`);
  assert.equal(liveboxPublique(db, id)!.etat, 'erreur');
  const b = await fausseBox(ctx);
  db.prepare('UPDATE lieu SET inventorie = 1').run();
  b.hotes.push({ Key: MUET, IPAddress: '10.0.0.9', Active: true, Name: `a${'-'.repeat(300_000)}a` });
  for (let i = 0; i < 20_000; i++) b.hotes.push({ Key: CAM, IPAddress: '10.0.0.6', Active: false });
  const debut = performance.now();
  await tourVolumes(db, T0 + H, b.url, sourd());
  assert.ok(performance.now() - debut < 2000);
  assert.equal(liveboxPublique(db, id)!.etat, 'active');
});
test('ouvertures en masse : une alerte, pas des centaines ; une règle vers un téléphone ne dit pas son nom ; « __proto__ » n’est qu’un mot', async (ctx) => {
  const b = await fausseBox(ctx),
    { db, id } = maison(),
    secu = () => evenements(db).filter((e) => e.type === 'Sécurité');
  const regles = (n: number, de = 0) =>
    Object.fromEntries(
      Array.from({ length: n }, (_, i) => [
        `r${i}`,
        {
          Enable: true,
          ExternalPort: String(de + i),
          InternalPort: '80',
          Protocol: 'constructor',
          DestinationIPAddress: '10.0.0.6',
        },
      ]),
    );
  b.secu = { getPortForwarding: {}, getFirewallLevel: '__proto__' };
  reglerLivebox(db, id, MDP, 'UTC', true);
  await tourVolumes(db, T0, b.url);
  assert.equal(protections(db, id, T0)!.niveau, '__proto__');
  b.secu.getPortForwarding = regles(400);
  await tourVolumes(db, T0 + H, b.url);
  await tourVolumes(db, T0 + 2 * H, b.url);
  assert.equal(secu().length, 1);
  b.secu.getPortForwarding = regles(400, 1000);
  await tourVolumes(db, T0 + 3 * H, b.url);
  assert.equal(secu().length, 2);
  assert.ok(!JSON.stringify(protections(db, id, T0 + 3 * H)).includes('native code'));
  b.secu.getPortForwarding = {
    a: { Enable: true, Description: 'Telephone de Marie', ExternalPort: '9', DestinationIPAddress: '10.0.0.5' },
  };
  await tourVolumes(db, T0 + 4 * H, b.url);
  assert.equal(secu().length, 3);
  assert.ok(!JSON.stringify([secu(), db.prepare('SELECT * FROM lieu').all()]).includes('Marie'));
});
test('les mots de passe déjà notés en clair sont enfermés au démarrage', (ctx) => {
  ctx.after(() => {
    delete process.env.VIGIE_CLE;
  });
  const f = join(mkdtempSync(join(tmpdir(), 'vigie-')), 'vigie.db'),
    avant = ouvrir(f),
    { id } = maison(avant);
  reglerLivebox(avant, id, MDP, 'UTC');
  ecrireReglage(avant, 'courriel', JSON.stringify({ motDePasse: 'mdp-courriel', vers: 'a@b.test' }));
  avant.close();
  process.env.VIGIE_CLE = 'c'.repeat(64);
  const db = ouvrir(f),
    brut = JSON.stringify([db.prepare('SELECT * FROM lieu').all(), db.prepare('SELECT * FROM reglage').all()]);
  assert.ok(!brut.includes(MDP) && !brut.includes('mdp-courriel'));
  assert.equal(sortir(lireLivebox(db, id)!.motDePasse), MDP);
  db.close();
});

// ---- Les branchements ----
test('la prise se lit dans les étiquettes et l’interface', () => {
  const p = (Tags: unknown, InterfaceName: unknown, OperatingFrequencyBand?: unknown) =>
    lirePrise({ Tags, InterfaceName, OperatingFrequencyBand });
  assert.deepEqual(p('lan edev wifi events', 'vap5g0priv0', '5GHz'), { ou: 'wifi', detail: '5 GHz' });
  assert.deepEqual(p('lan wifi', 'wl0', '2.4GHz'), { ou: 'wifi', detail: '2,4 GHz' });
  assert.deepEqual(p('lan edev eth', 'ETH2'), { ou: 'cable', detail: '' });
  assert.deepEqual(p('lan wifi', 'ETH0', '5GHz'), { ou: 'wifi', detail: 'répéteur' });
  assert.deepEqual(p('lan eth', 'vap5g0priv0'), { ou: 'cable', detail: 'répéteur' });
  for (const i of ['wlguest2', 'vap2g0guest0']) assert.equal(p('lan wifi', i, '5GHz')?.ou, 'invite');
  for (const x of [undefined, 7, {}, '__proto__']) assert.equal(p(x, x, x), null);
});
test('branchements : appareils, invités, téléphones et USB ; ni numéro, ni prise vide, ni historique', async (ctx) => {
  const b = await fausseBox(ctx),
    { db, id, cam, tele } = maison(),
    lu = (t: number) => branchements(db, id, t);
  const [, hCam, hTele] = b.hotes;
  Object.assign(hCam, { Tags: 'lan wifi', InterfaceName: 'vap2g0priv', OperatingFrequencyBand: '2.4GHz' });
  Object.assign(hTele, { Tags: 'lan eth', InterfaceName: 'ETH1' });
  b.hotes.push(
    {
      Key: MUET,
      IPAddress: '192.0.2.4',
      Active: true,
      Name: 'Tel de Marie',
      Tags: 'lan wifi',
      InterfaceName: 'wlguest5',
    },
    {
      Key: '02:00:00:00:00:98',
      IPAddress: '192.0.2.5',
      Active: false,
      Name: 'Parti',
      Tags: 'lan wifi',
      InterfaceName: 'wlguest5',
    },
  );
  b.invite = true;
  b.voix = [
    { Name: 'DECT', Tags: 'voice interface dect physical', Active: true },
    { Name: 'FXS1', Tags: 'voice handset physical', Active: true, DirectoryNumber: '0590123456' },
    { Name: 'Cuisine', Tags: 'voice handset dect physical', Active: true },
  ];
  b.usb = [
    { Name: 'Port1', Tags: 'self usb port interface sysbus', Active: true },
    { Name: 'Cle', Tags: 'usb storage', Active: true },
  ];
  reglerLivebox(db, id, MDP, 'UTC', true);
  const nb = appareils(db, id).length;
  await tourVolumes(db, T0, b.url);
  const x = lu(T0)!;
  assert.deepEqual(
    [x.de[cam], x.de[tele]],
    [
      { ou: 'wifi', detail: '2,4 GHz' },
      { ou: 'cable', detail: '' },
    ],
  );
  assert.deepEqual(
    x.invites.map((i) => i.nom),
    ['Tel de Marie'],
  );
  assert.equal(x.inviteOuvert, true);
  assert.equal(appareils(db, id).length, nb); // un invité n'a pas de fiche
  assert.deepEqual(x.tel, [
    { nom: 'Prise téléphone 1', detail: 'Sur la box' },
    { nom: 'Cuisine', detail: 'Sans fil' },
  ]);
  assert.deepEqual(
    x.usb?.map((u) => u.nom),
    ['Cle'],
  );
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM lieu').all()).includes('0590123456'));
  // L'invité s'en va, la télé s'éteint, la box ne répond plus pour le reste.
  b.hotes.splice(
    b.hotes.findIndex((h) => h.Key === MUET),
    1,
  );
  b.hotes.splice(b.hotes.indexOf(hTele), 1);
  b.voix = b.usb = b.invite = undefined;
  await tourVolumes(db, T0 + H, b.url);
  const y = lu(T0 + H)!;
  assert.deepEqual(y.invites, []);
  assert.equal(y.inviteOuvert, null);
  assert.ok(!('tel' in y) && !('usb' in y));
  assert.equal(y.de[tele].ou, 'cable');
  assert.ok(!JSON.stringify([db.prepare('SELECT * FROM lieu').all(), evenements(db)]).includes('Marie'));
  assert.equal(lu(T0 + 26 * H), null);
  // Coupé : effacé, et la box n'est plus interrogée là-dessus. Délié : effacé aussi.
  reglerLectures(db, id, 'branche', false);
  assert.equal(lireLivebox(db, id)!.branche, undefined);
  b.appels.clear();
  await tourVolumes(db, T0 + 2 * H, b.url);
  assert.ok(!b.appels.has('sysbus.NMC.Guest.get'));
  assert.equal(lu(T0 + 2 * H), null);
  reglerLectures(db, id, 'branche', true);
  await tourVolumes(db, T0 + 3 * H, b.url);
  assert.ok(lu(T0 + 3 * H));
  arreterLivebox(db, id);
  assert.equal(lireLivebox(db, id)!.branche, undefined);
  assert.throws(() => reglerLectures(db, id, '__proto__', false));
});
