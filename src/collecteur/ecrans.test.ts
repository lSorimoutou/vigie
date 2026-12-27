// La page Journaux, son export, et les e-mails d'alerte. Noms et adresses inventés, aucun e-mail ne part.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import type { Fait } from '../lib/alertes.ts';
import {
  appareils,
  creerLieu,
  ecrireReglage,
  inserer,
  modifierAppareil,
  noter,
  ouvrir,
  retirerAppareil,
} from '../lib/base.ts';
import { arreterCourriel, courrielPublic, envoyerAlertes, reglerCourriel } from '../lib/courriel.ts';
import { caseCsv, lireJournal, type PageJournal } from '../lib/journal.ts';
import { ESSAI, exemple } from '../lib/lettre.ts';
import { lireRegles, modifierRegle } from '../lib/moteur.ts';
import { censeRepondre, type TypeEvenement } from '../lib/regles.ts';
import { tourSuivant } from './etat.ts';

const T0 = Date.parse('2026-03-10T10:00:00Z'),
  MIN = 60_000;
function maison() {
  const db = ouvrir(':memory:'),
    lieu = creerLieu(db, 'Maison des Tilleuls', '10.99.0.0/24'),
    autre = creerLieu(db, 'Appartement', '10.99.1.0/24');
  const box = appareils(db, lieu).find((a) => a.type === 'box')!.id,
    rep = inserer(db, { lieu, nom: 'Répéteur', type: 'repeteur', ip: '10.99.0.7', parent: box, important: true });
  const cam = inserer(db, { lieu, nom: 'Caméra du portail', type: 'camera', ip: '10.99.0.21', parent: rep }),
    tel = inserer(db, { lieu, nom: 'Téléphone A', type: 'tel', ip: '10.99.0.52', parent: rep, personnel: true });
  const ecrire = (
    appareil: string | null,
    type: TypeEvenement,
    titre: string,
    t: number,
    plus: { brut?: string; vif?: boolean; lieu?: string; fait?: Fait } = {},
  ) =>
    noter(db, {
      lieu: plus.lieu ?? lieu,
      appareil,
      type,
      vif: plus.vif ?? false,
      titre,
      brut: plus.brut ?? '',
      t,
      fait: plus.fait ?? (type === 'Sécurité' ? 'balayage' : undefined),
    });
  const lire = (q: Record<string, string> = {}) => lireJournal(db, new URLSearchParams(q)) as PageJournal,
    csv = (q: Record<string, string> = {}) =>
      (lireJournal(db, new URLSearchParams({ ...q, format: 'csv', fuseau: 'Europe/Paris' })) as { csv: string }).csv;
  return { db, lieu, autre, box, rep, cam, tel, ecrire, lire, csv };
}

test('recherche : sur tout l’historique, sans accents, avec le nom du moment', () => {
  const m = maison();
  m.ecrire(m.rep, 'Panne', `{${m.rep}} : en panne`, T0, { vif: true });
  m.db.exec('BEGIN');
  for (let i = 1; i <= 1500; i++) m.ecrire(m.cam, 'Action', `{${m.cam}} : essai ${i}`, T0 + i * MIN);
  m.db.exec('COMMIT');
  assert.equal(m.lire({ q: 'REPETEUR' }).evts.length, 1); // 1500 lignes plus récentes le cachent
  modifierAppareil(m.db, m.rep, { nom: 'Wi-Fi de l’étage' });
  assert.equal(m.lire({ q: 'répéteur' }).evts.length, 0);
  assert.equal(m.lire({ q: 'étage' }).evts.length, 1);
  assert.equal(m.lire({ q: '  ETAGE : en ' }).evts.length, 1);
  assert.deepEqual(
    [
      m.lire({ type: 'Panne' }).evts.length,
      m.lire({ grav: '1' }).evts.length,
      m.lire({ appareil: m.rep }).evts.length,
      m.lire({ lieu: m.autre }).evts.length,
      m.lire({ appareil: m.rep, type: 'Retour' }).evts.length,
    ],
    [1, 1, 1, 0, 0],
  );
  assert.equal(m.csv({ q: 'essai' }).trimEnd().split('\r\n').length, 1501); // tout le résultat, pas la page
});
test('pages : 100 lignes, aucune oubliée ni répétée, même à la même heure et quand de nouvelles arrivent', () => {
  const m = maison();
  for (let i = 0; i < 250; i++) m.ecrire(m.cam, 'Action', `n${i}`, T0 + Math.floor(i / 60) * MIN); // des paquets de lignes à la même milliseconde
  const p1 = m.lire();
  assert.deepEqual([p1.evts.length, p1.encore], [100, true]);
  for (let i = 250; i < 253; i++) m.ecrire(m.cam, 'Action', `n${i}`, T0 + 9 * MIN);
  const p2 = m.lire({ apres: p1.fin! }),
    p3 = m.lire({ apres: p2.fin! });
  assert.deepEqual(
    [...p1.evts, ...p2.evts, ...p3.evts].map((e) => e.titre),
    Array.from({ length: 250 }, (_, i) => `n${249 - i}`),
  );
  assert.deepEqual([p3.evts.length, p3.encore], [50, false]);
  // La relecture de ce qui est affiché : les nouvelles en plus, sans trou.
  const r = m.lire({ jusqua: p2.fin! });
  assert.deepEqual([r.evts.length, r.fin, r.encore, r.evts[0].titre], [203, p2.fin, true, 'n252']);
  assert.throws(() => m.lire({ apres: "1' OR 1" }), /n’existe pas/);
  assert.deepEqual(m.lire({ q: 'introuvable' }), { evts: [], fin: null, encore: false });
});
test('appareil personnel : première apparition et sécurité seulement, sans heure, même dans la panne d’un autre', () => {
  const m = maison();
  for (const [type, k] of [
    ['Nouvel appareil', 0],
    ['Panne', 1],
    ['Retour', 2],
    ['Changement', 3],
    ['Action', 4],
    ['Volume', 5],
    ['Honeypot', 6],
  ] as [TypeEvenement, number][])
    m.ecrire(m.tel, type, `{${m.tel}} : ${type}`, T0 + k * MIN);
  const vus = m.lire({ appareil: m.tel }).evts;
  assert.deepEqual(
    vus.map((e) => e.type),
    ['Honeypot', 'Nouvel appareil'],
  );
  for (const e of vus) assert.equal(new Date(e.t).toISOString().slice(11), '12:00:00.000Z');
  for (const l of m.csv({ appareil: m.tel }).trimEnd().split('\r\n').slice(1)) assert.match(l, /^"2026-03-10";"";/);
  m.ecrire(m.rep, 'Panne', `{${m.rep}} : en panne`, T0, {
    brut: `3 absences de suite\ntouchés : {${m.cam}}, {${m.tel}}`,
  });
  m.ecrire(m.box, 'Panne', `{${m.box}} : en panne`, T0, { brut: `3 absences de suite\ntouchés : {${m.tel}}` });
  const pannes = m.lire({ type: 'Panne' }).evts;
  assert.deepEqual(
    pannes.map((e) => e.brut),
    ['3 absences de suite', `3 absences de suite\ntouchés : {${m.cam}}`],
  );
  assert.equal(m.lire({ q: 'telephone', type: 'Panne' }).evts.length, 0);
  assert.ok(!m.csv({ type: 'Panne' }).includes('Téléphone'));
});
test('export : un nom hostile reste du texte dans un tableur', () => {
  const m = maison();
  for (const v of ['=1+1', '+1', '-1', '@SOMME(A1)', '\t=1', ' =1', '\r=1', '＝1'])
    assert.ok(caseCsv(v).startsWith('"\''), v);
  assert.equal(caseCsv('dit "oui"; puis\nnon'), '"dit ""oui""; puis\nnon"');
  assert.equal(caseCsv('3 absences'), '"3 absences"');
  modifierAppareil(m.db, m.cam, { nom: '=HYPERLINK("http://x.test";"clic")' });
  m.ecrire(m.cam, 'Action', `{${m.cam}} : analyse terminée`, T0, { vif: true });
  assert.equal(
    m.csv(),
    '\uFEFF"Date";"Heure";"Lieu";"Appareil";"Type";"Niveau";"Événement";"Détail";"Suivi";"Note"\r\n"2026-03-10";"11:00";"Maison des Tilleuls";"\'=HYPERLINK(""http://x.test"";""clic"")";"Action";"Faible";"\'=HYPERLINK(""http://x.test"";""clic"") : analyse terminée";"";"";""\r\n',
  );
  retirerAppareil(m.db, m.cam);
  assert.equal(m.lire().evts.length, 0);
});

const reglee = () => {
  const m = maison(),
    partis: { sujet: string; texte: string; html: string }[] = [];
  ecrireReglage(m.db, 'courriel', JSON.stringify({ utilisateur: 'a@b.test', vers: 'a@b.test', fuseau: 'UTC' }));
  return {
    ...m,
    partis,
    envoyer: (t = Date.now()) =>
      envoyerAlertes(
        m.db,
        async (_, x) => {
          partis.push(x);
        },
        t,
      ),
  };
};
test('règles : couper l’e-mail d’une règle retient les siens, et seulement les siens', async () => {
  const m = reglee(),
    cas: [string, string | null, TypeEvenement, Fait?][] = [
      ['panne-importante', m.rep, 'Panne'],
      ['panne-importante', m.rep, 'Retour'],
      ['nouveau', m.cam, 'Nouvel appareil'],
      ['lente', null, 'Connexion'],
      ['volume', m.cam, 'Volume'],
      ['honeypot', m.cam, 'Honeypot'],
      ['balayage', m.cam, 'Sécurité', 'balayage'],
      ['parefeu', m.box, 'Sécurité', 'parefeu'],
      ['muet', null, 'Surveillance'],
      ['maj', null, 'Mise à jour'],
      ['injoignable', null, 'Lieu injoignable'],
    ];
  modifierRegle(m.db, 'injoignable', { mail: true });
  for (const [regle, appareil, type, fait] of cas) {
    const ecrire = () => m.ecrire(appareil, type, `essai ${type}`, T0, { vif: type !== 'Retour', fait });
    ecrire();
    await m.envoyer();
    assert.equal(m.partis.length, 1, `${type} part`);
    m.partis.length = 0;
    ecrire();
    modifierRegle(m.db, regle, { mail: false });
    await m.envoyer();
    assert.equal(m.partis.length, 0, `${type} coupé`);
    modifierRegle(m.db, regle, { mail: true });
    await m.envoyer();
    assert.equal(m.partis.length, 0, `${type} déjà traité`);
  }
  modifierRegle(m.db, 'volume', { mail: false });
  m.ecrire(m.cam, 'Volume', 'coupé', T0, { vif: true });
  m.ecrire(m.cam, 'Honeypot', 'gardé', T0, { vif: true });
  await m.envoyer();
  assert.deepEqual(
    m.partis.map((x) => x.sujet),
    ['Élevé : gardé'],
  );
  assert.match(m.partis[0].texte, /Niveau élevé, Maison[^]*Règle « Honeypot touché »/);
  arreterCourriel(m.db);
  assert.equal(courrielPublic(m.db), null);
  let essai = '';
  await reglerCourriel(
    m.db,
    { serveur: 'smtp.exemple.test', port: 465, utilisateur: 'a@b.test', motDePasse: 'essai' },
    async (_, x) => {
      essai = x.texte;
    },
  );
  assert.match(essai, /honeypot[^]*fouille[^]*agent[^]*injoignable/);
  assert.equal(lireRegles(m.db).find((r) => r.id === 'volume')!.mail, false); // les choix survivent à un arrêt
});
test('e-mail : une panne dit ce qui s’arrête, sans citer de téléphone, et aucune adresse ne sort', async () => {
  const m = reglee();
  inserer(m.db, { lieu: m.lieu, nom: 'Mystère', type: 'inconnu', ip: '10.99.0.63', parent: m.rep, nouveau: true });
  inserer(m.db, { lieu: m.lieu, nom: 'Télé qui marche', type: 'tele', ip: '10.99.0.12', parent: m.rep, etat: 'ligne' });
  m.ecrire(m.rep, 'Panne', `{${m.rep}} : en panne`, T0, {
    vif: true,
    brut: `3 absences de suite\ntouchés : {${m.cam}}, {${m.tel}}`,
  });
  await m.envoyer();
  assert.equal(m.partis[0].sujet, 'Répéteur est en panne');
  assert.match(
    m.partis[0].texte,
    /Niveau moyen, Maison des Tilleuls, 10 mars à 10:00\n3 absences de suite\nPlus de Wi-Fi[^\n]*\n\nCe qui s’arrête avec lui :\n- Caméra du portail : plus d’images[^\n]*\n\nÀ essayer/,
  );
  for (const x of [m.partis[0].texte, m.partis[0].html]) assert.doesNotMatch(x, /Téléphone|touchés|Mystère|qui marche/);
  assert.match(
    m.partis[0].html,
    /Internet[^]*&times;[^]*Box[^]*Répéteur[^]*Plus de Wi-Fi[^]*Caméra du portail[^]*À essayer/,
  );
  modifierAppareil(m.db, m.cam, { important: true });
  m.ecrire(m.cam, 'Panne', `{${m.cam}} : en panne`, T0, { vif: true, brut: '3 absences de suite' });
  await m.envoyer();
  assert.doesNotMatch(m.partis[1].texte, /Ce qui s’arrête|À essayer/);
  // Un nom venu du réseau peut porter une adresse.
  modifierAppareil(m.db, m.cam, { nom: 'cam 02:00:00:00:00:21 10.99.0.21' });
  for (const type of ['Nouvel appareil', 'Sécurité', 'Honeypot'] as const)
    m.ecrire(m.cam, type, `{${m.cam}} : ${type}`, T0, { vif: true, brut: 'adresse 10.99.0.21\nport 8080 ouvert' });
  m.ecrire(null, 'Connexion', 'Connexion lente', T0, { vif: true, brut: 'vue de 02-00-00-00-00-21' });
  await m.envoyer();
  assert.equal(m.partis[2].sujet, 'Élevé : 4 alertes');
  for (const x of [m.partis[2].texte, m.partis[2].html]) assert.doesNotMatch(x, /02[:-]00|10\.99|8080/);
  // Devenu un téléphone avant l'envoi : sa panne ne part plus. Le honeypot, si, mais sans l'heure.
  m.ecrire(m.cam, 'Panne', `{${m.cam}} : en panne`, T0, { vif: true });
  modifierAppareil(m.db, m.cam, { type: 'tel', nom: 'Tél' });
  await m.envoyer();
  assert.equal(m.partis.length, 3);
  m.ecrire(m.tel, 'Honeypot', `Honeypot touché par {${m.tel}}`, T0, { vif: true });
  await m.envoyer();
  assert.match(m.partis[3].texte, /10 mars\n/);
  for (const x of [m.partis[3].texte, m.partis[3].html]) assert.doesNotMatch(x, /10:00/);
});
test('e-mail : un nom hostile reste du texte, rien à charger, aucun lien, et une avalanche reste lisible', async () => {
  const m = reglee(),
    piege = '<img src=//x.test/a><a href="//x.test">\'&';
  modifierAppareil(m.db, m.cam, { nom: piege, important: true });
  const pont = inserer(m.db, { lieu: m.lieu, nom: 'Relais inconnu', type: 'inconnu', ip: '10.99.0.70', parent: m.rep });
  m.db.prepare('UPDATE appareil SET parent = ? WHERE id = ?').run(pont, m.cam);
  const pannes = async (n: number) => {
    for (let i = 0; i < n; i++)
      m.ecrire(m.cam, 'Panne', `{${m.cam}} : en panne`, T0 + i, { vif: true, brut: '3 absences de suite' });
    await m.envoyer();
    return m.partis.at(-1)!.html;
  };
  const un = await pannes(1),
    trop = await pannes(500),
    rien = /<(a|link|script|iframe)\b|https?:|url\(|@import|<img src="(?!cid:\w+"|\/courriel\/\w+\.png")/i;
  for (const h of [un, trop, ESSAI.html, exemple()]) assert.doesNotMatch(h, rien);
  assert.ok(un.includes('&lt;img src=//x.test/a&gt;'));
  assert.ok(!un.includes('Relais inconnu')); // le fil ne cite pas un inconnu
  for (const h of [un, ESSAI.html])
    for (const [, n] of h.matchAll(/"cid:(\w+)"/g)) assert.ok(existsSync(`public/courriel/${n}.png`), n);
  assert.match(un, /cid:panne/);
  assert.ok(Buffer.byteLength(trop) < 100_000);
  assert.match(trop, /Et 470 de plus/);
});
test('à la source : une panne ne cite ni téléphone ni appareil à reconnaître, et un appareil devenu personnel sort des anciennes pannes', () => {
  const m = maison(),
    neuf = inserer(m.db, {
      lieu: m.lieu,
      nom: 'Inconnu',
      type: 'inconnu',
      ip: '10.99.0.60',
      parent: m.rep,
      nouveau: true,
    }),
    tab = inserer(m.db, { lieu: m.lieu, nom: 'Tablette', type: 'camera', ip: '10.99.0.61', parent: m.rep });
  m.db.prepare('UPDATE appareil SET echecs = 2 WHERE id = ?').run(m.rep);
  const muets = [m.rep, m.cam, m.tel, neuf, tab],
    mesures = new Map(appareils(m.db, m.lieu).map((a) => [a.id, { repond: !muets.includes(a.id), latence: 1 }]));
  const e = tourSuivant({ joignable: true, echecs: 0 }, appareils(m.db, m.lieu), mesures).evenements.find(
    (x) => x.type === 'Panne',
  )!;
  assert.match(e.brut, new RegExp(`touchés : \\{${m.cam}\\}, \\{${tab}\\}$`));
  assert.ok(!e.brut.includes(m.tel) && !e.brut.includes(neuf));
  m.ecrire(m.rep, 'Panne', e.titre, T0, { brut: e.brut });
  m.ecrire(tab, 'Panne', 'x', T0);
  modifierAppareil(m.db, tab, { type: 'tablette' }); // sans cocher « personnel »
  const l = m.db.prepare("SELECT brut FROM evenement WHERE type = 'Panne'").all() as { brut: string }[];
  assert.equal(l.length, 1);
  assert.ok(l[0].brut.endsWith(`touchés : {${m.cam}}`));
  assert.equal(censeRepondre(appareils(m.db).find((a) => a.id === tab)!), false);
});
test('analyses : quand un objet devient personnel, un seul résultat reste, sans l’heure, et seulement avec l’accord', () => {
  const m = maison(),
    poser = (t: number) =>
      m.db
        .prepare("INSERT INTO tache (lieu, appareil, genre, etat, t, fini) VALUES (?, ?, 'analyse', 'fait', ?, ?)")
        .run(m.lieu, m.cam, t, t + MIN);
  const lues = () =>
    m.db
      .prepare('SELECT t, fini FROM tache')
      .all()
      .map((x) => ({ ...x }));
  poser(T0 - 9 * MIN);
  poser(T0 - 5 * MIN);
  modifierAppareil(m.db, m.cam, { type: 'tel', analysable: true });
  const midi = Date.parse('2026-03-10T12:00:00Z');
  assert.deepEqual(lues(), [{ t: midi, fini: midi }]);
  modifierAppareil(m.db, m.cam, { analysable: false });
  assert.equal(lues().length, 0);
});
