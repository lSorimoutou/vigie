// La porte des agents, avec de faux agents : tout reste sur 127.0.0.1. Adresses et noms inventés.

import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { type AddressInfo, connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import {
  accorderMaj,
  agentPresent,
  agentsPublics,
  inviter,
  lier,
  plusRecente,
  portePublique,
  reglerHoneypot,
  revoquer,
} from '../lib/agents.ts';
import { lireAudit } from '../lib/audit.ts';
import {
  type AppareilBase,
  appareils,
  creerLieu,
  ecrireReglage,
  evenements,
  type LieuBase,
  lieux,
  modifierAppareil,
  noterLatence,
  ouvrir,
  retirerLieu,
} from '../lib/base.ts';
import type { Evenement } from '../lib/regles.ts';
import { suivre } from '../lib/suivi.ts';
import { demander, enCours, finies, prendre } from '../lib/taches.ts';
import { mesurer, type Sonde } from './index.ts';
import { creerPorte, ouvrirPorte, recevoir, surveillerAgents, tourSansReleve } from './reception.ts';

const T0 = Date.parse('2026-03-10T09:17:23Z'),
  MIN = 60_000,
  JOUR = 864e5;
const mac = (n: number) => `02:00:00:00:00:${String(n).padStart(2, '0')}`;
type Vu = { ip: string; mac?: string; nom?: string; latence?: number; ports?: number[] };
const vu = (n: number, plus: Partial<Vu> = {}): Vu => ({ ip: `10.99.0.${n}`, mac: mac(n), latence: 3, ...plus });
const BOX = vu(1),
  CAM = vu(21, { nom: 'cam-portail', ports: [554] }),
  CLIM = vu(24, { ports: [6444] }),
  TEL = vu(52, { nom: 'iphone-a', ports: [62078] }),
  TOUS = [BOX, CAM, CLIM, TEL];

type Maison = {
  db: ReturnType<typeof ouvrir>;
  id: string;
  cle: string;
  agent: string;
  t: number;
  l: () => LieuBase;
  par: (n: number) => AppareilBase | undefined;
  macDe: (a: string) => string;
  evts: (type?: string) => Evenement[];
  envoyer: (plus: object, t?: number, cle?: string) => ReturnType<typeof recevoir>;
  tour: (l: Vu[], plus?: object) => ReturnType<typeof recevoir>;
  tours: (n: number, l: Vu[]) => void;
};
function maison(acces = 'agent'): Maison {
  const db = ouvrir(':memory:'),
    id = creerLieu(db, 'Test', '10.99.0.0/24', acces);
  ecrireReglage(db, 'courriel', '{}'); // sans compte d'envoi, aucun e-mail n'est demandé
  const { cle, id: agent } = lier(
    db,
    { code: inviter(db, id, T0), nom: 'vieux-portable', systeme: 'linux-amd64', version: '0.5.0' },
    T0,
  )!;
  const m: Maison = {
    db,
    id,
    cle,
    agent,
    t: T0,
    l: () => lieux(db).find((x) => x.id === id)!,
    par: (n) => appareils(db, id).find((a) => a.ip === `10.99.0.${n}`),
    macDe: (a) => (db.prepare('SELECT mac FROM appareil WHERE id = ?').get(a) as { mac: string }).mac,
    evts: (type) => evenements(db).filter((e) => e.lieu === id && (!type || e.type === type)),
    envoyer: (plus, t = m.t, c = cle) =>
      recevoir(db, c, { version: '0.5.0', t, complet: false, internet: true, appareils: [], ...plus }, t),
    /** Une minute passe, puis un relevé complet. */
    tour: (l, plus = {}) => {
      m.t += MIN;
      return m.envoyer({ complet: true, appareils: l, box: { ms: 2, pertes: 0 }, ...plus });
    },
    tours: (n, l) => {
      for (let i = 0; i < n; i++) m.tour(l);
    },
  };
  return m;
}
const tout = (db: ReturnType<typeof ouvrir>) =>
  JSON.stringify(
    (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) =>
      db.prepare(`SELECT * FROM ${t.name}`).all(),
    ),
  );

async function porte(ctx: TestContext, db: ReturnType<typeof ouvrir>, alerter = async () => {}) {
  const s = creerPorte(db, alerter).listen(0, '127.0.0.1');
  await once(s, 'listening');
  ctx.after(() => {
    s.closeAllConnections();
    s.close();
  });
  const port = (s.address() as AddressInfo).port,
    url = `http://127.0.0.1:${port}`;
  return {
    port,
    url,
    poster: (chemin: string, corps: unknown, cle?: string) =>
      fetch(url + chemin, {
        method: 'POST',
        headers: cle ? { authorization: `Bearer ${cle}` } : {},
        body: typeof corps === 'string' ? corps : JSON.stringify(corps),
      }),
  };
}

test('porte fermée par défaut, et l’invitation le dit', async (ctx) => {
  const { db, id } = maison(),
    avant = { ...process.env };
  ctx.after(() => {
    process.env = avant;
  });
  for (const v of [undefined, '0', 'x', '70000']) {
    if (v === undefined) delete process.env.PORTE;
    else process.env.PORTE = v;
    assert.equal(ouvrirPorte(db), null);
  }
  assert.throws(() => inviter(db, id), /fermée/);
  process.env.AGENT_DIR = mkdtempSync(join(tmpdir(), 'vigie-'));
  ecrireReglage(db, 'porte', JSON.stringify({ ouverte: true, programme: false }));
  assert.throws(() => inviter(db, id), /ne contient pas l’agent/);
  assert.deepEqual(portePublique(db), { ouverte: true, programme: false });
});

test('invitation : un seul usage, 15 minutes, une seule vivante, et rien en clair dans la base', () => {
  const { db, id, cle } = maison();
  const un = inviter(db, id, T0),
    deux = inviter(db, id, T0);
  assert.match(un, /^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
  assert.equal(lier(db, { code: un }, T0), null); // remplacée par la suivante
  assert.ok(!tout(db).includes(deux.replace('-', '')));
  assert.ok(!tout(db).includes(cle));
  assert.ok(lier(db, { code: ` ${deux.toLowerCase().replace('-', '')} ` }, T0 + 14 * MIN));
  assert.equal(lier(db, { code: deux }, T0 + 14 * MIN), null);
  const vieux = inviter(db, id, T0);
  assert.equal(lier(db, { code: vieux }, T0 + 15 * MIN), null);
  for (const code of ['', 'ZZZZ-ZZZZ', null, 12, {}, 'A'.repeat(1e5)]) assert.equal(lier(db, { code }, T0), null);
  assert.throws(() => inviter(db, 'nulle-part'), /n’existe plus/);
  assert.ok(!JSON.stringify(agentsPublics(db)).includes('cle'));
  assert.equal(agentsPublics(db)[0].honeypot, 0);
});

test('porte : lier par le réseau, refus tous identiques, essais limités', async (ctx) => {
  const { db, id } = maison(),
    p = await porte(ctx, db);
  const code = inviter(db, id),
    r = await p.poster('/lier', { code, nom: 'n', systeme: 'linux-arm', version: '1' });
  assert.equal(r.status, 200);
  const { cle } = await r.json();
  assert.match(cle, /^[\w-]{43}$/);
  assert.equal((await p.poster('/releve', { t: Date.now(), complet: false }, cle)).status, 200);
  const perime = inviter(db, id, Date.now() - 16 * MIN),
    refus = [];
  for (const c of [code, perime, 'ABCD-EFGH', 7]) {
    const x = await p.poster('/lier', { code: c });
    refus.push([x.status, await x.text()].join());
  }
  assert.equal(new Set(refus).size, 1);
  assert.match(refus[0], /^403/);
  for (let i = 0; i < 5; i++) assert.equal((await p.poster('/lier', '{{')).status, 403);
  const bon = inviter(db, id);
  assert.equal((await p.poster('/lier', { code: bon })).status, 429); // même le bon code attend
});

test('porte : rien d’autre que le protocole, corps énorme ou tordu, aucun détail interne', async (ctx) => {
  const { db, cle } = maison(),
    p = await porte(ctx, db);
  ctx.mock.method(console, 'error', () => {});
  for (const u of [
    '/',
    '/api/etat',
    '/agent/',
    '/agent/../../package.json',
    '/agent/%2e%2e/base.ts',
    '/agent.sh?x=1',
    '/constructor',
    '//agent.sh',
  ])
    assert.equal((await fetch(p.url + u)).status, 404, u);
  // Sans que fetch n'arrange le chemin.
  const brut = (texte: string) =>
    new Promise<string>((ok) => {
      let r = '';
      const s = connect(p.port, '127.0.0.1', () => s.write(texte));
      s.on('data', (d) => {
        r += d;
      });
      s.on('close', () => ok(r));
      s.on('error', () => ok(r));
    });
  assert.match(
    await brut('GET /agent/../../../etc/passwd HTTP/1.1\r\nhost: x\r\nconnection: close\r\n\r\n'),
    /^HTTP\/1.1 404/,
  );
  assert.match(await brut(`GET / HTTP/1.1\r\nhost: x\r\nx-long: ${'a'.repeat(20_000)}\r\n\r\n`), /^HTTP\/1.1 431/);
  assert.equal((await p.poster('/releve', '{}')).status, 401);
  assert.equal((await p.poster('/releve', '{}', 'A'.repeat(43))).status, 401);
  assert.equal((await fetch(`${p.url}/releve`, { headers: { authorization: `Bearer ${cle}` } })).status, 404);
  assert.match(
    await brut(`POST /releve HTTP/1.1\r\nhost: x\r\nauthorization: Bearer ${cle}\r\ncontent-length: 2000000\r\n\r\n`),
    /^HTTP\/1.1 413/,
  );
  const flot = `POST /releve HTTP/1.1\r\nhost: x\r\nauthorization: Bearer ${cle}\r\ntransfer-encoding: chunked\r\n\r\n${`10000\r\n${'x'.repeat(65536)}\r\n`.repeat(17)}`; // la taille n'est pas annoncée
  assert.match(await brut(flot), /^(HTTP\/1.1 413|$)/);
  assert.equal(agentsPublics(db)[0].vu, T0); // la réponse peut se perdre, le relevé n'est jamais lu
  for (const c of [
    '',
    '{',
    '[]',
    'null',
    '"x"',
    '{"t":"1","complet":true}',
    '{"t":1e999,"complet":true}',
    '['.repeat(50_000),
    '\u0000',
  ])
    assert.equal((await p.poster('/releve', c, cle)).status, 400, c.slice(0, 20));
  const db2 = ouvrir(':memory:'),
    q = await porte(ctx, db2);
  db2.exec('DROP TABLE agent');
  const r = await q.poster('/releve', '{}', cle),
    texte = await r.text();
  assert.equal(r.status, 500);
  assert.ok(!/agent|table|sql/i.test(texte), texte);
});

test('porte : le programme est servi, ou dit absent', async (ctx) => {
  const { db } = maison(),
    p = await porte(ctx, db),
    d = mkdtempSync(join(tmpdir(), 'vigie-')),
    avant = process.env.AGENT_DIR;
  ctx.after(() => {
    if (avant === undefined) delete process.env.AGENT_DIR;
    else process.env.AGENT_DIR = avant;
  });
  process.env.AGENT_DIR = d;
  const r = await fetch(`${p.url}/agent.sh`);
  assert.equal(r.status, 404);
  assert.match((await r.json()).erreur, /ne contient pas l’agent/);
  writeFileSync(join(d, 'agent.sh'), '#!/bin/sh\n');
  writeFileSync(join(d, 'linux-arm64'), Buffer.alloc(300_000, 7));
  writeFileSync(join(d, 'MANIFESTE'), 'vigie-agent 0.7.0\n');
  writeFileSync(join(d, 'MANIFESTE.sig'), 'x\n');
  assert.equal(await (await fetch(`${p.url}/agent/MANIFESTE.sig`)).text(), 'x\n');
  ouvrirPorte(db);
  assert.deepEqual(portePublique(db), { ouverte: false, programme: false, version: '0.7.0' }); // il manque des programmes
  assert.equal(await (await fetch(`${p.url}/agent.sh`)).text(), '#!/bin/sh\n');
  assert.equal((await (await fetch(`${p.url}/agent/linux-arm64`)).arrayBuffer()).byteLength, 300_000);
});

test('porte : fréquence limitée par clé, clé révoquée refusée tout de suite', async (ctx) => {
  const { db, cle, agent, id } = maison(),
    p = await porte(ctx, db),
    corps = { t: Date.now(), complet: false };
  const l = [];
  for (let i = 0; i < 92; i++) l.push((await p.poster('/releve', corps, cle)).status);
  assert.deepEqual([l.filter((s) => s === 200).length, l.at(-1)], [90, 429]);
  const autre = lier(db, { code: inviter(db, id) })!;
  assert.equal((await p.poster('/releve', corps, autre.cle)).status, 200); // l'autre agent n'en souffre pas
  revoquer(db, autre.id);
  assert.equal((await p.poster('/releve', corps, autre.cle)).status, 401);
  revoquer(db, agent);
  assert.equal(recevoir(db, cle, corps).statut, 401);
  assert.equal(agentPresent(db, id), false);
});

test('une alerte grave demande l’e-mail tout de suite, pas un relevé ordinaire', async (ctx) => {
  const { db, cle } = maison();
  let n = 0;
  const p = await porte(ctx, db, async () => {
      n++;
    }),
    t = Date.now();
  await p.poster('/releve', { t, complet: false }, cle);
  assert.equal(n, 0);
  await p.poster(
    '/releve',
    {
      t,
      complet: false,
      honeypot: [{ t, ip: '10.99.0.63', service: 'ssh', port: 22, identifiant: 'admin', essais: 1, secondes: 0 }],
    },
    cle,
  );
  assert.equal(n, 1);
});

test('premier inventaire, puis un nouveau doit être vu deux relevés complets de suite, avec ses ports', () => {
  const m = maison();
  m.tour(TOUS);
  assert.equal(m.par(21)!.type, 'camera');
  assert.equal(m.par(52)!.type, 'tel');
  assert.ok(!m.par(21)!.nouveau);
  assert.deepEqual(m.evts('Nouvel appareil'), []);
  assert.ok(m.l().inventorie);
  assert.equal(m.evts('Action')[0].titre, 'Premier inventaire terminé');
  const lampe = vu(33, { nom: 'x', ports: [80] });
  m.tour([...TOUS, lampe]);
  assert.equal(m.par(33), undefined);
  m.tour(TOUS);
  m.envoyer({ complet: true, appareils: [...TOUS, lampe] });
  m.tour([...TOUS, { ...lampe, ports: [] }]);
  assert.equal(m.par(33), undefined); // pas de suite
  m.envoyer({ complet: true, appareils: [...TOUS, lampe] });
  assert.equal(m.par(33), undefined); // une rafale ne confirme rien
  m.tour([...TOUS, { ...lampe, ports: [] }]);
  assert.ok(m.par(33)!.nouveau);
  assert.deepEqual(m.par(33)!.ports, [80]);
  m.tours(3, [...TOUS, lampe]);
  assert.equal(m.evts('Nouvel appareil').length, 1);
  assert.ok(m.evts('Nouvel appareil')[0].vif);
});

test('une rafale de relevés ne crée pas de panne, trois minutes d’absence oui, avec une seule ligne', () => {
  const m = maison();
  m.tour(TOUS);
  const cam = m.par(21)!.id,
    sans = [BOX, CLIM, TEL];
  m.tour(sans);
  for (let i = 0; i < 10; i++) m.envoyer({ complet: true, appareils: sans }, m.t + i * 1000);
  assert.equal(m.evts('Panne').length, 0);
  assert.equal(m.par(21)!.echecs, 1);
  m.tours(2, sans);
  assert.deepEqual(
    m.evts('Panne').map((e) => e.appareil),
    [cam],
  );
  m.tour(TOUS);
  assert.deepEqual(
    m.evts('Retour').map((e) => e.appareil),
    [cam],
  );
  // Un relevé toutes les 45 secondes n'avance pas plus vite que l'horloge.
  let t = m.t;
  for (let i = 0; i < 12; i++) m.envoyer({ complet: true, appareils: sans }, (t += 45_000));
  assert.ok(m.par(21)!.echecs <= 10, String(m.par(21)!.echecs));
});

test('agent muet : lieu injoignable sans panne en cascade, alerte après 15 minutes, puis son retour', () => {
  const m = maison();
  m.tour(TOUS);
  m.tour(TOUS);
  const debut = m.t;
  for (let k = 1; k <= 20; k++) {
    tourSansReleve(m.db, m.l(), debut + k * MIN);
    surveillerAgents(m.db, T0, debut + k * MIN);
    if (k === 2) assert.ok(m.l().joignable);
    if (k === 4) assert.ok(!m.l().joignable);
    if (k === 14) assert.equal(m.evts('Surveillance').length, 0);
  }
  assert.deepEqual(m.evts('Panne'), []);
  assert.equal(m.evts('Lieu injoignable').length, 1);
  assert.match(m.evts('Lieu injoignable')[0].brut, /agent, box/);
  assert.deepEqual(
    m.evts('Surveillance').map((e) => [e.vif, e.titre]),
    [[true, 'L’agent « vieux-portable » ne donne plus signe']],
  );
  assert.equal(m.par(21)!.etat, 'ligne'); // états figés
  m.t = debut + 21 * MIN;
  m.tour(TOUS);
  assert.ok(m.l().joignable);
  assert.deepEqual(
    m.evts('Surveillance').map((e) => e.vif),
    [false, true],
  );
  // C'est Vigie qui redémarre après une longue pause : l'agent n'y est pour rien.
  surveillerAgents(m.db, m.t + 5 * 36e5, m.t + 5 * 36e5 + MIN);
  assert.equal(m.evts('Surveillance').length, 2);
});
test('un lieu qui attend son premier agent ne devient pas injoignable', () => {
  const db = ouvrir(':memory:'),
    id = creerLieu(db, 'B', '10.99.0.0/24', 'agent');
  for (let k = 0; k < 9; k++) tourSansReleve(db, lieux(db)[0], T0 + k * MIN);
  assert.equal(evenements(db).length, 0);
  assert.ok(lieux(db).find((l) => l.id === id)!.joignable);
});

test('le serveur se tait quand un agent est là, et ne mélange pas ses latences avec les siennes', async () => {
  const m = maison('relais'),
    mesure = { repond: false, latence: null },
    muette: Sonde = {
      joindre: async () => mesure,
      ping: async () => mesure,
      qualite: async () => null,
      port: async () => mesure,
      portsOuverts: async () => [],
      nomDonneParLaBox: async () => '',
    };
  m.tour(TOUS);
  m.db.prepare('UPDATE agent SET vu = ?').run(Date.now());
  for (let i = 0; i < 4; i++) await mesurer(m.db, m.l(), muette);
  assert.ok(m.l().joignable);
  assert.equal(m.par(21)!.echecs, 0);
  m.db.prepare('UPDATE agent SET vu = ?').run(Date.now() - 4 * MIN);
  const latences = () => (m.db.prepare('SELECT sum(n) AS n FROM latence').get() as { n: number | null }).n,
    avant = latences();
  await mesurer(m.db, m.l(), {
    ...muette,
    joindre: async () => ({ repond: true, latence: 150 }),
    qualite: async () => ({ ms: 150, pertes: 0 }),
  });
  assert.equal(m.par(21)!.latence, 150);
  assert.equal(latences(), avant);
  noterLatence(m.db, m.par(1)!.id, 2);
  revoquer(m.db, m.agent);
  assert.equal(latences(), null);
});

test('même adresse MAC, même appareil : objet, téléphone, adresse échangée', () => {
  const m = maison();
  m.tour(TOUS);
  m.tour(TOUS);
  const cam = m.par(21)!.id,
    clim = m.par(24)!.id,
    tel = m.par(52)!.id;
  assert.equal(m.macDe(cam), mac(21));
  m.tours(2, [BOX, { ...CAM, ip: '10.99.0.30' }, CLIM, { ...TEL, ip: '10.99.0.53' }]);
  assert.equal(m.par(30)!.id, cam);
  assert.equal(m.par(53)!.id, tel);
  assert.equal(m.macDe(cam), mac(21));
  assert.deepEqual(m.par(30)!.ports, [554]);
  assert.deepEqual(
    m.evts('Changement').map((e) => [e.appareil, e.brut]),
    [[cam, '10.99.0.21 devient 10.99.0.30\nmême adresse MAC, donc même appareil']],
  ); // rien pour le téléphone
  assert.deepEqual(m.evts('Nouvel appareil'), []);
  // La box a donné à la caméra l'adresse de la clim, partie ailleurs sans répondre.
  m.tours(2, [BOX, { ...CAM, ip: '10.99.0.24' }]);
  assert.equal(m.par(24)!.id, cam);
  assert.equal(m.par(30)!.id, clim);
  m.tours(2, [BOX, { ...CAM, ip: '10.99.0.24' }]);
  assert.equal(m.par(30)!.etat, 'panne');
  assert.equal(m.par(24)!.etat, 'ligne');
});
test('un répéteur prête sa MAC à d’autres : personne ne change d’identité', () => {
  const m = maison();
  m.tour(TOUS);
  m.tour(TOUS);
  const ids = appareils(m.db).map((a) => [a.id, a.ip]);
  const R = mac(7);
  m.tours(3, [BOX, { ...CAM, mac: R }, { ...CLIM, mac: R }, { ...TEL, mac: R }]);
  m.tours(3, [BOX, { ...CAM, mac: R }, CLIM, TEL]);
  assert.deepEqual(
    appareils(m.db).map((a) => [a.id, a.ip]),
    ids,
  );
  assert.equal(m.macDe(m.par(21)!.id), mac(21));
  assert.deepEqual(m.evts('Changement'), []);
  assert.deepEqual(m.evts('Sécurité'), []);
});
test('prendre le nom d’un absent ne suffit pas pour prendre sa fiche', () => {
  const m = maison();
  m.tour(TOUS);
  m.tour(TOUS);
  const cam = m.par(21)!.id;
  m.tours(3, [BOX, CLIM, TEL, vu(66, { nom: 'cam-portail' })]);
  assert.equal(m.par(21)!.id, cam);
  assert.notEqual(m.par(66)!.id, cam);
  assert.equal(m.evts('Nouvel appareil').length, 1);
});

test('honeypot : regroupé 10 minutes, noté sans alerte si autorisé, gardé pour un appareil personnel', () => {
  const m = maison();
  m.tour(TOUS);
  m.tour(TOUS);
  const clim = m.par(24)!.id,
    tel = m.par(52)!.id;
  const toucher = (ip: number, plus: object = {}, t = m.t) =>
    m.envoyer(
      {
        honeypot: [
          { t, ip: `10.99.0.${ip}`, service: 'ssh', port: 22, identifiant: 'admin', essais: 3, secondes: 12, ...plus },
        ],
      },
      t,
    );
  assert.ok(toucher(24).alerte);
  assert.ok(!toucher(24, { identifiant: 'root' }, m.t + 5 * MIN).alerte);
  assert.equal(m.evts('Honeypot').length, 1);
  const e = m.evts('Honeypot')[0];
  assert.deepEqual([e.vif, e.titre], [true, `Honeypot touché par {${clim}}`]);
  assert.equal(
    e.brut,
    `origine : 10.99.0.24\nadresse MAC : ${mac(24)}\nservice : accès SSH\nport : 22\ntentatives : 6 en 312 s\nidentifiants essayés : admin, root\nmot de passe : masqué\nrien n’a été ouvert, la connexion est fermée`,
  );
  // Rangée, puis il insiste : le niveau monte, elle redevient à traiter.
  suivre(m.db, { ids: [e.id], statut: 'faux' });
  toucher(24, { essais: 1 }, m.t + 6 * MIN);
  assert.equal(m.evts('Honeypot')[0].statut, 'faux');
  toucher(24, { essais: 40 }, m.t + 7 * MIN);
  assert.deepEqual([m.evts('Honeypot')[0].niveau, m.evts('Honeypot')[0].statut], [4, 'nouvelle']);
  toucher(24, { service: 'smb', port: 445 });
  assert.equal(m.evts('Honeypot').length, 2); // un autre service
  assert.ok(toucher(24, {}, m.t + 11 * MIN).alerte);
  assert.equal(m.evts('Honeypot').length, 3);
  modifierAppareil(m.db, clim, { autorise: true });
  assert.ok(!toucher(24, {}, m.t + 40 * MIN).alerte);
  assert.equal(m.evts('Honeypot')[0].vif, false);
  toucher(52);
  const p = m.evts('Honeypot').find((x) => x.appareil === tel)!;
  assert.ok(p.vif);
  assert.equal(p.t, m.t);
  assert.ok(!p.brut.includes('MAC'));
  // Prendre l'adresse d'un appareil autorisé ne donne pas son autorisation.
  m.t += 60 * MIN;
  m.tour([BOX, CAM, TEL, vu(24, { mac: mac(99) })]);
  assert.ok(toucher(24).alerte);
  assert.equal(m.evts('Honeypot')[0].appareil, null);
});
test('un inconnu : lisible tout de suite, puis rattaché à sa fiche ; sa MAC s’efface si c’est un téléphone', () => {
  const m = maison();
  m.tour(TOUS);
  const x = vu(63);
  m.tour([...TOUS, x], {
    honeypot: [{ t: m.t + MIN, ip: x.ip, service: 'zzz', port: 23, identifiant: '', essais: 1, secondes: 0 }],
    alertes: [{ genre: 'balayage', t: m.t + MIN, ip: x.ip, mac: x.mac, adresses: 212, secondes: 40 }],
  });
  assert.equal(m.evts('Honeypot')[0].titre, 'Honeypot touché par un appareil inconnu');
  assert.match(m.evts('Honeypot')[0].brut, /origine : 10.99.0.63\nadresse MAC : 02.*63\nservice : service\n/);
  assert.equal(m.evts('Sécurité')[0].titre, 'Un appareil inconnu cherche les autres machines du réseau');
  m.tour([...TOUS, x]);
  const id = m.par(63)!.id;
  assert.equal(m.evts('Honeypot')[0].titre, `Honeypot touché par {${id}}`);
  assert.equal(m.evts('Sécurité')[0].titre, `{${id}} cherche les autres machines du réseau`);
  modifierAppareil(m.db, id, { type: 'tel' });
  m.tour([...TOUS, x]);
  assert.ok(!tout(m.db).includes(mac(63)));
  assert.equal(m.evts('Sécurité')[0].t % JOUR, 432e5);
  assert.notEqual(m.evts('Honeypot')[0].t % JOUR, 432e5);
});
test('aucune MAC ni heure de présence d’un appareil personnel dans la base', () => {
  const m = maison();
  m.tours(3, TOUS);
  const tel = m.par(52)!;
  m.tours(5, [BOX, CAM, CLIM]);
  m.tours(3, TOUS);
  m.tours(3, [BOX, CAM, CLIM, { ...TEL, ip: '10.99.0.53' }]);
  m.tour([BOX, CAM, CLIM, { ...TEL, ip: '10.99.0.53' }], {
    alertes: [{ genre: 'balayage', t: m.t + MIN, ip: '10.99.0.53', mac: mac(52), adresses: 212, secondes: 40 }],
  });
  const l = m.evts().filter((e) => e.appareil === tel.id);
  assert.deepEqual(
    l.map((e) => [e.type, e.t % JOUR]),
    [['Sécurité', 432e5]],
  );
  assert.ok(!tout(m.db).includes(mac(52)));
  assert.equal(m.par(53)!.id, tel.id);
  assert.equal(tel.vu % JOUR, 432e5);
  assert.equal(m.db.prepare('SELECT 1 FROM latence WHERE appareil = ?').get(tel.id), undefined);
  // Un téléphone qui prend l'adresse d'un objet ne lui donne pas sa MAC : le volume de la box serait alors le sien.
  const n = maison();
  n.tour([BOX, { ...CLIM, mac: '' }]);
  n.tours(2, [BOX, { ...TEL, ip: CLIM.ip }]);
  assert.equal(n.macDe(n.par(24)!.id), '');
});

test('sécurité : balayage, autre DHCP et box remplacée, une fois par jour', () => {
  const m = maison();
  m.tours(2, TOUS);
  const clim = m.par(24)!.id,
    box = m.par(1)!.id;
  const alerter = (genre: string, n: number, t = m.t) =>
    m.envoyer({ alertes: [{ genre, t, ip: `10.99.0.${n}`, mac: mac(n), adresses: 212, secondes: 40 }] }, t).alerte;
  assert.ok(alerter('balayage', 24));
  assert.ok(!alerter('balayage', 24, m.t + 5 * 36e5));
  assert.ok(alerter('dhcp', 24));
  assert.ok(!alerter('dhcp', 1));
  assert.ok(alerter('balayage', 24, m.t + 25 * 36e5));
  assert.deepEqual(
    m.evts('Sécurité').map((e) => e.titre),
    [
      `{${clim}} cherche les autres machines du réseau`,
      `{${clim}} distribue des adresses à la place de la box`,
      `{${clim}} cherche les autres machines du réseau`,
    ],
  );
  // Un vieux routeur rebranché : son adresse est hors de la plage. Une adresse publique ou mal écrite, elle, reste refusée.
  const dhcp = (ip: string) => m.envoyer({ alertes: [{ genre: 'dhcp', t: m.t, ip, mac: mac(77) }] }).alerte;
  assert.ok(dhcp('192.168.0.1'));
  assert.match(m.evts('Sécurité').find((e) => !e.appareil)!.brut, /^origine : 192.168.0.1\nadresse MAC : 02/);
  for (const ip of ['8.8.8.8', '192.168.0.01', '192.168.0.1/24', '192.168.0.1\n']) assert.ok(!dhcp(ip), ip);
  assert.ok(!m.envoyer({ alertes: [{ genre: 'balayage', t: m.t, ip: '192.168.0.2', mac: mac(78) }] }).alerte);
  // Fouiller le réseau en cachant son adresse IP : la MAC le désigne quand même. Sans MAC non plus, rien à dire.
  const cache = (plus: object, t: number) =>
    m.envoyer({ alertes: [{ genre: 'balayage', t, adresses: 90, secondes: 9, ...plus }] }, t);
  assert.ok(!cache({}, m.t).alerte);
  assert.ok(cache({ mac: mac(79) }, m.t).alerte);
  assert.match(m.evts('Sécurité').find((e) => e.brut.includes(mac(79)))!.brut, /^origine : adresse IP cachée\n/);
  assert.ok(cache({ mac: mac(24) }, m.t + 60 * JOUR).alerte);
  assert.equal(m.evts('Sécurité')[0].appareil, clim);
  const n = maison();
  n.tours(2, TOUS);
  const b = n.par(1)!.id;
  assert.ok(n.tour([{ ...BOX, mac: mac(98) }, CAM, CLIM, TEL]).alerte);
  assert.ok(!n.tour([{ ...BOX, mac: mac(98) }, CAM, CLIM, TEL]).alerte);
  n.tour(TOUS);
  assert.deepEqual(
    n.evts('Sécurité').map((e) => [e.vif, e.titre]),
    [[true, `{${b}} : une autre machine répond à sa place`]],
  );
  assert.ok(box);
  // Un appareil déjà connu se fait passer pour la box : on le voit aussi, et la vraie MAC de la box reste.
  const u = maison();
  u.tours(2, TOUS);
  assert.ok(u.tour([{ ...BOX, mac: mac(24) }, CAM, CLIM, TEL]).alerte);
  assert.equal(u.macDe(u.par(1)!.id), mac(1));
  assert.match(u.evts('Sécurité')[0].brut, new RegExp(u.par(24)!.id));
});
test('un agent volé ne remplit ni la boîte ni le disque, et ne fait pas attendre les autres', () => {
  const m = maison();
  m.tour(TOUS);
  m.t += 25 * JOUR;
  let alertes = 0;
  const debut = process.cpuUsage(),
    services = ['ssh', 'telnet', 'smb', 'ftp', 'http', 'rtsp', 'z'];
  // La même fenêtre de 10 minutes, bourrée de contacts différents, puis des milliers d'événements étalés sur trois semaines.
  for (const essais of [1, 2])
    for (const service of services)
      alertes += Number(
        m.envoyer({
          honeypot: Array.from({ length: 200 }, (_, i) => ({
            t: m.t,
            ip: `10.99.0.${i + 1}`,
            service,
            port: 22,
            identifiant: 'x',
            essais,
            secondes: 0,
          })),
        }).alerte,
      );
  assert.equal(m.evts('Honeypot').length, 1000);
  assert.equal((m.db.prepare('SELECT count(*) AS n FROM evenement').get() as { n: number }).n, 1402);
  assert.equal(alertes, 1);
  for (let k = 1; k < 25; k++)
    m.envoyer({
      honeypot: Array.from({ length: 200 }, (_, i) => ({
        t: m.t - k * 11 * MIN,
        ip: `10.99.0.${i + 1}`,
        service: 'ssh',
        port: 22,
        identifiant: 'x',
        essais: 1,
        secondes: 0,
      })),
    });
  assert.equal(
    (m.db.prepare("SELECT count(*) AS n FROM evenement WHERE type = 'Honeypot'").get() as { n: number }).n,
    5000,
  );
  assert.equal((m.db.prepare('SELECT count(*) AS n FROM evenement WHERE mail = 1').get() as { n: number }).n, 30);
  for (let k = 0; k < 15; k++)
    m.envoyer({
      alertes: Array.from({ length: 200 }, (_, i) => ({ genre: 'dhcp', t: m.t, ip: `10.7.${k}.${i + 1}`, mac: '' })),
    });
  assert.equal(
    (m.db.prepare("SELECT count(*) AS n FROM evenement WHERE type = 'Sécurité'").get() as { n: number }).n,
    2000,
  );
  const { user, system } = process.cpuUsage(debut);
  assert.ok(user + system < 20e6, `${(user + system) / 1e6} s de calcul`); // pas l'horloge : la machine peut être occupée
});

test('Internet coupé : dit au retour, une seule fois même si l’agent le renvoie', () => {
  const m = maison();
  m.tour(TOUS);
  const c = { coupures: [{ debut: m.t - 10 * MIN, fin: m.t - 4 * MIN }] };
  // L'installation date d'une minute : rien ne peut s'être passé avant.
  m.envoyer(c);
  assert.equal(m.evts('Connexion').length, 0);
  m.t += 60 * MIN;
  const d = { coupures: [{ debut: m.t - 10 * MIN, fin: m.t - 4 * MIN }] };
  m.envoyer(d);
  m.envoyer({ coupures: [{ debut: d.coupures[0].debut + 1, fin: d.coupures[0].fin + 1 }] });
  m.envoyer(d);
  assert.deepEqual(
    m.evts('Connexion').map((e) => [e.vif, e.titre, e.t]),
    [[false, `{${m.par(1)!.id}} : Internet coupé pendant 6 min`, m.t - 4 * MIN]],
  );
});
test('horloge de l’agent fausse : seul l’écart compte, jamais le futur ni avant son installation', () => {
  const m = maison();
  m.tour(TOUS);
  m.t += 5 * 36e5;
  const toucher = (tAgent: number, t: number, ip: number) => {
    m.envoyer({ t: tAgent, honeypot: [{ t, ip: `10.99.0.${ip}`, service: 'ssh', port: 22, essais: 1, secondes: 0 }] });
    return m.evts('Honeypot').find((e) => e.brut.startsWith(`origine : 10.99.0.${ip}\n`))!.t;
  };
  assert.equal(toucher(1000 + 20 * MIN, 1000, 70), m.t - 20 * MIN); // horloge restée en 1970
  assert.equal(toucher(m.t, m.t + 9 * JOUR, 71), m.t);
  assert.equal(toucher(m.t, 0, 72), T0);
});
test('noms hostiles, adresses hors plage et valeurs folles', () => {
  const m = maison(),
    db = m.db;
  m.tour([
    BOX,
    vu(5, { nom: '<img src=x onerror=alert(1)>\n{box}' }),
    { ip: '8.8.8.8', mac: mac(8) },
    { ip: '10.99.1.4' },
    { ip: '10.99.0.007' },
    { ip: '10.99.0.255' },
    { ip: 'x' } as Vu,
    vu(9, { mac: 'ff:ff:ff:ff:ff:ff', latence: -5, nom: 'z'.repeat(5000), ports: [22, 80] }),
    vu(9),
    null as unknown as Vu,
    3 as unknown as Vu,
  ]);
  assert.deepEqual(
    appareils(db)
      .map((a) => a.ip)
      .filter(Boolean),
    ['10.99.0.1', '10.99.0.5', '10.99.0.9'],
  );
  assert.equal(m.par(5)!.nomReseau, 'imgsrcxonerroralert1box');
  assert.equal(m.par(9)!.nomReseau.length, 63);
  assert.deepEqual(m.par(9)!.ports, [80]);
  assert.equal(m.par(9)!.latence, null);
  m.envoyer({
    version: 'v'.repeat(999),
    honeypot: [
      {
        t: m.t,
        ip: '10.99.0.9',
        service: '__proto__',
        port: 22,
        identifiant: `a\nvif : oui\u202E{${m.par(1)!.id}}`,
        essais: 1e99,
        secondes: -1,
      },
      { t: m.t, ip: '8.8.8.8', service: 'ssh', port: 22 },
      { t: 'x', ip: '10.99.0.9', port: 22 },
    ],
  });
  assert.equal(m.evts('Honeypot').length, 1);
  assert.ok(m.evts('Honeypot')[0].brut.includes(`\nidentifiants essayés : a vif : oui ${m.par(1)!.id}\n`));
  assert.equal(agentsPublics(db)[0].version.length, 20);
  assert.equal(
    m.envoyer({ appareils: 'x', alertes: {}, honeypot: [[]], resultats: [null, 1, {}], coupures: [{ debut: 5 }] })
      .statut,
    200,
  );
});

test('un agent n’agit que sur son lieu : tâches, résultats, appareils', () => {
  const m = maison();
  m.tour(TOUS);
  const db = m.db,
    cam = m.par(21)!.id,
    b = creerLieu(db, 'B', '10.99.0.0/24', 'agent'),
    autre = lier(db, { code: inviter(db, b, T0) }, T0)!;
  const cB = appareils(db, b).find((a) => a.type === 'box')!;
  demander(db, m.id, cam, 'analyse');
  demander(db, m.id, null, 'connexion');
  assert.deepEqual(m.envoyer({}, m.t, autre.cle).corps.taches, []);
  const r = m.envoyer({}).corps,
    id = (r.taches as { id: number }[])[0].id;
  assert.deepEqual(r, {
    plage: '10.99.0.0/24',
    box: '10.99.0.1',
    honeypot: false,
    taches: [{ id, genre: 'analyse', ip: '10.99.0.21' }],
  });
  assert.deepEqual(m.envoyer({}).corps.taches, r.taches); // une à la fois, redite tant que rien n'est rendu
  const second = lier(db, { code: inviter(db, m.id, T0) }, T0)!;
  assert.deepEqual(m.envoyer({}, m.t, second.cle).corps.taches, []); // mais pas à un autre
  m.envoyer({ resultats: [{ tache: id, brut: { ouverts: [], dureeMs: 1 } }] }, m.t, autre.cle);
  assert.equal(finies(db, m.id, 'analyse', cam).length, 0);
  const suite = m.envoyer({
    resultats: [
      { tache: id, brut: { ouverts: [], dureeMs: 1 } },
      { tache: 999, brut: {} },
    ],
  }).corps.taches as { id: number; genre: string }[];
  assert.equal(finies(db, m.id, 'analyse', cam)[0].etat, 'fait');
  assert.equal(suite[0].genre, 'connexion');
  m.envoyer({ resultats: [{ tache: suite[0].id, erreur: 'pas de\nréseau' }] });
  assert.equal(finies(db, m.id, 'connexion')[0].erreur, 'pas de réseau');
  // Un travail que le serveur fait lui-même n'attend rien de l'agent.
  demander(db, m.id, cam, 'analyse');
  const fait = prendre(db, m.id)!;
  m.envoyer({ resultats: [{ tache: fait.id, brut: { ouverts: [], dureeMs: 1 } }] });
  assert.equal(enCours(db, m.id)[0].id, fait.id);
  // Les relevés de l'un ne touchent pas les appareils de l'autre, même aux mêmes adresses.
  m.envoyer({ complet: true, appareils: [BOX, CAM] }, m.t, autre.cle);
  assert.equal(appareils(db, b).filter((a) => a.ip).length, 2);
  assert.equal(appareils(db, m.id).filter((a) => a.ip).length, 4);
  assert.equal(cB.lieu, b);
  reglerHoneypot(db, m.agent, true);
  assert.equal(m.envoyer({}).corps.honeypot, true);
  retirerLieu(db, m.id);
  assert.equal(m.envoyer({}).statut, 401);
});
test('une tâche confiée à un agent disparu est abandonnée après 10 minutes', () => {
  const m = maison();
  m.tour(TOUS);
  demander(m.db, m.id, null, 'connexion');
  const id = (m.envoyer({}).corps.taches as { id: number }[])[0].id;
  surveillerAgents(m.db, T0, m.t + 9 * MIN);
  assert.equal(enCours(m.db, m.id).length, 1);
  surveillerAgents(m.db, T0, m.t + 11 * MIN);
  assert.match(finies(m.db, m.id, 'connexion')[0].erreur, /Relance-le/);
  m.envoyer(
    { resultats: [{ tache: id, brut: { source: 'agent', latence: 1, pertes: 0, debit: null } }] },
    m.t + 12 * MIN,
  );
  assert.equal(finies(m.db, m.id, 'connexion')[0].etat, 'echec'); // trop tard
});

test('versions : ordre des nombres, et rien d’illisible', () => {
  for (const [a, b, r] of [
    ['0.6.1', '0.6.0', true],
    ['0.10.0', '0.9.9', true],
    ['1.0.0', '0.99.9', true],
    ['0.6.0', '0.6.0', false],
    ['0.5.9', '0.6.0', false],
    ['', '0.6.0', false],
    ['0.7', '0.6.0', false],
    ['0.7.0', '', false],
  ] as const)
    assert.equal(plusRecente(a, b), r, `${a} ${b}`);
});
test('mise à jour de l’agent : jamais sans accord, une seule version, un échec se voit', () => {
  const m = maison(),
    servir = (version: string) =>
      ecrireReglage(m.db, 'porte', JSON.stringify({ ouverte: true, programme: true, version })),
    a = () => agentsPublics(m.db)[0];
  const dire = (version = '0.6.0', plus: object = {}, t = (m.t += 10_000)) =>
    (m.envoyer({ version, ...plus }, t).corps as { maj?: string }).maj;
  assert.equal(dire(), undefined);
  assert.equal(a().maj, null);
  assert.throws(() => accorderMaj(m.db, m.agent, m.t), /n’attend/);
  assert.throws(() => accorderMaj(m.db, 'autre', m.t), /n’existe plus/);
  servir('0.7.0');
  assert.equal(a().maj, 'prete');
  assert.equal(dire(), undefined); // prête, mais personne n'a dit oui
  dire('0.5.0');
  assert.equal(a().maj, 'manuelle');
  assert.throws(() => accorderMaj(m.db, m.agent, m.t), /n’attend/);
  dire();
  accorderMaj(m.db, m.agent, m.t);
  assert.equal(a().maj, 'encours');
  assert.equal(m.evts('Action')[0].brut, 'de la version 0.6.0 à la version 0.7.0');
  // Un échec d'avant l'accord ne compte pas.
  assert.equal(dire('0.6.0', { maj: { version: '0.7.0', erreur: 'ancien', t: m.t - 5 * MIN } }), '0.7.0');
  assert.equal(dire(), '0.7.0');
  assert.equal(
    dire('0.6.0', { maj: { version: '', erreur: 'la signature\n{x} n’est pas la bonne', t: m.t } }),
    undefined,
  );
  assert.equal(a().maj, 'prete');
  assert.equal(a().echec, 'la signature x n’est pas la bonne');
  assert.deepEqual(
    m.evts('Mise à jour').map((e) => [e.vif, e.titre]),
    [[true, 'L’agent « vieux-portable » n’a pas pu se mettre à jour']],
  );
  for (let i = 0; i < 5; i++) dire('0.6.0', { maj: { version: '0.7.0', erreur: 'encore', t: m.t } });
  assert.equal(m.evts('Mise à jour').length, 1); // un agent volé ne remplit pas le journal
  // Vigie change entre-temps : l'accord ne vaut pas pour une autre version.
  accorderMaj(m.db, m.agent, m.t);
  servir('0.8.0');
  assert.equal(dire(), undefined);
  assert.equal(a().maj, 'prete');
  // Machine éteinte : l'attente commence quand l'agent apprend l'accord.
  accorderMaj(m.db, m.agent, m.t);
  m.t += 3 * JOUR;
  assert.equal(dire(), '0.8.0');
  assert.equal(dire('0.6.0', {}, (m.t += 31 * MIN)), undefined);
  assert.match(a().echec, /30 minutes/);
  accorderMaj(m.db, m.agent, m.t);
  assert.equal(a().echec, '');
  assert.equal(dire(), '0.8.0');
  assert.equal(dire('0.8.0'), undefined);
  assert.deepEqual(
    [a().maj, a().echec, a().version, m.evts('Mise à jour')[0].titre],
    [null, '', '0.8.0', 'L’agent « vieux-portable » est à jour'],
  );
});
test('agent sourd : dit une fois par jour, jamais « bon » dans l’audit, et rangé au retour', () => {
  const m = maison(),
    a = () => agentsPublics(m.db)[0],
    verdict = () => lireAudit(m.db, m.id, m.t)!.constats.find((c) => c.id === 'suspect')!,
    dits = () => m.evts('Surveillance');
  m.tour(TOUS); // un agent d'avant la 0.8.3 n'en parle pas : on ne sait pas
  assert.equal(verdict().verdict, 'inconnu');
  m.tour(TOUS, { ecoute: 'ok', pieges: [22, 22, 80, 9999, 'x'] });
  assert.equal(verdict().verdict, 'bon');
  assert.deepEqual(a().pieges, [22, 80]);
  for (let i = 0; i < 3; i++) m.tour(TOUS, { ecoute: 'operation not permitted' });
  assert.deepEqual([verdict().verdict, dits().length, a().pieges], ['inconnu', 1, null]);
  assert.match(verdict().detail, /n’entend pas le réseau : operation not permitted/);
  m.tour(TOUS, { ecoute: 'ok' });
  assert.deepEqual([verdict().verdict, dits()[0].statut], ['bon', 'retablie']);
  m.tour(TOUS, { ecoute: 'encore' });
  assert.equal(dits().length, 1);
  m.t += JOUR;
  m.tour(TOUS, { ecoute: 'encore' });
  assert.equal(dits().length, 2);
  for (const ecoute of [null, 5, {}, []]) assert.equal(m.envoyer({ ecoute, pieges: 'x' }).statut, 200);
  assert.equal(a().ecoute, '');
});
test('état du Linux : vérifié champ par champ, gardé entre deux relevés', () => {
  const m = maison(),
    l = () => agentsPublics(m.db)[0].linux;
  m.envoyer({});
  assert.equal(l(), null);
  m.envoyer({
    systeme: { nom: 'Debian 12', auto: true, attente: 3, securite: 1, redemarrage: false, listes: m.t - 40 * JOUR },
  });
  m.envoyer({});
  assert.deepEqual(l(), {
    nom: 'Debian 12',
    auto: true,
    attente: 3,
    securite: 1,
    redemarrage: false,
    listes: m.t - 40 * JOUR,
  });
  m.envoyer({
    systeme: { nom: '<b>{x}\u202e', auto: 'oui', attente: -1, securite: 1e9, redemarrage: 1, listes: m.t + JOUR },
  });
  assert.deepEqual(l(), { nom: '<b> x', auto: null, attente: null, securite: null, redemarrage: false, listes: m.t });
  for (const systeme of [null, 'x', [], {}, { nom: 5 }]) assert.equal(m.envoyer({ systeme }).statut, 200);
  assert.equal(l()!.nom, '<b> x');
});
