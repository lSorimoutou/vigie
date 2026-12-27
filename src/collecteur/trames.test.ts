// Le journal du réseau : ce qui est gardé, ce qui ne l'est jamais, et les règles qui le suivent. Adresses et noms inventés.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inviter, lier } from '../lib/agents.ts';
import {
  appareils,
  creerLieu,
  ecrireReglage,
  evenements,
  inserer,
  modifierAppareil,
  ouvrir,
  retirerAppareil,
  retirerLieu,
} from '../lib/base.ts';
import { apercu, creerRegle, modifierRegle } from '../lib/moteur.ts';
import { GARDE, garderTrame, limiterTrames, lireTrames, purgerTrames } from '../lib/trames.ts';
import { recevoir } from './reception.ts';

const T0 = Date.parse('2026-03-10T10:00:00Z'),
  MIN = 60_000,
  HEURE = 36e5,
  mac = (n: number) => `02:00:00:00:00:${n.toString(16).padStart(2, '0')}`.toUpperCase();
const vu = (n: number, plus: object = {}) => ({
    ip: `10.99.0.${n}`,
    mac: mac(n),
    nom: '',
    latence: 3,
    ports: [],
    ...plus,
  }),
  TEL = vu(52, { nom: 'iphone-a' }),
  TOUS = [vu(1), vu(21), vu(40), TEL];
function maison() {
  const db = ouvrir(':memory:'),
    lieu = creerLieu(db, 'Test', '10.99.0.0/24', 'agent');
  ecrireReglage(db, 'courriel', '{}');
  ecrireReglage(db, 'porte', JSON.stringify({ ouverte: true, programme: true, version: '0.8.0' }));
  const tele = inserer(db, { lieu, nom: 'Télé', type: 'tele', ip: '10.99.0.21' }),
    nas = inserer(db, { lieu, nom: 'NAS', type: 'serveur', ip: '10.99.0.40' });
  const { cle } = lier(db, { code: inviter(db, lieu, T0), nom: 'a', systeme: 'linux-amd64', version: '0.8.0' }, T0)!;
  const m = {
    db,
    lieu,
    tele,
    nas,
    t: T0,
    tour: (journal: object[], l: object[] = TOUS, passe = MIN) => {
      m.t += passe;
      const r = recevoir(
        db,
        cle,
        { version: '0.8.0', t: m.t, complet: true, internet: true, box: { ms: 2, pertes: 0 }, appareils: l, journal },
        m.t,
      );
      assert.equal(r.statut, 200);
      return r;
    },
    dit: (n: number, proto: string, sens: string, quoi: unknown, plus: object = {}) => ({
      mac: mac(n),
      ip: `10.99.0.${n}`,
      proto,
      sens,
      quoi,
      fois: 1,
      debut: m.t + MIN - 1000,
      fin: m.t + MIN,
      ...plus,
    }),
    lire: (q: Record<string, string> = {}) => lireTrames(db, new URLSearchParams(q)).lignes,
    textes: (q: Record<string, string> = {}) => m.lire(q).map((x) => x.texte),
    brut: () => JSON.stringify(db.prepare('SELECT * FROM trame').all()),
  };
  m.tour([]);
  m.tour([]);
  return m;
}

test('journal du réseau : des phrases claires, la recherche et les filtres', () => {
  const m = maison();
  m.tour([
    m.dit(21, 'mdns', 'annonce', 'googlecast', { fois: 12 }),
    m.dit(40, 'arp', 'cherche', '10.99.0.21'),
    m.dit(40, 'arp', 'cherche', undefined, { nombre: 212, fois: 300 }),
    m.dit(1, 'dhcp', 'distribue', ''),
    m.dit(63, 'tcp', 'frappe', '22'),
    m.dit(21, 'dhcp', 'demande', 'tv-salon (udhcp)'),
    m.dit(40, 'llmnr', 'cherche', ''),
  ]);
  assert.deepEqual(
    new Set(m.textes()),
    new Set([
      'annonce « googlecast » (Chromecast)',
      'cherche l’adresse « 10.99.0.21 » (Télé)',
      'cherche 212 adresses',
      'distribue des adresses',
      'essaie le port « 22 » de l’agent',
      'demande une adresse, se présente comme « tv-salon (udhcp) »',
      'cherche quelque chose, sans dire quoi',
    ]),
  );
  assert.deepEqual(
    [m.lire({ proto: 'mdns' })[0].appareil, m.lire({ proto: 'mdns' })[0].fois, m.lire({ proto: 'tcp' })[0].appareil],
    [m.tele, 12, null],
  );
  assert.equal(m.lire({ q: 'GOOGLE' }).length, 1);
  assert.equal(m.lire({ q: 'chromecast' }).length, 1);
  assert.equal(m.lire({ q: 'nas' }).length, 3);
  assert.equal(m.lire({ q: 'inconnu' }).length, 1);
  assert.equal(m.lire({ appareil: m.tele }).length, 2);
  assert.equal(m.lire({ lieu: 'x' }).length, 0);
  assert.equal(m.lire({ proto: '__proto__' }).length, 7);
});
test('le même message tient en une ligne, puis une autre commence après une heure de silence ou six heures', () => {
  const m = maison(),
    dire = (passe?: number) =>
      m.tour(
        [
          m.dit(21, 'mdns', 'annonce', 'airplay', {
            fois: 2,
            debut: m.t + (passe ?? MIN) - 1000,
            fin: m.t + (passe ?? MIN),
          }),
        ],
        TOUS,
        passe,
      );
  for (let i = 0; i < 5; i++) dire();
  assert.deepEqual(
    m.lire().map((x) => [x.fois, x.fin - x.debut]),
    [[10, 4 * MIN + 1000]],
  );
  dire(2 * HEURE);
  assert.deepEqual(
    m.lire().map((x) => x.fois),
    [2, 10],
  );
  for (let i = 0; i < 8; i++) dire(50 * MIN);
  assert.equal(m.lire().length, 3);
  purgerTrames(m.db, m.t + GARDE - MIN);
  assert.equal(m.lire().length, 1);
  purgerTrames(m.db, m.t + GARDE + MIN);
  assert.equal(m.lire().length, 0);
});
test('jamais une ligne pour un appareil personnel, ni qui le cite', () => {
  const m = maison();
  assert.equal(appareils(m.db).find((a) => a.ip === '10.99.0.52')!.type, 'tel');
  m.tour([
    m.dit(52, 'mdns', 'annonce', 'secret'),
    m.dit(99, 'mdns', 'annonce', 'secret', { ip: '10.99.0.52' }),
    m.dit(52, 'arp', 'cherche', '10.99.0.1', { ip: undefined }),
    m.dit(1, 'arp', 'cherche', '10.99.0.52'),
    m.dit(40, 'netbios', 'cherche', 'IPHONE-A'),
    m.dit(40, 'llmnr', 'cherche', 'macbook-secret'),
    m.dit(40, 'llmnr', 'cherche', 'wpad'),
  ]);
  assert.deepEqual(m.textes(), ['cherche « wpad »']);
  // Un inconnu qui se présente comme un téléphone : ses lignes d'avant disparaissent aussi.
  m.tour([m.dit(70, 'mdns', 'cherche', 'secret', { ip: undefined })]);
  assert.match(m.brut(), /secret/);
  m.tour([
    m.dit(70, 'dhcp', 'demande', 'x (android-dhcp-14)', { ip: undefined }),
    m.dit(70, 'arp', 'annonce', '10.99.0.70'),
  ]);
  assert.doesNotMatch(m.brut(), /secret|android|0\.70/);
  // Un inconnu reçoit sa fiche : ses lignes la rejoignent. S'il est rangé dans les personnels, tout s'efface, même ce que la box en disait.
  const inconnu = vu(80);
  m.tour([m.dit(80, 'ssdp', 'cherche', 'mediaserver'), m.dit(1, 'arp', 'cherche', '10.99.0.80')], [...TOUS, inconnu]);
  assert.equal(m.lire({ proto: 'ssdp' })[0].appareil, null);
  m.tour([], [...TOUS, inconnu]);
  m.tour([], [...TOUS, inconnu]);
  const id = appareils(m.db).find((a) => a.ip === '10.99.0.80')!.id;
  assert.equal(m.lire({ proto: 'ssdp' })[0].appareil, id);
  modifierAppareil(m.db, id, { type: 'tel' });
  assert.deepEqual(m.textes(), ['cherche « wpad »']);
  m.tour([m.dit(80, 'ssdp', 'cherche', 'mediaserver')], [...TOUS, inconnu]);
  assert.deepEqual(m.textes(), ['cherche « wpad »']);
  // Derrière un répéteur, deux appareils portent la même MAC : sans fiche à cette adresse, on ne sait pas qui parle.
  const pont = [vu(21), vu(90, { mac: mac(21) })];
  m.tour([], pont);
  m.tour(
    [
      m.dit(21, 'mdns', 'annonce', 'secret', { ip: undefined }),
      m.dit(21, 'mdns', 'annonce', 'secret', { ip: '10.99.0.91' }),
    ],
    pont,
  );
  assert.doesNotMatch(m.brut(), /secret/);
});
test('ce qu’un agent volé enverrait : listes fermées, textes propres, taille bornée', () => {
  const m = maison();
  m.tour([
    3,
    null,
    m.dit(21, 'http', 'annonce', 'x'),
    m.dit(21, 'arp', 'distribue', '10.99.0.1'),
    m.dit(21, '__proto__', 'cherche', 'x'),
    m.dit(21, 'arp', 'cherche', '8.8.8.8'),
    m.dit(21, 'arp', 'cherche', { a: 1 }),
    m.dit(21, 'tcp', 'frappe', '99999'),
    m.dit(21, 'mdns', 'annonce', 'x', { mac: 'ff:ff:ff:ff:ff:ff' }),
    m.dit(21, 'mdns', 'annonce', 'x', { debut: 'a' }),
  ] as object[]);
  assert.equal(m.lire().length, 0);
  m.tour([m.dit(21, 'mdns', 'annonce', `a\n\u202E{${m.nas}} »${'z'.repeat(200)}`, { fois: -5, fin: m.t + 9 * HEURE })]);
  const [x] = m.lire();
  assert.doesNotMatch(x.texte, /[{}\n\u202E]/);
  assert.ok(x.texte.length < 100);
  assert.deepEqual([x.fois, x.fin <= m.t], [1, true]);
  m.tour(Array.from({ length: 500 }, (_, i) => m.dit(21, 'mdns', 'annonce', `s${i}`)));
  assert.equal(m.lire({ n: '9999' }).length, 201);
  assert.deepEqual([m.lire().length, lireTrames(m.db, new URLSearchParams()).encore], [200, true]);
  retirerAppareil(m.db, m.tele);
  assert.equal(m.lire().length, 0);
  m.tour([m.dit(40, 'mdns', 'annonce', 'x')]);
  retirerLieu(m.db, m.lieu);
  assert.equal(m.brut(), '[]');
});
test('une règle suit une ligne : une alerte par appareil et par jour, jamais tout le journal', () => {
  const m = maison(),
    evts = () => evenements(m.db).filter((e) => e.fait === 'trame'),
    wpad = (n = 40, fois = 1) =>
      m.tour([m.dit(n, 'llmnr', 'cherche', 'wpad', { fois }), m.dit(n, 'llmnr', 'cherche', 'wpad2')]).alerte;
  const id = creerRegle(m.db, { fait: 'trame', nom: 'WPAD', niveau: 3, mail: true, contient: '' });
  assert.ok(!wpad());
  assert.equal(evts().length, 0); // trop large : elle attend
  modifierRegle(m.db, id, { contient: 'LLMNR cherche « wpad »' });
  assert.ok(wpad());
  assert.ok(!wpad());
  assert.deepEqual(
    evts().map((e) => [e.titre, e.niveau, e.regle, e.type]),
    [[`{${m.nas}} : LLMNR cherche « wpad »`, 3, id, 'Sécurité']],
  );
  assert.ok(wpad(63));
  assert.ok(!wpad(63));
  assert.ok(wpad(64));
  assert.equal(evts().length, 3);
  assert.equal(apercu(m.db, id, m.t).n, 3);
  creerRegle(m.db, { fait: 'tout', nom: 'Tout', niveau: 4, contient: 'wpad' });
  m.t += 25 * HEURE;
  assert.ok(wpad());
  assert.equal(evts()[0].regle, id);
  modifierRegle(m.db, id, { contient: '', seuil: 100 });
  m.t += 25 * HEURE;
  assert.ok(!wpad(40, 99));
  assert.ok(wpad(40, 100));
});

test('journal du réseau : une machine qui parle trop n’efface pas les traces des autres', () => {
  const db = ouvrir(':memory:'),
    lieu = creerLieu(db, 'Essai', '10.99.0.0/24', 'agent', null) as string,
    t = 1_798_200_000_000,
    ligne = (mac: string, quoi: string, fin: number) =>
      garderTrame(db, {
        lieu,
        appareil: null,
        mac,
        ip: '',
        proto: 'mdns',
        sens: 'cherche',
        quoi,
        nombre: 0,
        fois: 1,
        debut: fin,
        fin,
      });
  ligne('02:00:00:00:00:01', 'trace', t);
  db.exec('BEGIN');
  for (let i = 0; i < 6000; i++) ligne('02:00:00:00:00:66', `bruit ${i}`, t + i);
  db.exec('COMMIT');
  limiterTrames(db, lieu, ['02:00:00:00:00:66']);
  const n = (mac: string) => (db.prepare('SELECT count(*) AS n FROM trame WHERE mac = ?').get(mac) as { n: number }).n;
  assert.deepEqual([n('02:00:00:00:00:01'), n('02:00:00:00:00:66')], [1, 5000]);
});
