// Le suivi des alertes : états, conclusions, retours tout seuls, et ce qu'il advient des alertes d'avant.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Fait, Statut } from '../lib/alertes.ts';
import { appareils, creerLieu, inserer, modifierAppareil, noter, ouvrir } from '../lib/base.ts';
import { lireJournal, type PageJournal } from '../lib/journal.ts';
import type { TypeEvenement } from '../lib/regles.ts';
import { lireAlerte, migrerSuivi, resumeAlertes, suivre } from '../lib/suivi.ts';

const T0 = Date.parse('2026-03-10T10:07:00Z'),
  MIN = 60_000,
  JOUR = 864e5;
function maison() {
  const db = ouvrir(':memory:'),
    lieu = creerLieu(db, 'Maison des Tilleuls', '10.99.0.0/24'),
    box = appareils(db, lieu)[0].id;
  const cam = inserer(db, { lieu, nom: 'Caméra', type: 'camera', ip: '10.99.0.21', parent: box }),
    tel = inserer(db, { lieu, nom: 'Téléphone A', type: 'tel', ip: '10.99.0.52', parent: box, personnel: true });
  const ecrire = (appareil: string | null, type: TypeEvenement, fait: Fait | undefined, t = T0, brut = '') => {
    noter(db, { lieu, appareil, type, vif: true, titre: `${type} ${t}`, brut, t, fait });
    return (db.prepare('SELECT max(id) AS id FROM evenement').get() as { id: number }).id;
  };
  const lire = (suivi: string) =>
      (lireJournal(db, new URLSearchParams({ suivi })) as PageJournal).evts.map((e) => e.id),
    statut = (id: number) =>
      (db.prepare('SELECT statut FROM evenement WHERE id = ?').get(id) as { statut: Statut }).statut;
  return { db, lieu, cam, tel, ecrire, lire, statut };
}

test('une alerte : vue, enquête, faux positif, note, puis rouverte ; tout reste écrit', () => {
  const m = maison(),
    id = m.ecrire(m.cam, 'Sécurité', 'balayage');
  assert.deepEqual([m.lire('ouvertes'), m.lire('closes')], [[id], []]);
  suivre(m.db, { ids: [id], statut: 'vue' }, T0 + MIN);
  suivre(m.db, { ids: [id], statut: 'vue' }, T0 + 2 * MIN); // deux fois : une seule étape
  suivre(m.db, { ids: [id], statut: 'enquete' }, T0 + 3 * MIN);
  suivre(m.db, { ids: [id], note: 'C’était mon essai.' }, T0 + 4 * MIN);
  assert.deepEqual(m.lire('ouvertes'), [id]);
  suivre(m.db, { ids: [id], statut: 'faux' }, T0 + 5 * MIN);
  assert.deepEqual([m.lire('ouvertes'), m.lire('closes'), m.lire('faux'), m.lire('toutes')], [[], [id], [id], [id]]);
  assert.deepEqual(
    lireAlerte(m.db, String(id))!.alerte.etapes.map((e) => [e.statut, e.note]),
    [
      ['vue', undefined],
      ['enquete', undefined],
      ['enquete', 'C’était mon essai.'],
      ['faux', undefined],
    ],
  );
  suivre(m.db, { ids: [id], statut: 'enquete' });
  assert.deepEqual(m.lire('ouvertes'), [id]);
});
test('la file : les plus graves d’abord ; une information n’est jamais une alerte', () => {
  const m = maison();
  const grave = m.ecrire(m.cam, 'Sécurité', 'usurpation', T0),
    moyen = m.ecrire(m.cam, 'Panne', 'panne', T0 + MIN);
  for (const vif of [false, true]) // une analyse qui a trouvé quelque chose reste dans les journaux
    noter(m.db, { lieu: m.lieu, appareil: m.cam, type: 'Action', vif, titre: 'x', brut: '', t: T0 + 2 * MIN });
  assert.deepEqual(m.lire('ouvertes'), [grave, moyen]);
  assert.deepEqual(m.lire('toutes'), [moyen, grave]);
  const r = resumeAlertes(m.db, T0 + MIN);
  assert.equal(r.ouvertes, 2);
  assert.deepEqual(
    r.graves.map((e) => e.id),
    [grave],
  );
  suivre(m.db, { ids: [grave], statut: 'vue' });
  assert.deepEqual(resumeAlertes(m.db, T0 + MIN).graves, []); // le bandeau s'en va, l'alerte reste à traiter
  assert.equal(resumeAlertes(m.db, T0 + MIN).ouvertes, 2);
});
test('refus : suivi inconnu, demande vide, événement qui n’est pas une alerte, filtre inventé', () => {
  const m = maison(),
    id = m.ecrire(m.cam, 'Sécurité', 'balayage');
  const non = (d: Record<string, unknown>) => assert.throws(() => suivre(m.db, d), { name: /Refus|Error/ });
  for (const d of [
    {},
    { ids: [] },
    { ids: ['1'], statut: 'vue' },
    { ids: [id] },
    { ids: [id], note: '  ' },
    { ids: [id], statut: 'retablie' }, // seule Vigie peut l'écrire
    { ids: [id], statut: 'toString' },
    { ids: [999999], statut: 'vue' },
    { ids: Array(501).fill(id), statut: 'vue' },
  ])
    non(d);
  assert.equal(m.statut(id), 'nouvelle');
  assert.throws(() => m.lire("x' OR 1"), /n’existe pas/);
  assert.equal(lireAlerte(m.db, 'abc'), null);
});
test('un retour range la panne du même appareil, sauf si quelqu’un enquête', () => {
  const m = maison();
  const retour = (appareil: string) =>
    noter(m.db, {
      lieu: m.lieu,
      appareil,
      type: 'Retour',
      vif: false,
      titre: 'de retour',
      brut: 'absence d’environ 12 min\nx',
      finit: 'panne',
      t: T0 + 12 * MIN,
    });
  const autre = inserer(m.db, { lieu: m.lieu, nom: 'Lampe', type: 'lampe', ip: '10.99.0.22' });
  const p1 = m.ecrire(m.cam, 'Panne', 'panne'),
    p2 = m.ecrire(autre, 'Panne', 'panne');
  retour(m.cam);
  assert.deepEqual([m.statut(p1), m.statut(p2)], ['retablie', 'nouvelle']);
  assert.equal(lireAlerte(m.db, String(p1))!.alerte.etapes[0].note, 'absence d’environ 12 min');
  suivre(m.db, { ids: [p2], statut: 'enquete' });
  retour(autre);
  assert.equal(m.statut(p2), 'enquete');
});
test('« Je le connais » range l’alerte du nouvel appareil', () => {
  const m = maison(),
    id = inserer(m.db, { lieu: m.lieu, nom: 'appareil-7f3c', type: 'inconnu', ip: '10.99.0.77', nouveau: true }),
    e = m.ecrire(id, 'Nouvel appareil', 'nouveau');
  modifierAppareil(m.db, id, { nouveau: false });
  assert.equal(m.statut(e), 'normal');
});
test('appareil personnel : pas d’heure dans la liste, et une panne ne se lit pas', () => {
  const m = maison(),
    s = m.ecrire(m.tel, 'Sécurité', 'balayage'),
    h = m.ecrire(m.tel, 'Honeypot', 'honeypot', T0 + MIN),
    p = m.ecrire(m.tel, 'Panne', 'panne');
  const heures = (lireJournal(m.db, new URLSearchParams({ suivi: 'toutes' })) as PageJournal).evts.map((e) =>
    new Date(e.t).toISOString().slice(11, 16),
  );
  assert.deepEqual(heures, ['12:00', '12:00']);
  assert.equal(new Date(lireAlerte(m.db, String(s))!.alerte.t).toISOString().slice(11, 16), '12:00');
  assert.equal(lireAlerte(m.db, String(h))!.alerte.t, T0 + MIN);
  assert.equal(lireAlerte(m.db, String(p)), null);
});
test('semblables : même règle et même appareil ; un inconnu se reconnaît à son adresse', () => {
  const m = maison();
  const a = m.ecrire(m.cam, 'Sécurité', 'balayage', T0 - 2 * JOUR),
    b = m.ecrire(m.cam, 'Sécurité', 'balayage', T0 - JOUR),
    c = m.ecrire(m.cam, 'Sécurité', 'balayage', T0);
  m.ecrire(m.cam, 'Sécurité', 'annonce', T0);
  suivre(m.db, { ids: [a], statut: 'faux' });
  const s = lireAlerte(m.db, String(c))!.semblables;
  assert.deepEqual([s.n, s.faux, s.ouvertes, s.derniers.map((x) => x.id)], [2, 1, [b], [b, a]]);
  const x = m.ecrire(null, 'Honeypot', 'honeypot', T0, 'origine : 10.99.0.80\nport : 22');
  m.ecrire(null, 'Honeypot', 'honeypot', T0, 'origine : 10.99.0.81\nport : 22');
  m.ecrire(null, 'Honeypot', 'honeypot', T0, 'origine : 10.99.0.80\nport : 23');
  assert.equal(lireAlerte(m.db, String(x))!.semblables.n, 1);
});
test('les alertes d’avant : les récentes et sérieuses restent à traiter, les autres sont rangées', () => {
  const m = maison(),
    t = T0 + 30 * JOUR;
  const vieille = m.ecrire(m.cam, 'Sécurité', 'balayage', T0),
    recente = m.ecrire(m.cam, 'Sécurité', 'balayage', t - JOUR),
    panne = m.ecrire(m.cam, 'Panne', 'panne', t - JOUR);
  m.db.exec(
    'DROP INDEX evenement_statut; ALTER TABLE evenement DROP COLUMN statut; ALTER TABLE evenement DROP COLUMN suivi; PRAGMA user_version = 8',
  );
  migrerSuivi(m.db, t);
  assert.deepEqual([vieille, recente, panne].map(m.statut), ['inconnu', 'nouvelle', 'inconnu']);
  assert.match(lireAlerte(m.db, String(vieille))!.alerte.etapes[0].note!, /avant le suivi/);
});
