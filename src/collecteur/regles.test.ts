// Les règles d'alerte : le niveau, les seuils, les exceptions, et ce qu'un agent peut apporter de nouveau.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { inviter, lier } from '../lib/agents.ts';
import { DEPART, FAITS, type Fait, preciser } from '../lib/alertes.ts';
import {
  appareils,
  creerLieu,
  ecrireReglage,
  evenements,
  fusionner,
  inserer,
  modifierAppareil,
  noter,
  ouvrir,
} from '../lib/base.ts';
import { apercu, creerRegle, lireRegles, modifierRegle, retablirRegles, supprimerRegle } from '../lib/moteur.ts';
import { recevoir } from './reception.ts';

const T0 = Date.parse('2026-03-10T10:00:00Z'),
  MIN = 60_000,
  JOUR = 864e5,
  mac = (n: number) => `02:00:00:00:00:${n.toString(16).padStart(2, '0')}`.toUpperCase();
function maison() {
  const db = ouvrir(':memory:'),
    lieu = creerLieu(db, 'Test', '10.99.0.0/24', 'agent');
  ecrireReglage(db, 'courriel', '{}');
  ecrireReglage(db, 'porte', JSON.stringify({ ouverte: true, programme: true, version: '0.7.0' }));
  const cam = inserer(db, { lieu, nom: 'Caméra', type: 'camera', ip: '10.99.0.21' }),
    pc = inserer(db, { lieu, nom: 'PC', type: 'serveur', ip: '10.99.0.40' });
  const dernier = () => {
    const e = evenements(db)[0];
    return [
      e.niveau,
      e.regle,
      e.vif,
      (db.prepare('SELECT mail FROM evenement WHERE id = ?').get(e.id) as { mail: number }).mail,
    ];
  };
  const arriver = (fait: Fait, plus: Partial<Parameters<typeof noter>[1]> = {}) => {
    noter(db, { lieu, appareil: cam, type: 'Sécurité', vif: true, fait, titre: 'x', brut: '', t: T0, ...plus });
    return dernier();
  };
  const { cle } = lier(db, { code: inviter(db, lieu, T0), nom: 'a', systeme: 'linux-amd64', version: '0.7.0' }, T0)!;
  const vus = [
    [1, 1],
    [21, 21],
    [40, 40],
    [52, 52],
  ].map(([n, m]) => ({ ip: `10.99.0.${n}`, mac: mac(m), nom: n === 52 ? 'iphone-a' : '', latence: 3, ports: [] }));
  const envoyer = (plus: object, t = T0) =>
      recevoir(db, cle, { version: '0.7.0', t, complet: false, internet: true, appareils: [], ...plus }, t),
    releve = (t: number, plus: object = {}, l: object[] = vus) =>
      envoyer({ complet: true, box: { ms: 2, pertes: 0 }, appareils: l, ...plus }, t);
  return {
    db,
    lieu,
    cam,
    pc,
    arriver,
    envoyer,
    releve,
    vus,
    evts: (type?: string) => evenements(db).filter((e) => !type || e.type === type),
  };
}

test('règles de départ : un nouvel appareil est faible, un scan nmap est critique', () => {
  const m = maison();
  assert.deepEqual(
    new Set(lireRegles(m.db).map((r) => r.fait)),
    new Set(Object.keys(FAITS).filter((f) => f !== 'trame')),
  ); // chaque fait a la sienne, sauf le journal du réseau : à toi de dire quoi suivre
  assert.deepEqual(m.arriver('nouveau', { type: 'Nouvel appareil' }), [1, 'nouveau', true, 1]);
  assert.deepEqual(m.arriver('balayage', { n: 200 }), [3, 'balayage', true, 1]);
  assert.deepEqual(m.arriver('ports', { brut: 'signature de NMAP' }), [4, 'nmap', true, 1]);
  assert.deepEqual(m.arriver('annonce', { type: 'Changement' }), [0, 'annonce', false, 0]);
  assert.deepEqual(m.arriver('service', { sansMail: true }), [2, 'service', true, 0]);
  assert.deepEqual(m.arriver('panne', { type: 'Panne' }), [1, 'panne', true, 0]);
  modifierAppareil(m.db, m.cam, { important: true });
  assert.deepEqual(m.arriver('panne', { type: 'Panne' }), [2, 'panne-importante', true, 1]);
  noter(m.db, { lieu: m.lieu, appareil: m.cam, type: 'Action', vif: false, titre: 'y', brut: '' });
  assert.equal(evenements(m.db)[0].niveau, 0);
});
test('règle : qui, sauf, mot, heures et appareil autorisé', () => {
  const m = maison();
  for (const r of DEPART) supprimerRegle(m.db, r.id);
  assert.deepEqual(m.arriver('balayage'), [0, '', false, 0]); // sans règle : dans le journal, sans plus
  const id = creerRegle(m.db, { fait: 'balayage', nom: 'La mienne', niveau: 3 }),
    oui = [3, id, true, 1],
    non = [0, '', false, 0],
    regler = (d: object) => {
      modifierRegle(m.db, id, { qui: '', sauf: [], contient: '', de: 0, a: 0, seuil: 1, actif: true, ...d });
      return m.arriver('balayage', { n: 50, brut: 'Été chaud' });
    };
  assert.deepEqual(regler({}), oui);
  assert.deepEqual(regler({ actif: false }), non);
  assert.deepEqual(m.arriver('dhcp'), non);
  assert.deepEqual(regler({ qui: m.cam }), oui);
  assert.deepEqual(regler({ qui: m.pc }), non);
  assert.deepEqual(regler({ qui: 'important' }), non);
  assert.deepEqual(regler({ qui: 'inconnu' }), non);
  assert.deepEqual(m.arriver('balayage', { appareil: null }), oui);
  assert.deepEqual(regler({ sauf: [m.cam] }), non);
  assert.deepEqual(regler({ sauf: [m.pc, 'nimporte'] }), oui);
  assert.deepEqual(lireRegles(m.db)[0].sauf, [m.pc]);
  assert.deepEqual(regler({ contient: 'ete' }), oui);
  assert.deepEqual(regler({ contient: 'hiver' }), non);
  assert.deepEqual(regler({ de: 22, a: 6, fuseau: 'UTC' }), non);
  assert.deepEqual(regler({ de: 22, a: 11, fuseau: 'UTC' }), oui);
  assert.deepEqual(regler({ de: 11, a: 12, fuseau: 'Europe/Paris' }), oui); // 10 h UTC, 11 h à Paris
  assert.deepEqual(regler({ seuil: 51 }), non);
  assert.deepEqual(regler({ seuil: 50 }), oui);
  modifierAppareil(m.db, m.cam, { autorise: true });
  assert.deepEqual(regler({}), non);
});
test('règle : tant de fois en tant de minutes', () => {
  const m = maison(),
    autre = (t: number, appareil = m.pc) => m.arriver('nouveau', { type: 'Nouvel appareil', t, appareil })[1];
  assert.deepEqual(
    [autre(T0), autre(T0 + MIN, m.cam), autre(T0 + 59 * MIN), autre(T0 + 200 * MIN)],
    ['nouveau', 'nouveau', 'nouveaux', 'nouveau'],
  ); // toute la maison compte
  const id = creerRegle(m.db, { fait: 'panne', nom: 'Instable', niveau: 3, seuil: 3, minutes: 60 }),
    p = (t: number, appareil: string) => m.arriver('panne', { type: 'Panne', t, appareil })[1] === id;
  assert.deepEqual(
    [p(T0 + JOUR, m.cam), p(T0 + JOUR + MIN, m.pc), p(T0 + JOUR + 2 * MIN, m.cam), p(T0 + JOUR + 3 * MIN, m.cam)],
    [false, false, false, true],
  ); // ici, chaque appareil pour lui-même
  assert.deepEqual(
    [apercu(m.db, id, T0 + 2 * JOUR).n, apercu(m.db, 'nouveaux', T0 + 2 * JOUR).n, apercu(m.db, id, T0 + 40 * JOUR).n],
    [1, 1, 0],
  );
  assert.match(
    preciser(lireRegles(m.db).find((r) => r.id === id)!, () => undefined),
    /^Au moins 3 fois en 60 min\.$/,
  );
});
test('changer les règles : chaque champ vérifié, supprimer et remettre, une fiche réunie garde ses règles', () => {
  const m = maison(),
    refus = (d: object, mot: RegExp) =>
      assert.throws(() => modifierRegle(m.db, 'balayage', d as Record<string, unknown>), mot);
  refus({ nom: ' ' }, /nom/);
  refus({ fait: '__proto__' }, /surveille/);
  refus({ niveau: 5 }, /niveau/);
  refus({ niveau: '3' }, /niveau/);
  refus({ seuil: 0 }, /seuil/);
  refus({ minutes: 1e9 }, /durée/);
  refus({ de: 24 }, /heure/);
  refus({ qui: 'x' }, /n’existe plus/);
  refus({ actif: 'oui' }, /incomplète/);
  refus({ sauf: 'x' }, /incomplète/);
  assert.throws(() => creerRegle(m.db, { nom: 'x' }), /surveille/);
  assert.throws(() => modifierRegle(m.db, 'zzz', {}), /n’existe plus/);
  assert.throws(() => supprimerRegle(m.db, 'zzz'), /n’existe plus/);
  const id = creerRegle(m.db, { fait: 'dhcp', nom: 'La mienne', sauf: [m.pc], qui: m.pc }),
    r = lireRegles(m.db).find((x) => x.id === id)!;
  supprimerRegle(m.db, id);
  assert.equal(creerRegle(m.db, r), id);
  assert.deepEqual(
    lireRegles(m.db).find((x) => x.id === id),
    r,
  );
  assert.notEqual(creerRegle(m.db, r), id);
  fusionner(m.db, m.pc, m.cam);
  assert.deepEqual(
    [lireRegles(m.db).find((x) => x.id === id)!.qui, lireRegles(m.db).find((x) => x.id === id)!.sauf],
    [m.cam, [m.cam]],
  );
  supprimerRegle(m.db, 'nmap');
  modifierRegle(m.db, 'balayage', { niveau: 0, nom: 'Autre' });
  retablirRegles(m.db);
  assert.deepEqual(
    lireRegles(m.db)
      .filter((x) => DEPART.some((y) => y.id === x.id))
      .sort((a, b) => a.id.localeCompare(b.id)),
    [...DEPART].sort((a, b) => a.id.localeCompare(b.id)),
  );
  assert.ok(lireRegles(m.db).some((x) => x.id === id));
  for (let i = lireRegles(m.db).length; i < 100; i++) creerRegle(m.db, { fait: 'dhcp', nom: 'x' });
  assert.throws(() => creerRegle(m.db, { fait: 'dhcp', nom: 'x' }), /Cent/);
});
test('une base d’avant garde ses alertes coupées et donne un niveau au passé', () => {
  const m = maison(),
    db = m.db;
  for (const [type, titre, brut] of [
    ['Honeypot', 'h', 'origine : x\ntentatives : 12 en 3 s'],
    ['Sécurité', '{a} cherche les autres machines du réseau', ''],
    ['Panne', 'p', ''],
  ] as const)
    noter(db, { lieu: m.lieu, appareil: m.cam, type, vif: true, titre, brut, t: T0 });
  const fichier = join(mkdtempSync(join(tmpdir(), 'vigie-')), 'v7.db');
  db.exec(`VACUUM INTO '${fichier}'`);
  const v7 = ouvrir(fichier);
  v7.exec(
    `DROP INDEX evenement_statut; ALTER TABLE evenement DROP COLUMN statut; ALTER TABLE evenement DROP COLUMN suivi; ALTER TABLE evenement DROP COLUMN niveau; ALTER TABLE evenement DROP COLUMN fait; ALTER TABLE evenement DROP COLUMN regle; ALTER TABLE evenement DROP COLUMN n; ALTER TABLE appareil DROP COLUMN annonces; DROP TABLE regle; PRAGMA user_version = 7; UPDATE evenement SET vif = 1`,
  );
  ecrireReglage(v7, 'alertes', '{"securite":false,"volume":true}');
  ecrireReglage(v7, 'mail_injoignable', '1');
  v7.close();
  const n = ouvrir(fichier);
  rmSync(fichier, { force: true });
  assert.deepEqual(
    (n.prepare("SELECT niveau, fait, n FROM evenement WHERE type <> 'Action' ORDER BY id").all() as object[]).map((x) =>
      Object.values(x),
    ),
    [
      [3, 'honeypot', 12],
      [3, 'balayage', 1],
      [1, 'panne', 1],
    ],
  );
  const mail = Object.fromEntries(lireRegles(n).map((r) => [r.id, r.mail]));
  assert.deepEqual(
    [mail.balayage, mail.nmap, mail.injoignable, mail.volume, mail.honeypot, mail.panne],
    [false, false, true, true, true, false],
  );
  assert.equal(n.prepare("SELECT 1 FROM reglage WHERE cle = 'alertes'").get(), undefined);
  n.close();
});

test('agent : scan nmap, portes essayées, box usurpée', () => {
  const m = maison();
  m.releve(T0 + MIN);
  m.releve(T0 + 2 * MIN);
  const t = T0 + 3 * MIN,
    alerter = (x: object, q = t) =>
      m.envoyer({ alertes: [{ t: q, ip: '10.99.0.40', mac: mac(40), ports: 100, secondes: 4, ...x }] }, q).alerte;
  assert.ok(alerter({ genre: 'ports' }));
  assert.deepEqual(
    [m.evts('Sécurité')[0].titre, m.evts('Sécurité')[0].niveau],
    [`{${m.pc}} essaie les portes de l’agent`, 3],
  );
  assert.ok(alerter({ genre: 'ports', nmap: true }, t + 10_000));
  assert.deepEqual([m.evts('Sécurité')[0].titre, m.evts('Sécurité')[0].niveau], [`{${m.pc}} a lancé un scan nmap`, 4]);
  assert.ok(alerter({ genre: 'balayage', adresses: 254 }, t + 20_000));
  assert.equal(m.evts('Sécurité')[0].niveau, 3); // chercher des adresses n'est pas signé
  const box = appareils(m.db).find((a) => a.type === 'box')!.id,
    usurper = (x: object, k: number) =>
      alerter({ genre: 'usurpation', ip: '10.99.0.1', avant: mac(1), ...x }, t + k * 30_000);
  assert.ok(!usurper({ avant: '' }, 1));
  assert.ok(!usurper({ ip: '10.99.0.9' }, 2));
  assert.ok(usurper({}, 3));
  const e = m.evts('Sécurité')[0];
  assert.deepEqual([e.appareil, e.niveau], [box, 4]);
  assert.match(e.brut, new RegExp(`même adresse MAC que : \\{${m.pc}\\}`));
  assert.ok(!alerter({ genre: 'virus' }, t + 400_000));
});
test('honeypot : ce qu’il demande est gardé, et le niveau monte s’il insiste', () => {
  const m = maison();
  m.releve(T0 + MIN);
  m.releve(T0 + 2 * MIN);
  const toucher = (k: number, x: object = {}) =>
    m.envoyer(
      {
        honeypot: [
          {
            t: T0 + (3 + k) * MIN,
            ip: '10.99.0.40',
            service: 'http',
            port: 80,
            identifiant: '',
            essais: 1,
            secondes: 0,
            client: 'curl/8\u202E{x}',
            demandes: ['GET /', 'GET /a ; b'],
            ...x,
          },
        ],
      },
      T0 + (3 + k) * MIN,
    ).alerte;
  assert.ok(toucher(0));
  assert.equal(m.evts('Honeypot')[0].niveau, 3);
  assert.ok(!toucher(1, { demandes: ['GET /admin', 7] }));
  assert.match(
    m.evts('Honeypot')[0].brut,
    /\nprogramme : curl\/8 x\ndemandes : GET \/ ; GET \/a b ; GET \/admin\nmot de passe : masqué\n/,
  );
  assert.ok(toucher(2, { essais: 8 }));
  assert.ok(!toucher(3));
  assert.equal(m.evts('Honeypot').length, 1);
  assert.deepEqual([m.evts('Honeypot')[0].niveau, m.evts('Honeypot')[0].regle], [4, 'honeypot-insiste']);
  toucher(20, { client: 'Mozilla/5.0 (compatible; Nmap Scripting Engine)' });
  assert.deepEqual([m.evts('Honeypot')[0].niveau, m.evts('Honeypot')[0].regle], [4, 'nmap']);
});
test('annonces : gardées sur la fiche d’un objet, jamais pour un téléphone, et un service neuf se note après une semaine', () => {
  const m = maison(),
    a = (n: number, x: object = {}) => ({
      mac: mac(n),
      par: ['mdns', 'pigeon'],
      nom: 'cam-portail',
      systeme: 'udhcp',
      services: ['rtsp'],
      ...x,
    }),
    garde = (id: string) => appareils(m.db).find((x) => x.id === id)!.annonces;
  m.releve(T0 + MIN);
  m.releve(T0 + 2 * MIN);
  const tel = appareils(m.db).find((x) => x.ip === '10.99.0.52')!.id;
  m.releve(T0 + 3 * MIN, { annonces: [a(21), a(52, { nom: 'telephone-secret' }), a(1), { mac: 'x' }, 3] });
  assert.deepEqual(
    { ...garde(m.cam), depuis: garde(m.cam).depuis! % JOUR },
    { depuis: 432e5, nom: 'cam-portail', systeme: 'udhcp', par: ['mDNS'], services: ['rtsp'] },
  );
  assert.deepEqual(garde(tel), {});
  m.releve(T0 + 4 * MIN, { annonces: [a(21, { services: ['http'] })] });
  assert.deepEqual([garde(m.cam).services, m.evts('Changement').length], [['rtsp', 'http'], 0]);
  m.releve(T0 + 9 * JOUR, { annonces: [a(21, { services: ['http', 'ssh', 'A B'] })] });
  assert.deepEqual(
    [m.evts('Changement')[0].brut.split('\n')[0], m.evts('Changement')[0].niveau],
    ['services : ssh', 0],
  );
  // Un inconnu qui se présente comme un téléphone n'est pas gardé, et son nom annoncé sert à le reconnaître.
  const x = { ip: '10.99.0.63', mac: mac(63), nom: '', latence: 3, ports: [] };
  for (const k of [1, 2])
    m.releve(T0 + 9 * JOUR + k * MIN, { annonces: [a(63, { nom: 'galaxy-b', systeme: 'android-dhcp-14' })] }, [
      ...m.vus,
      x,
    ]);
  const b = appareils(m.db).find((y) => y.ip === '10.99.0.63')!;
  assert.equal(b.type, 'tel');
  assert.deepEqual(b.annonces, {});
  modifierAppareil(m.db, m.cam, { personnel: true });
  assert.deepEqual(garde(m.cam), {});
  assert.ok(!JSON.stringify(m.db.prepare('SELECT * FROM appareil').all()).includes('telephone-secret'));
});
