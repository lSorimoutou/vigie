// Le test de connexion, sur une fausse box locale, et le rapport. Noms et adresses inventés, aucun paquet ne quitte la machine.

import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { type TestContext } from 'node:test';
import { inviter, lier } from '../lib/agents.ts';
import {
  appareils,
  creerLieu,
  ecrireReglage,
  evenements,
  inserer,
  modifierAppareil,
  noter,
  ouvrir,
} from '../lib/base.ts';
import { debitLisible, lireConnexion } from '../lib/connexion.ts';
import { aVerifier, MAJ, messageFamille, noterVerifiee } from '../lib/majs.ts';
import { lireRapport, rapportHtml } from '../lib/rapport.ts';
import { demander, finies, prendre } from '../lib/taches.ts';
import { executerConnexion, fichiersCites, mesurerDebit } from './debit.ts';
import { rappelerMajs } from './index.ts';
import { terminerTache } from './taches.ts';

const T = Date.parse('2026-12-25T12:00:00Z'),
  MIN = 6e4,
  J = 864e5,
  STOP = new AbortController().signal;
async function serveur(ctx: TestContext, repondre: (req: IncomingMessage, res: ServerResponse) => void) {
  const vues: string[] = [],
    s = createServer((req, res) => {
      vues.push(`${req.method} ${req.url}`);
      assert.equal(req.headers.authorization, undefined);
      repondre(req, res);
    }).listen(0, '127.0.0.1');
  await once(s, 'listening');
  ctx.after(() => {
    s.closeAllConnections();
    s.close();
  });
  return { vues, url: `http://127.0.0.1:${(s.address() as AddressInfo).port}/` };
}
const fichier = (req: IncomingMessage, res: ServerResponse, n: number) => {
  res.writeHead(200, { 'content-length': n });
  res.end(req.method === 'HEAD' ? undefined : Buffer.alloc(n));
};

test('débit : seulement les fichiers de la page, sur la même adresse, et 20 Mo au plus', async (ctx) => {
  let envoyes = 0;
  const dehors = await serveur(ctx, (_, res) => res.end('x'));
  const box = await serveur(ctx, (req, res) => {
    if (req.url === '/') {
      res.writeHead(302, { location: '/accueil' }).end();
      return;
    }
    if (req.url === '/accueil') {
      res.end(
        `<script src="${dehors.url}cdn.js"></script><script src="//exemple.test/a.js"></script><a href="/reboot.js">x</a><form action="/login.js"></form><img src="/action?redemarrer=1"><script src=js/app.js?v=1&amp;w=2></script><link rel="stylesheet" href='/petit.css'>`,
      );
      return;
    }
    if (req.url === '/js/app.js?v=1&w=2') {
      if (req.method === 'GET') envoyes++;
      fichier(req, res, 1e6);
      return;
    }
    fichier(req, res, 500);
  });
  const d = await mesurerDebit(box.url, 0, STOP);
  assert.ok(d && d > 1e6);
  assert.ok(envoyes >= 20 && envoyes <= 25, `${envoyes} fichiers d’un Mo`);
  assert.deepEqual(dehors.vues, []);
  assert.deepEqual([...new Set(box.vues)].sort(), [
    'GET /',
    'GET /accueil',
    'GET /js/app.js?v=1&w=2',
    'HEAD /js/app.js?v=1&w=2',
    'HEAD /petit.css',
  ]);
});
test('débit : une redirection vers une autre adresse n’est pas suivie', async (ctx) => {
  const dehors = await serveur(ctx, (_, res) => res.end('<script src="/a.js"></script>'));
  const box = await serveur(ctx, (req, res) => {
    if (req.url === '/') res.end('<script src="/a.js"></script>');
    else res.writeHead(302, { location: `${dehors.url}a.js` }).end();
  });
  const page = await serveur(ctx, (_, res) => {
    res.writeHead(302, { location: dehors.url }).end();
  });
  assert.equal(await mesurerDebit(box.url, 0, STOP), null);
  assert.equal(await mesurerDebit(page.url, 0, STOP), null);
  assert.deepEqual(dehors.vues, []);
});
test('débit : rien d’inventé quand les fichiers sont trop petits, absents, ou sans page web', async (ctx) => {
  const box = (n: number) =>
    serveur(ctx, (req, res) => {
      if (req.url === '/') res.end('<script src="/a.js"></script>');
      else fichier(req, res, n);
    });
  assert.equal(await mesurerDebit((await box(5000)).url, 140, STOP, 300), null); // on mesurerait l'attente
  assert.ok(await mesurerDebit((await box(5000)).url, 0, STOP, 1000)); // le même fichier, sans attente
  assert.equal(await mesurerDebit((await box(0)).url, 0, STOP, 100), null);
  assert.equal(await mesurerDebit((await serveur(ctx, (_, res) => res.end('bonjour'))).url, 0, STOP), null);
  assert.equal(await mesurerDebit('http://127.0.0.1:1/', 0, STOP), null);
});
test('débit : une ligne lente s’arrête au temps prévu, et une page piégée ne bloque pas', async (ctx) => {
  const box = await serveur(ctx, (req, res) => {
    if (req.url === '/') {
      res.end('<script src="/a.js"></script>');
      return;
    }
    res.writeHead(200, { 'content-length': 50e6 });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const i = setInterval(() => res.write(Buffer.alloc(20_000)), 20);
    res.on('close', () => clearInterval(i));
  });
  const debut = Date.now(),
    d = await mesurerDebit(box.url, 0, STOP, 500);
  assert.ok(Date.now() - debut < 2000);
  assert.ok(d && d > 5e6 && d < 60e6, `${d}`); // 4 fois 20 Ko toutes les 20 ms : 32 Mbit/s
  const t = Date.now();
  fichiersCites('<img '.repeat(60_000), new URL('http://127.0.0.1/'));
  assert.ok(Date.now() - t < 1000);
  assert.equal(
    fichiersCites(Array.from({ length: 100 }, (_, i) => `<img src="${i}.png">`).join(''), new URL('http://127.0.0.1/'))
      .length,
    24,
  );
  await assert.rejects(mesurerDebit(box.url, 0, AbortSignal.timeout(50), 5000)); // le collecteur garde la main
});
test('box muette : un échec clair, sans essayer le débit', async () => {
  await assert.rejects(
    executerConnexion('10.99.0.1', STOP, async () => null),
    /ne répond pas/,
  );
});

function maison() {
  const db = ouvrir(':memory:'),
    lieu = creerLieu(db, 'Maison des Tilleuls', '10.99.0.0/24');
  return { db, lieu, box: appareils(db, lieu).find((a) => a.type === 'box')!.id };
}
const mesurer = (m: ReturnType<typeof maison>, brut: unknown) => {
  demander(m.db, m.lieu, null, 'connexion');
  terminerTache(m.db, prendre(m.db, m.lieu)!, brut);
  return lireConnexion(m.db, m.lieu);
};
const vpn = (latence: number, debit: number | null, pertes = 0) => ({ source: 'vpn', latence, pertes, debit });

test('mesure : journal, habitude de même source, jugement', () => {
  const m = maison();
  assert.equal(lireConnexion(m.db, m.lieu).derniere, null);
  assert.equal(lireConnexion(m.db, 'inconnu').derniere, null);
  let c = mesurer(m, vpn(142.4, 18.2e6));
  assert.deepEqual(
    [c.titre, c.derniere!.latence, c.derniere!.debitTexte, c.habitude],
    ['La connexion répond', 142, '18 Mbit/s', null],
  );
  const e = evenements(m.db)[0];
  assert.deepEqual(
    [e.type, e.titre, e.vif, e.brut],
    [
      'Action',
      'Test de connexion',
      false,
      'latence 142 ms\npertes 0 %\ndébit 18 Mbit/s, mesuré depuis le serveur de Vigie',
    ],
  );
  mesurer(m, vpn(138, null));
  mesurer(m, vpn(139, 19e6));
  c = mesurer(m, vpn(140, 18e6));
  assert.deepEqual(
    [c.titre, c.habitude, c.historique.length],
    ['La connexion est comme d’habitude', { latence: 139, pertes: 0, debitTexte: null }, 3],
  );
  assert.match(mesurer(m, vpn(320, 18e6)).titre, /plus lente/);
  assert.match(mesurer(m, vpn(140, 5e6)).titre, /plus lente/);
  assert.match(mesurer(m, vpn(140, 18e6, 12)).titre, /instable/);
  c = mesurer(m, { source: 'agent', latence: 12, pertes: 0, debit: 310e6 }); // dans la maison : rien à comparer avec les mesures par le VPN
  assert.deepEqual([c.titre, c.habitude, c.derniere!.debitTexte], ['La connexion répond', null, '310 Mbit/s']);
  assert.match(evenements(m.db)[0].brut, /dans la maison par l’agent/);
  assert.deepEqual(
    [debitLisible(4.24e6), debitLisible(1.2e9), debitLisible(3e4), debitLisible(9.97e6)],
    ['4,2 Mbit/s', '1,2 Gbit/s', 'moins de 0,1 Mbit/s', '10 Mbit/s'],
  );
});
test('mesure illisible : refusée, rien au journal, l’ancienne reste', () => {
  const m = maison();
  mesurer(m, vpn(140, 18e6));
  const n = evenements(m.db).length;
  for (const x of [
    null,
    'x',
    {},
    vpn(-1, 1),
    vpn(NaN, 1),
    vpn(140, 1e15),
    vpn(140, 1, 101),
    { ...vpn(1, 1), source: '<b>' },
    { ...vpn(1, 1), latence: '12' },
    { source: 'agent', latence: 1, pertes: 0 },
  ]) {
    const c = mesurer(m, x);
    assert.match(c.echec!.erreur, /illisible/);
    assert.equal(c.derniere!.latence, 140);
  }
  assert.equal(evenements(m.db).length, n);
  assert.equal(finies(m.db, m.lieu, 'connexion')[0].etat, 'echec');
  assert.equal(mesurer(m, vpn(141, 1e6)).echec, null);
});

/** Une maison suivie depuis longtemps, calme, avec les alertes réglées. */
function calme() {
  const m = maison(),
    { db, lieu } = m;
  modifierAppareil(db, m.box, { champs: [{ nom: MAJ, valeur: '2026-12-01' }] });
  db.prepare('UPDATE appareil SET vu = ?, etat = ?').run(T - 90 * J, 'ligne');
  db.prepare('UPDATE lieu SET vu_a = ?, inventorie = 1').run(T);
  ecrireReglage(db, 'collecteur_vu', String(T));
  ecrireReglage(db, 'courriel', JSON.stringify({ utilisateur: 'a@b.test', vers: 'a@b.test', fuseau: 'UTC' }));
  const evt = (
    il_y_a: number,
    type: 'Panne' | 'Retour' | 'Lieu injoignable' | 'Connexion' | 'Volume' | 'Sécurité' | 'Honeypot' | 'Surveillance',
    appareil: string | null,
    titre = 'x',
    brut = 'x',
    vif = true,
  ) => noter(db, { lieu, appareil, type, vif, titre, brut, t: T - il_y_a });
  return {
    ...m,
    evt,
    evts: () => evenements(db),
    r: () => lireRapport(db, lieu, T)!.rapport,
    texte: () => JSON.stringify(lireRapport(db, lieu, T)),
  };
}
test('mises à jour des objets : six mois, jamais un appareil personnel, un rappel par trimestre', () => {
  const m = calme(),
    { db, lieu } = m,
    jamais = () => m.evts().filter((e) => e.type === 'Mise à jour').length,
    date = (id: string, valeur: string) =>
      modifierAppareil(db, id, {
        champs: [
          { nom: 'Note', valeur: 'gardée' },
          { nom: MAJ, valeur },
        ],
      });
  rappelerMajs(db, T);
  assert.equal(jamais(), 0); // la box est vérifiée
  const cam = inserer(db, { lieu, nom: 'Caméra', type: 'camera', ip: '10.99.0.21', etat: 'ligne' }),
    app = (id: string) => appareils(db, lieu).find((a) => a.id === id)!;
  for (const x of [
    { type: 'tel' as const, personnel: true },
    { type: 'camera' as const, personnel: true },
    { type: 'inconnu' as const },
    { type: 'camera' as const, nouveau: true },
    { type: 'serveur' as const },
  ])
    assert.equal(aVerifier(app(inserer(db, { lieu, nom: 'x', ...x })), T), false);
  for (const [v, r] of [
    ['', true],
    ['hier', true],
    ['2026-13-45', true],
    ['2026-12-20', false],
    ['2026-07-01', false],
    ['2026-06-01', true],
  ] as const) {
    date(cam, v);
    assert.equal(aVerifier(app(cam), T), r, v);
  }
  assert.deepEqual(noterVerifiee(app(cam).champs, '2026-12-25'), [
    { nom: 'Note', valeur: 'gardée' },
    { nom: MAJ, valeur: '2026-12-25' },
  ]);
  assert.match(messageFamille(app(cam)), /« Caméra » \(caméra\)[^]*1\. [^]*4\. /);
  rappelerMajs(db, T);
  rappelerMajs(db, T + 80 * J);
  assert.equal(jamais(), 1);
  rappelerMajs(db, T + 91 * J);
  assert.equal(jamais(), 2);
  const neuf = maison();
  db.prepare('UPDATE lieu SET vu_a = 1').run();
  rappelerMajs(neuf.db);
  assert.equal(evenements(neuf.db).filter((e) => e.type === 'Mise à jour').length, 0);
});
test('rapport : la machine de l’agent, sans la nommer', () => {
  const m = calme(),
    { db, lieu } = m;
  ecrireReglage(db, 'porte', JSON.stringify({ ouverte: true, programme: true, version: '0.7.0' }));
  const { id } = lier(
    db,
    { code: inviter(db, lieu, T), nom: 'pc-de-zoe', systeme: 'linux-amd64', version: '0.6.0' },
    T,
  )!;
  db.prepare('UPDATE agent SET donnees = ? WHERE id = ?').run(
    JSON.stringify({ systeme: { nom: 'Debian', auto: false, attente: 2, securite: 1, redemarrage: true, listes: T } }),
    id,
  );
  assert.deepEqual(
    m.r().aFaire.map((f) => f.titre),
    [
      'Activer les mises à jour de sécurité de la machine de l’agent',
      'Redémarrer la machine de l’agent',
      'Mettre à jour l’agent',
    ],
  );
  assert.ok(!m.texte().includes('zoe'));
});
test('rapport calme, puis pannes : nombre, durée, cause', () => {
  const m = calme(),
    { db, lieu, box, evt } = m;
  assert.equal(m.r().resume, 'La maison va bien. Rien à faire.');
  assert.deepEqual(m.r().importants, [{ nom: 'Box', etat: 'En ligne', pannes: 'Aucune' }]);
  const rep = inserer(db, {
      lieu,
      nom: 'Répéteur',
      type: 'repeteur',
      ip: '10.99.0.7',
      important: true,
      etat: 'ligne',
      parent: box,
    }),
    cam = inserer(db, {
      lieu,
      nom: 'Caméra',
      type: 'camera',
      ip: '10.99.0.21',
      important: true,
      etat: 'ligne',
      parent: rep,
    });
  for (const x of [rep, cam]) modifierAppareil(db, x, { champs: [{ nom: MAJ, valeur: '2026-12-01' }] });
  evt(40 * J, 'Panne', rep);
  evt(39 * J, 'Retour', rep); // trop ancien
  evt(9 * J, 'Panne', rep, 'x', `3 absences de suite\ntouchés : {${cam}}`);
  evt(9 * J - 15 * MIN, 'Retour', rep);
  evt(5 * J, 'Panne', rep);
  evt(5 * J - 2 * MIN, 'Retour', rep);
  const ligne = (nom: string) => m.r().importants.find((x) => x.nom === nom)!;
  assert.equal(ligne('Répéteur').pannes, '2, dont une de 18 min');
  assert.equal(ligne('Caméra').pannes, 'Une à cause de « Répéteur »');
  assert.equal(m.r().aFaire.length, 0);
  // Le répéteur retombe, la caméra avec : une seule chose à faire, sur la cause.
  evt(20 * MIN, 'Panne', rep, 'x', `touchés : {${cam}}`);
  db.prepare("UPDATE appareil SET etat = 'panne' WHERE id IN (?, ?)").run(rep, cam);
  assert.equal(m.r().resume, 'Un appareil est en panne. Une chose à faire.');
  assert.deepEqual([m.r().aFaire[0].titre, m.r().aFaire[0].id], ['Remettre en marche « Répéteur »', rep]);
  assert.equal(ligne('Répéteur').pannes, '3, dont une de 18 min. En panne depuis environ 23 min');
  assert.equal(ligne('Caméra').etat, 'Touché par une panne');
  // Le relais s'éteint : ce n'est la panne de personne.
  evt(5 * MIN, 'Lieu injoignable', null);
  db.prepare('UPDATE lieu SET joignable = 0').run();
  assert.equal(m.r().aFaire.length, 0);
  assert.match(m.r().resume, /^La maison est injoignable en ce moment\./);
  assert.match(ligne('Répéteur').etat, /dernier état connu/);
  assert.ok(
    m
      .r()
      .limites.some((x) => /une fois, 5 min en tout.*normal si la maison passe par un relais VPN qui s’éteint/.test(x)),
  );
  ecrireReglage(db, 'collecteur_vu', String(T - J));
  assert.match(m.r().resume, /surveillance est arrêtée/);
});
test('rapport : à faire dans l’ordre, vitesse, mises à jour, limites', () => {
  const m = calme(),
    { db, lieu, evt } = m;
  const cam = inserer(db, { lieu, nom: 'Caméra', type: 'camera', ip: '10.99.0.21', etat: 'ligne' }),
    neuf = inserer(db, { lieu, nom: 'appareil-7f3c', type: 'inconnu', ip: '10.99.0.63', nouveau: true, etat: 'ligne' });
  const analyser = (resultat: unknown) => {
    demander(db, lieu, cam, 'analyse');
    const t = prendre(db, lieu)!;
    db.prepare("UPDATE tache SET etat = 'fait', resultat = ? WHERE id = ?").run(JSON.stringify(resultat), t.id);
  };
  for (const x of [
    null,
    { services: [] },
    {
      services: [
        { port: 80, nom: 'Page web', risque: 'normal' },
        { port: 9, nom: 'Service non reconnu', risque: 'inconnu' },
      ],
    },
  ]) {
    analyser(x);
    assert.ok(!m.r().aFaire.some((f) => f.page === 'analyse'));
  }
  analyser({
    services: [
      { nom: 'Page de réglages sans chiffrement', faire: 'active « HTTPS » dans l’app.', port: 80, risque: 'revoir' },
    ],
  });
  evt(J, 'Volume', cam, `{${cam}} : 3,8 Go envoyés en une journée`, '24 décembre\nd’habitude, environ 300 Mo par jour');
  evt(20 * J, 'Volume', cam, `{${cam}} : 9 Go envoyés en une journée`);
  evt(2 * J, 'Sécurité', cam, `{${cam}} : un nouveau service est ouvert`);
  evt(3 * J, 'Sécurité', cam, `{${cam}} : ancien`);
  evt(2 * J, 'Honeypot', neuf, `{${neuf}} a touché le honeypot`);
  evt(J, 'Honeypot', cam, 'autorisé', 'x', false);
  db.prepare("DELETE FROM reglage WHERE cle = 'courriel'").run();
  const r = m.r();
  assert.deepEqual(
    r.aFaire.map((f) => [f.titre, f.page]),
    [
      ['Regarder le contact avec le honeypot', 'alertes'],
      ['Caméra : un nouveau service est ouvert', 'analyse'],
      ['Reconnaître « appareil-7f3c »', 'carte'],
      ['Caméra : Page de réglages sans chiffrement', 'analyse'],
      ['Comprendre l’envoi de « Caméra »', 'carte'],
      ['Activer les alertes par e-mail', 'reglages'],
      ['Vérifier les mises à jour de « Caméra »', 'reglages'],
    ],
  );
  assert.match(r.resume, /alerte de sécurité est à regarder\. Sept choses à faire\./);
  assert.match(r.aFaire[4].detail, /^3,8 Go envoyés en une journée, contre 300 Mo d’habitude\./);
  evt(3 * J, 'Connexion', null, 'Connexion lente ou instable');
  evt(3 * J - 25 * MIN, 'Connexion', null, 'Connexion revenue à la normale', 'x', false);
  evt(J, 'Surveillance', null, 'Surveillance de nouveau en marche', 'arrêtée pendant environ 3 h\nrien', false);
  mesurer(m, vpn(142, 18e6));
  modifierAppareil(db, cam, { champs: [{ nom: 'Mises à jour automatiques vérifiées', valeur: '2026-12-20' }] });
  const s = m.r();
  assert.match(s.vitesse.join(' '), /18 Mbit\/s, 142 ms.*une fois en 30 jours, pendant 25 min.*pas celui de la fibre/);
  assert.ok(s.limites.some((x) => x.includes('arrêtée une fois (3 h)')));
  // Le service nouveau est déjà dans les points à revoir : une seule ligne, celle qui dit quoi faire.
  analyser({ services: [{ nom: 'Telnet', faire: 'coupe-le.', port: 23, risque: 'revoir', nouveau: true }] });
  const u = m.r().aFaire.map((f) => f.titre);
  assert.ok(u.includes('Caméra : Telnet') && !u.includes('Caméra : un nouveau service est ouvert'));
  assert.deepEqual(
    s.majAuto.map((x) => [x.noms, x.fait]),
    [
      ['Caméra', true],
      ['Box', true],
    ],
  );
  assert.match(s.majAuto[0].detail, /20 décembre 2026/);
});
test('rapport : aucun appareil personnel, ni nom, ni compte, ni adresse matérielle', () => {
  const m = calme(),
    { db, lieu, box, evt } = m,
    avant = m.r();
  const tel = inserer(db, {
    lieu,
    nom: 'Téléphone de Zoé',
    type: 'tel',
    ip: '10.99.0.52',
    important: true,
    nouveau: true,
    personnel: true,
    etat: 'silencieux',
    parent: box,
  });
  const pc = inserer(db, {
    lieu,
    nom: 'Portable de Zoé',
    type: 'ordi',
    ip: '10.99.0.41',
    important: true,
    nouveau: true,
    etat: 'panne',
  }); // case jamais cochée : personnel quand même
  modifierAppareil(db, tel, {
    analysable: true,
    champs: [{ nom: 'Mises à jour automatiques vérifiées', valeur: '2026-12-20' }],
  });
  demander(db, lieu, tel, 'analyse');
  const t = prendre(db, lieu)!;
  db.prepare("UPDATE tache SET etat = 'fait', resultat = ? WHERE id = ?").run(
    JSON.stringify({ services: [{ nom: 'Port ouvert', faire: 'x', port: 1, risque: 'revoir' }] }),
    t.id,
  );
  evt(J, 'Panne', pc, `{${pc}} : en panne`, `touchés : {${tel}}`);
  evt(J, 'Volume', pc, `{${pc}} : 3 Go envoyés en une journée`);
  evt(J, 'Connexion', pc, `{${pc}} : lent`);
  assert.deepEqual(m.r(), avant); // rien n'a bougé, donc rien ne se devine
  evt(J, 'Honeypot', tel, `{${tel}} a touché le honeypot`);
  evt(J, 'Sécurité', null, `{${pc}} fouille le réseau`);
  evt(J, 'Sécurité', tel, `{${tel}} fouille le réseau`);
  assert.deepEqual(
    m.r().aFaire.map((f) => f.titre),
    ['Regarder le contact avec le honeypot', 'Regarder une alerte de sécurité'],
  );
  for (const x of ['Zoé', tel, pc]) assert.ok(!m.texte().includes(x), x);
  inserer(db, { lieu, nom: 'cam 02:00:00:00:00:21 x', type: 'camera', important: true });
  evt(J, 'Sécurité', null, '02-00-00-00-00-63 distribue des adresses');
  assert.ok(!/02[:-]00/.test(m.texte()));
  assert.match(m.texte(), /adresse masquée/);
});
test('rapport HTML : tout est échappé, rien ne vient d’ailleurs', () => {
  const m = calme(),
    { db, lieu, evt } = m,
    mechant = `"><script>alert(1)</script><img src=x onerror='a'>&`;
  db.prepare('UPDATE lieu SET nom = ?').run(mechant);
  const id = inserer(db, { lieu, nom: mechant, type: 'camera', ip: '10.99.0.21', important: true, etat: 'ligne' });
  evt(J, 'Sécurité', id, `{${id}} : ${mechant}`);
  inserer(db, { lieu, nom: mechant, type: 'inconnu', nouveau: true });
  const { html } = lireRapport(db, lieu, T)!;
  assert.ok(!/<script|<img|<a |<link|javascript:|onerror='|https?:|@import|url\(/i.test(html));
  assert.ok(html.includes('&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;&lt;img src=x onerror=&#39;a&#39;&gt;&amp;'));
  assert.match(html, /default-src 'none'/);
  assert.match(html, /prefers-color-scheme:dark/);
  assert.match(html, /@media print/);
  assert.match(html, /Les appareils personnels ne figurent pas dans les rapports\./);
  const v = {
    lieu: mechant,
    date: mechant,
    periode: mechant,
    vide: false,
    calme: true,
    etat: mechant,
    resume: mechant,
    chiffres: [{ n: 1, nom: mechant }],
    aFaire: [{ titre: mechant, detail: mechant, page: 'carte' as const }],
    importants: [{ nom: mechant, etat: mechant, pannes: mechant }],
    vitesse: [mechant],
    majAuto: [{ noms: mechant, detail: mechant, fait: true }],
    limites: [mechant],
  };
  assert.equal(rapportHtml(v).split('&lt;script&gt;').length - 1, 15);
  assert.ok(!rapportHtml(v).includes('<script'));
});
test('rapport sans données, ou lieu inconnu', () => {
  const { db, lieu } = maison(),
    r = lireRapport(db, lieu, T)!;
  assert.ok(r.rapport.vide);
  assert.equal(r.rapport.resume, 'Rien à résumer pour l’instant.');
  assert.match(r.html, /encore rien vu/);
  assert.equal(lireRapport(db, 'non', T), null);
});
