// L'analyse, sur de faux services locaux (127.0.0.1, port 0). Aucun appareil réel.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync } from 'node:fs';
import { type AddressInfo, createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { createServer as serveurTls } from 'node:tls';
import { juger, lireAnalyse, type Ouvert, PORTS, type Resultat, verifier } from '../lib/analyse.ts';
import { creerLieu, ecrireReglage, evenements, inserer, modifierAppareil, ouvrir } from '../lib/base.ts';
import type { TypeId } from '../lib/regles.ts';
import { demander, finies, prendre } from '../lib/taches.ts';
import { executerAnalyse } from './analyse.ts';
import { RECONNUS } from './sonde.ts';
import { terminerTache } from './taches.ts';

const ici = '127.0.0.1',
  signal = () => AbortSignal.timeout(20_000);
async function ecouter(ctx: TestContext, s: Server) {
  const prises = new Set<Socket>();
  s.on('connection', (c) => {
    prises.add(c);
    c.on('error', () => {});
  });
  s.listen(0, ici);
  await once(s, 'listening');
  ctx.after(() => {
    for (const p of prises) p.destroy();
    s.close();
  });
  return (s.address() as AddressInfo).port;
}
const tcp = (port: number, indice?: string): Ouvert => ({ port, protocole: 'tcp', ...(indice && { indice }) }),
  OK = 'HTTP/1.1 200 OK';
const risque = (type: TypeId, o: Ouvert, tous = [o]) => juger(type, o, tous).risque;

test('ports ouverts seulement, avec un indice court, sans rien essayer d’autre', async (ctx) => {
  const recu: string[] = [],
    garder = (nom: string) => (c: Socket) => c.on('data', (d) => recu.push(`${nom} ${d}`));
  const ssh = await ecouter(
      ctx,
      createServer((c) => {
        garder('ssh')(c);
        c.write('SSH-2.0-Essai_1.0\r\nsuite\r\n');
      }),
    ),
    muet = await ecouter(ctx, createServer(garder('muet')));
  const web = await ecouter(
    ctx,
    createServer((c) => {
      garder('web')(c);
      c.once('data', () =>
        c.end('HTTP/1.1 401 Unauthorized\r\nServer: petit\u202e-web\r\nX-Secret: abc\r\n\r\n<h1>corps</h1>'),
      );
    }),
  );
  const bavard = await ecouter(
    ctx,
    createServer((c) => {
      c.write(Buffer.alloc(60_000, 'x'));
    }),
  );
  const dossier = mkdtempSync(join(tmpdir(), 'vigie-tls-')),
    [cle, cert] = [join(dossier, 'cle.pem'), join(dossier, 'cert.pem')];
  execFileSync(
    'openssl',
    ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=essai', '-keyout', cle, '-out', cert],
    { stdio: 'ignore' },
  );
  let dansTls = 0;
  const tls = await ecouter(
    ctx,
    serveurTls({ key: readFileSync(cle), cert: readFileSync(cert) }, (c) => {
      c.on('data', () => dansTls++);
    }),
  );
  const libre = createServer();
  const ferme = await ecouter(ctx, libre);
  libre.close();
  await once(libre, 'close');
  const r = await executerAnalyse(
    ici,
    signal(),
    new Map([
      [ssh, 'ecoute'],
      [muet, 'ecoute'],
      [web, 'http'],
      [bavard, 'ecoute'],
      [tls, 'tls'],
      [ferme, 'ecoute'],
    ]),
  );
  const par = new Map(r.ouverts.map((o) => [o.port, o.indice]));
  assert.deepEqual([...par.keys()].sort(), [ssh, muet, web, bavard, tls].sort());
  assert.equal(par.get(ssh), 'SSH-2.0-Essai_1.0');
  assert.equal(par.get(muet), undefined);
  assert.equal(par.get(web), 'HTTP/1.1 401 Unauthorized · petit -web');
  assert.equal(par.get(bavard)!.length, 120);
  assert.equal(par.get(tls), 'TLS');
  assert.equal(recu.length, 1);
  assert.match(recu[0], /^web GET \/ HTTP\/1\.1\r\n/);
  assert.doesNotMatch(recu[0], /authorization|cookie/i);
  assert.equal(dansTls, 0);
  verifier(r);
});
test('une liste raisonnable, peu à la fois, et l’arrêt est respecté', async (ctx) => {
  assert.ok(PORTS.size <= 100);
  for (const p of RECONNUS) assert.ok(PORTS.has(p), String(p));
  for (const p of PORTS.keys()) assert.notEqual(risque('box', tcp(p)), 'inconnu');
  // Des services muets gardent leur connexion : on voit combien sont ouvertes en même temps.
  let ouvertes = 0;
  const ports = new Map<number, 'ecoute'>(),
    arret = new AbortController();
  for (let i = 0; i < 12; i++)
    ports.set(
      await ecouter(
        ctx,
        createServer(() => {
          ouvertes++;
        }),
      ),
      'ecoute',
    );
  const t = Date.now(),
    fini = assert.rejects(executerAnalyse(ici, arret.signal, ports), /trop de temps/);
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(ouvertes, 6);
  arret.abort();
  await fini;
  assert.ok(Date.now() - t < 2200);
});
test('le jugement dépend du type, et « à revoir » donne toujours un geste', () => {
  for (const p of [21, 23, 2375, 5555, 6379])
    for (const type of ['camera', 'box', 'serveur', 'inconnu'] as const)
      assert.equal(risque(type, tcp(p)), 'revoir', `${type} ${p}`);
  for (const [type, p] of [
    ['serveur', 22],
    ['ordi', 445],
    ['imprimante', 9100],
    ['camera', 554],
    ['ordi', 3389],
    ['inconnu', 22],
    ['tele', 8009],
  ] as const)
    assert.equal(risque(type, tcp(p)), 'normal', `${type} ${p}`);
  for (const [type, p] of [
    ['camera', 22],
    ['lampe', 445],
    ['clim', 3389],
  ] as const)
    assert.equal(risque(type, tcp(p)), 'revoir', `${type} ${p}`);
  for (const type of ['box', 'imprimante', 'tele', 'serveur'] as const)
    assert.equal(risque(type, tcp(80, OK)), 'normal');
  assert.equal(risque('camera', tcp(80, OK)), 'revoir');
  assert.equal(risque('camera', tcp(8080, 'HTTP/1.0 401 Non')), 'revoir');
  assert.equal(risque('camera', tcp(80)), 'normal');
  assert.equal(risque('camera', tcp(8899, 'HTTP/1.1 404 Not Found')), 'normal');
  const renvoi = tcp(80, 'HTTP/1.1 301 Moved');
  assert.equal(risque('camera', renvoi), 'revoir');
  assert.equal(risque('camera', renvoi, [renvoi, tcp(443, 'TLS')]), 'normal');
  // L'annonce l'emporte sur le numéro.
  assert.match(juger('camera', tcp(8080, 'SSH-2.0-x'), []).nom, /SSH/);
  assert.match(juger('ordi', tcp(5000, 'HTTP/1.1 403 Forbidden · AirTunes/800'), []).nom, /AirPlay/);
  assert.match(juger('pont', tcp(40000, OK), []).nom, /Page web/);
  assert.deepEqual(
    [juger('camera', tcp(40001), []).risque, juger('box', { port: 80, protocole: 'udp' }, []).risque],
    ['inconnu', 'inconnu'],
  );
  assert.match(juger('camera', tcp(40001), []).texte, /ne le reconnaît pas/);
  for (const p of PORTS.keys())
    for (const type of ['box', 'camera', 'ordi', 'inconnu'] as const)
      for (const i of [undefined, OK, 'TLS']) {
        const j = juger(type, tcp(p, i), []);
        assert.equal(j.risque === 'revoir', !!j.faire);
        assert.doesNotMatch(`${j.nom} ${j.texte} ${j.faire}`, /—|identifiant est demandé|Un mot de passe est demandé/);
      }
  assert.match(juger('camera', tcp(80, 'HTTP/1.1 401 Non'), []).texte, /identifiant est demandé/);
});
test('un résultat douteux est refusé en entier, une annonce est nettoyée', () => {
  const o = tcp(80),
    bon = { ouverts: [o], dureeMs: 1000 };
  for (const x of [
    null,
    'x',
    [],
    {},
    { ouverts: [o] },
    { ...bon, ouverts: {} },
    { ...bon, dureeMs: -1 },
    { ...bon, dureeMs: NaN },
    { ...bon, dureeMs: '5' },
    { ...bon, dureeMs: 1e12 },
    { ...bon, ouverts: Array(201).fill(o) },
    ...[
      null,
      80,
      { port: 80 },
      { ...o, port: 0 },
      { ...o, port: 65536 },
      { ...o, port: '80' },
      { ...o, port: 1.5 },
      { ...o, protocole: 'sctp' },
      { ...o, indice: 5 },
      { ...o, indice: null },
    ].map((y) => ({ ...bon, ouverts: [o, y] })),
  ])
    assert.throws(() => verifier(x), /illisible/, JSON.stringify(x));
  assert.deepEqual(
    verifier({
      dureeMs: 1.4,
      plus: 1,
      ouverts: [
        { ...o, port: 443, indice: '' },
        { ...o, indice: `a\n\u0000\u202eb${'z'.repeat(5000)}`, autre: 1 },
        o,
        o,
      ],
    }),
    { dureeMs: 1, ouverts: [tcp(80), tcp(443)] },
  );
  assert.equal(
    verifier({ dureeMs: 1, ouverts: [{ ...o, indice: `a\n\u0000\u202eb${'z'.repeat(5000)}` }] }).ouverts[0].indice,
    `a b${'z'.repeat(117)}`,
  );
});

function maison() {
  const db = ouvrir(':memory:'),
    lieu = creerLieu(db, 'Test', '10.99.0.0/28');
  ecrireReglage(db, 'courriel', JSON.stringify({ utilisateur: 'a@b.test', vers: 'a@b.test', fuseau: 'UTC' }));
  const analyser = (id: string, ouverts: unknown[]) => {
    demander(db, lieu, id, 'analyse');
    terminerTache(db, prendre(db, lieu)!, { ouverts, dureeMs: 38_000 });
    return finies(db, lieu, 'analyse', id)[0];
  };
  return {
    db,
    lieu,
    analyser,
    cam: inserer(db, { lieu, nom: 'Caméra', type: 'camera', ip: '10.99.0.6' }),
    tel: inserer(db, { lieu, nom: 'Téléphone', type: 'tel', ip: '10.99.0.5', personnel: true }),
    evts: () =>
      evenements(db)
        .reverse()
        .map((e) => [e.type, e.vif, e.titre, e.brut]),
  };
}
test('journal : une ligne par analyse, une alerte pour un service nouveau, jamais d’e-mail', () => {
  const { db, cam, analyser, evts } = maison(),
    fin = `{${cam}} : analyse terminée`,
    neuf = `{${cam}} : un nouveau service est ouvert`;
  analyser(cam, [tcp(554)]);
  assert.deepEqual(evts(), [['Action', false, fin, 'ports ouverts : 554\ndurée 38 s']]); // première analyse : aucune alerte
  analyser(cam, []); // éteinte : ne sert pas de comparaison
  assert.match(evts()[1][3] as string, /aucun service n’a répondu/);
  assert.equal(evts()[1][1], false);
  const t = analyser(cam, [tcp(554), tcp(80, OK)]);
  assert.deepEqual(evts().slice(2), [
    ['Action', true, fin, 'à revoir\nport 80 : Page web sans chiffrement\nports ouverts : 80, 554\ndurée 38 s'],
    ['Sécurité', true, neuf, 'port 80 : Page web sans chiffrement\nabsent de l’analyse précédente'],
  ]);
  assert.deepEqual(
    (t.resultat as Resultat).services.map((s) => [s.port, s.nouveau]),
    [
      [80, true],
      [554, false],
    ],
  );
  analyser(cam, [tcp(554), tcp(80, OK)]);
  assert.equal(evts().length, 5);
  analyser(cam, [tcp(80, OK), tcp(554), tcp(5555), tcp(23)]);
  assert.match(evts().at(-1)![2] as string, /2 nouveaux services sont ouverts/);
  assert.equal((db.prepare('SELECT count(*) AS n FROM evenement WHERE mail = 1').get() as { n: number }).n, 0);
});
test('un port tiré au hasard qui déménage n’alerte pas', () => {
  const { cam, analyser, evts } = maison(),
    alertes = () => evts().filter((e) => e[0] === 'Sécurité').length;
  analyser(cam, [tcp(49152)]);
  analyser(cam, [tcp(49153)]);
  assert.equal(alertes(), 0);
  analyser(cam, [tcp(49153), tcp(55443)]);
  assert.equal(alertes(), 1);
});
test('un appareil personnel : rien au journal, une date sans heure, rien sans l’accord', () => {
  const { db, tel, analyser, evts } = maison();
  modifierAppareil(db, tel, { analysable: true });
  analyser(tel, [tcp(62078)]);
  const t = analyser(tel, [tcp(62078), tcp(5555)]);
  assert.deepEqual(evts(), []);
  assert.deepEqual(
    (t.resultat as Resultat).services.map((s) => s.nouveau),
    [true, false],
  );
  const l = lireAnalyse(db, tel);
  assert.equal(l.derniere!.resultat.services.length, 2);
  assert.ok(new Date(l.derniere!.fini).toISOString().endsWith('T12:00:00.000Z'));
  assert.equal(l.precedente, null);
  db.prepare("UPDATE tache SET fini = fini + 5000, etat = 'echec'").run();
  assert.ok(new Date(lireAnalyse(db, tel).echec!.fini).toISOString().endsWith('T12:00:00.000Z'));
  db.prepare('UPDATE appareil SET analysable = 0').run();
  assert.deepEqual(lireAnalyse(db, tel), { enCours: null, echec: null, derniere: null, precedente: null, vus: [] });
});
test('lecture : jamais analysé, en cours, échec à côté du dernier résultat, date de la précédente', () => {
  const { db, lieu, cam, analyser } = maison();
  assert.deepEqual(lireAnalyse(db, cam), { enCours: null, echec: null, derniere: null, precedente: null, vus: [] });
  assert.throws(() => lireAnalyse(db, 'parti'), /n’existe plus/);
  const un = analyser(cam, [tcp(554)]);
  analyser(cam, []);
  assert.equal(lireAnalyse(db, cam).precedente, un.fini);
  assert.deepEqual(lireAnalyse(db, cam).derniere!.resultat.services, []);
  analyser(cam, [tcp(554), tcp(0)]); // refusé : le résultat d'avant reste lisible
  const l = lireAnalyse(db, cam);
  assert.match(l.echec!.erreur, /illisible/);
  assert.deepEqual(l.derniere!.resultat.services, []);
  demander(db, lieu, cam, 'analyse');
  assert.equal(lireAnalyse(db, cam).enCours, 'attente');
  prendre(db, lieu);
  assert.equal(lireAnalyse(db, cam).enCours, 'encours');
});
test('une maison injoignable donne un échec, pas un résultat vide', () => {
  const { db, cam, analyser, evts } = maison();
  db.exec('UPDATE lieu SET joignable = 0');
  assert.match(analyser(cam, []).erreur, /ne répondait pas/);
  assert.deepEqual(evts(), []);
  assert.equal(analyser(cam, [tcp(554)]).etat, 'fait');
});
