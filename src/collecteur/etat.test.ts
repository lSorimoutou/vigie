import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculer,
  dansPlage,
  derriere,
  deviner,
  type Evenement,
  filtrer,
  lienPossible,
  lirePlage,
  nomLisible,
  versIp,
} from '../lib/regles.ts';
import { type Mesure, type Qualite, qualiteSuivante, type Suivi, tourSuivant } from './etat.ts';
import { lireQualite } from './sonde.ts';

const ap = (id: string, parent: string | null, plus: Partial<Suivi> = {}): Suivi => ({
  id,
  lieu: 'l',
  nom: id,
  type: 'lampe',
  parent,
  piece: '',
  ip: '',
  nomReseau: '',
  important: false,
  dort: false,
  isole: false,
  muet: false,
  personnel: false,
  analysable: false,
  autorise: false,
  nouveau: false,
  manuel: false,
  etat: 'ligne',
  latence: 1,
  vu: 0,
  champs: [],
  positions: {},
  echecs: 0,
  ...plus,
});
const maison = () => [
  ap('net', null, { type: 'internet' }),
  ap('box', 'net', { type: 'box' }),
  ap('rep', 'box'),
  ap('cam', 'rep'),
  ap('tele', 'box'),
  ap('tel', 'box', { type: 'tel', personnel: true }),
  ap('dodo', 'box', { dort: true }),
];
/** Joue n tours où seuls `muets` se taisent. */
function jouer(apps: Suivi[], muets: string[], n: number, lieu = { joignable: true, echecs: 0 }) {
  const evts = [];
  for (let i = 0; i < n; i++) {
    const m = new Map<string, Mesure>(
      apps.filter((a) => a.type !== 'internet').map((a) => [a.id, { repond: !muets.includes(a.id), latence: 5 }]),
    );
    const t = tourSuivant(lieu, apps, m);
    evts.push(...t.evenements);
    lieu = t.lieu;
    apps = apps.map((a) => ({ ...a, ...t.appareils.find((x) => x.id === a.id) }));
  }
  return { apps, evts, lieu };
}
const etat = (l: { id: string; etat: string }[], id: string) => l.find((a) => a.id === id)!.etat;

test('simulation : une cause, tout le reste touché', () => {
  const s = calculer(maison(), 'box');
  assert.equal(derriere(maison(), 'box').length, 5);
  assert.equal(etat(s, 'box'), 'panne');
  assert.equal(etat(s, 'net'), 'ligne');
  assert.equal(s.filter((a) => a.etat === 'touche' && a.cause === 'box').length, 5);
});
test('les boucles sont refusées', () => {
  const m = maison();
  assert.equal(lienPossible(m, 'box', 'cam'), false);
  assert.equal(lienPossible(m, 'box', 'box'), false);
  assert.equal(lienPossible(m, 'net', 'box'), false);
  assert.equal(lienPossible(m, 'cam', 'tele'), true);
});
test('deux absences ne font pas une panne, trois oui, avec une seule ligne', () => {
  assert.equal(jouer(maison(), ['rep', 'cam'], 2).evts.length, 0);
  const r = jouer(maison(), ['rep', 'cam'], 5);
  assert.deepEqual(
    r.evts.map((e) => [e.type, e.appareil]),
    [['Panne', 'rep']],
  );
  assert.match(r.evts[0].brut, /\{cam\}/);
  assert.equal(etat(calculer(r.apps), 'cam'), 'touche');
  assert.deepEqual(
    jouer(r.apps, [], 1)
      .evts.map((e) => [e.type, e.appareil])
      .filter(([, a]) => a === 'rep'),
    [['Retour', 'rep']],
  );
});
test('un appareil personnel ou endormi ne laisse aucune trace', () => {
  const r = jouer(maison(), ['tel', 'dodo'], 6);
  assert.equal(etat(r.apps, 'tel'), 'silencieux');
  assert.equal(etat(r.apps, 'dodo'), 'silencieux');
  assert.equal(r.apps.find((a) => a.id === 'tel')!.echecs, 3); // plafonné : ne dit pas depuis quand il est parti
  assert.deepEqual([...r.evts, ...jouer(r.apps, [], 2).evts], []);
});
test('plus rien ne répond : lieu injoignable, aucune panne, états figés', () => {
  const tous = maison().map((a) => a.id),
    r = jouer(maison(), tous, 10);
  assert.deepEqual(
    r.evts.map((e) => e.type),
    ['Lieu injoignable'],
  );
  assert.equal(r.lieu.joignable, false);
  assert.equal(etat(r.apps, 'cam'), 'ligne');
  assert.deepEqual(
    jouer(r.apps, [], 1, r.lieu).evts.map((e) => e.titre),
    ['Lieu de nouveau joignable'],
  );
});
test('un appareil qui répond n’est pas « touché » par un parent muet', () => {
  assert.equal(etat(calculer(jouer(maison(), ['rep'], 4).apps), 'cam'), 'ligne');
});
test('plages : privées seulement', () => {
  assert.equal(lirePlage('8.8.8.0/24'), null);
  assert.equal(lirePlage('192.168.0.0/16'), null);
  assert.equal(lirePlage('172.32.0.0/24'), null);
  assert.equal(versIp(lirePlage('192.168.1.77/24')!.debut), '192.168.1.0');
  assert.ok(dansPlage('192.168.1.10', '192.168.1.0/24'));
  assert.ok(!dansPlage('192.168.2.10', '192.168.1.0/24'));
  assert.ok(!dansPlage('192.168.1.10; reboot', '192.168.1.0/24'));
  assert.ok(!dansPlage('192.168.1.255', '192.168.1.0/24'));
});
test('journal : le filtre suit l’identifiant après un renommage et se cumule', () => {
  const e = (appareil: string, type: Evenement['type']): Evenement => ({
    id: 1,
    lieu: 'l',
    appareil,
    t: 0,
    type,
    vif: type === 'Panne',
    niveau: type === 'Panne' ? 2 : 0,
    fait: '',
    statut: 'nouvelle',
    regle: '',
    titre: `{${appareil}} : x`,
    brut: '',
  });
  const j = [e('rep', 'Panne'), e('rep', 'Retour'), e('cam', 'Panne')],
    nom = (id: string) => (id === 'rep' ? 'Wi-Fi de l’étage' : id);
  assert.equal(filtrer(j, { ids: ['rep'] }, nom).length, 2);
  assert.equal(filtrer(j, { ids: ['rep'], q: 'ETAGE', grav: '2' }, nom).length, 1);
  assert.deepEqual(
    ['', '0', '1', '3'].map((grav) => filtrer(j, { grav }, nom).length),
    [3, 1, 2, 0],
  );
});
test('type deviné', () => {
  assert.deepEqual(deviner('iphone-1', []), { type: 'tel', personnel: true });
  for (const [n, p, t] of [
    ['air-de-lea', [], 'ordi'],
    ['macbook-pro-de-tom', [], 'ordi'],
    ['ipad-air', [62078], 'tablette'],
    ['android-tv', [], 'tele'],
    ['hp7c5700112233', [], 'imprimante'],
    ['clair', [], 'inconnu'],
  ] as const)
    assert.equal(deviner(n, [...p]).type, t, n);
  const l = (n: string, t: Suivi['type']) => nomLisible(n, t, '10.0.0.9', ['Télé']);
  assert.deepEqual(
    [
      l('air-de-lea', 'ordi'),
      l('macbook-pro-de-tom', 'ordi'),
      l('iphone-2', 'tel'),
      l('hp7c5700112233', 'imprimante'),
      l('device-81', 'tele'),
      l('device-81', 'inconnu'),
      l('', 'inconnu'),
      l('-', 'inconnu'),
    ],
    [
      'MacBook Air de Lea',
      'MacBook Pro de Tom',
      'iPhone 2',
      'Imprimante',
      'Télé 2',
      'Device 81',
      'Appareil 9',
      'Appareil 9',
    ],
  );
  assert.equal(deviner('', [6444]).type, 'clim');
  assert.equal(deviner('', [80]).type, 'inconnu');
});
test('connexion lente : 10 minutes de suite, une seule alerte, un seul retour', () => {
  let q: Qualite = {},
    t = 0;
  const vus: string[] = [];
  const minutes = (n: number, ms: number, pertes = 0, habitude: number | null = 140) => {
    for (let i = 0; i < n; i++) {
      t += 6e4;
      const r = qualiteSuivante(q, { ms, pertes }, habitude, t);
      q = r.qualite;
      vus.push(...r.evenements.map((e) => `${e.vif ? 'lent' : 'normal'}`));
    }
  };
  minutes(20, 150);
  minutes(1, 900);
  minutes(10, 150);
  assert.deepEqual(vus, []); // un pic isolé ne compte pas
  minutes(30, 320);
  assert.deepEqual(vus, ['lent']);
  minutes(20, 240);
  assert.deepEqual(vus, ['lent']); // sous le double, mais pas encore normal
  minutes(20, 150);
  assert.deepEqual(vus, ['lent', 'normal']);
  minutes(10, 150, 20);
  assert.deepEqual(vus.slice(2), ['lent']); // pertes
  q = {};
  vus.length = 0;
  minutes(20, 9, 0, 4);
  minutes(20, 900, 0, null);
  assert.deepEqual(vus, []); // 4 ms devenues 9 ; pas encore d'habitude
  assert.deepEqual(qualiteSuivante({ fenetre: [{ ms: 1, pertes: 0 }] }, null, 140, 0).qualite.fenetre, []);
});
test('ping : les formats Linux et Mac', () => {
  assert.deepEqual(
    lireQualite(
      '5 packets transmitted, 4 received, 20% packet loss, time 2003ms\nrtt min/avg/max/mdev = 140.1/142.6/150.0/3.1 ms',
    ),
    { ms: 143, pertes: 20 },
  );
  assert.deepEqual(
    lireQualite(
      '5 packets transmitted, 5 packets received, 0.0% packet loss\nround-trip min/avg/max/stddev = 3.1/4.2/5.0/0.4 ms',
    ),
    { ms: 4, pertes: 0 },
  );
  assert.equal(lireQualite('5 packets transmitted, 0 received, 100% packet loss, time 4000ms'), null);
});
