// Les rapports par e-mail : quand ils partent, ce qu'ils contiennent, et ce qu'ils taisent. Noms et adresses inventés, aucun e-mail ne part.

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appareils,
  creerLieu,
  ecrireReglage,
  inserer,
  lireReglage,
  modifierAppareil,
  noter,
  ouvrir,
} from '../lib/base.ts';
import { arreterCourriel, courrielPublic } from '../lib/courriel.ts';
import { envoyerRapport, envoyerRapports, reglerRapports } from '../lib/envois.ts';
import { MAJ } from '../lib/majs.ts';
import { lireRapport } from '../lib/rapport.ts';
import { demander, prendre } from '../lib/taches.ts';

const J = 864e5,
  H = 36e5,
  a = (s: string) => Date.parse(s);
function maison(fuseau = 'UTC') {
  const db = ouvrir(':memory:'),
    lieu = creerLieu(db, 'Maison des Tilleuls', '10.99.0.0/24'),
    box = appareils(db, lieu).find((x) => x.type === 'box')!.id;
  db.prepare('UPDATE lieu SET vu_a = 1, inventorie = 1').run();
  db.prepare("UPDATE appareil SET vu = 1, etat = 'ligne'").run();
  modifierAppareil(db, box, { champs: [{ nom: MAJ, valeur: '2026-12-01' }] });
  ecrireReglage(db, 'courriel', JSON.stringify({ utilisateur: 'a@b.test', vers: 'a@b.test', fuseau }));
  const partis: { sujet: string; texte: string; html: string }[] = [],
    recevoir = async (_: unknown, m: (typeof partis)[0]) => {
      partis.push(m);
    };
  const tour = async (quand: string, envoi = recevoir) => {
    const t = a(quand),
      n = partis.length;
    ecrireReglage(db, 'collecteur_vu', String(t));
    await envoyerRapports(db, envoi, t);
    return partis.slice(n).map((x) => x.sujet);
  };
  return {
    db,
    lieu,
    box,
    partis,
    recevoir,
    tour,
    choisir: (choix: Record<string, unknown>) => reglerRapports(db, { choix }),
  };
}

test('résumé du jour : coupé au départ, une fois par jour, à l’heure de la personne', async () => {
  const m = maison('Europe/Paris'),
    calme = ['La maison va bien. Rien à faire'];
  assert.deepEqual(courrielPublic(m.db)!.rapports, { jour: false, semestre: false, heure: 8 });
  assert.deepEqual(await m.tour('2026-12-10T12:00Z'), []);
  m.choisir({ jour: true }); // activé l'après-midi : le premier part demain
  assert.deepEqual(await m.tour('2026-12-10T13:00Z'), []);
  assert.deepEqual(await m.tour('2026-12-10T22:59Z'), []);
  assert.deepEqual(await m.tour('2026-12-11T06:59Z'), []);
  assert.deepEqual(await m.tour('2026-12-11T07:00Z'), calme);
  assert.deepEqual(await m.tour('2026-12-11T07:01Z'), []);
  assert.deepEqual(await m.tour('2026-12-11T22:00Z'), []);
  assert.deepEqual(await m.tour('2026-12-12T15:00Z'), calme); // arrêtée le matin : en retard, mais une seule fois
  m.choisir({ heure: 20 });
  assert.deepEqual(await m.tour('2026-12-13T07:00Z'), []);
  assert.deepEqual(await m.tour('2026-12-13T19:00Z'), calme);
  m.choisir({ jour: false });
  assert.deepEqual(await m.tour('2026-12-14T19:00Z'), []);
  for (const choix of [undefined, {}, { heure: 24 }, { heure: '8' }, { heure: 1.5 }, { jour: 1 }, { autre: true }])
    assert.throws(() => reglerRapports(m.db, { choix }), /incomplète/);
  assert.deepEqual(courrielPublic(m.db)!.rapports, { jour: false, semestre: false, heure: 20 });
});
test('rapport semestriel : 1er janvier et 1er juillet, à la place du résumé, rattrapé si Vigie était arrêtée', async () => {
  const m = maison();
  m.choisir({ jour: true, semestre: true });
  assert.deepEqual(await m.tour('2026-12-31T10:00Z'), []);
  assert.deepEqual(await m.tour('2027-01-01T07:59Z'), []);
  assert.deepEqual(await m.tour('2027-01-01T08:00Z'), ['Rapport sur les 6 derniers mois, Maison des Tilleuls']);
  assert.deepEqual(await m.tour('2027-01-01T09:00Z'), []);
  assert.equal((await m.tour('2027-01-02T08:00Z')).length, 1);
  m.choisir({ jour: false });
  assert.deepEqual(await m.tour('2027-06-30T23:00Z'), []);
  assert.equal((await m.tour('2027-07-04T12:00Z')).length, 1);
  assert.deepEqual(await m.tour('2027-12-31T23:00Z'), []);
  arreterCourriel(m.db);
  ecrireReglage(m.db, 'courriel', JSON.stringify({ fuseau: 'UTC' })); // repris un an plus tard : rien à rattraper
  assert.deepEqual(await m.tour('2028-08-01T12:00Z'), []);
  assert.equal(courrielPublic(m.db)!.rapports.semestre, true);
});
test('échec d’envoi : noté, retenté après la pause, puis un seul rapport', async () => {
  const m = maison(),
    refuser = async () => {
      throw { code: 'EAUTH' };
    };
  m.choisir({ jour: true });
  await m.tour('2026-12-10T06:00Z');
  await m.tour('2026-12-10T08:00Z', refuser);
  assert.match(courrielPublic(m.db)!.erreur, /refusé/);
  assert.deepEqual(await m.tour('2026-12-10T08:05Z'), []);
  assert.equal((await m.tour('2026-12-10T08:10Z')).length, 1);
  assert.equal(courrielPublic(m.db)!.erreur, '');
  assert.deepEqual(await m.tour('2026-12-10T08:20Z'), []);
});
test('contenu : ni analyse, ni appareil personnel, ni adresse, et un nom hostile reste du texte', async () => {
  const m = maison(),
    { db, lieu, box } = m,
    t = a('2026-12-10T12:00Z'),
    piege = '"><img src=//x.test><a href="//x.test">';
  ecrireReglage(db, 'collecteur_vu', String(t));
  const cam = inserer(db, {
      lieu,
      nom: `Caméra ${piege} 10.99.0.21`,
      type: 'camera',
      ip: '10.99.0.21',
      important: true,
      etat: 'panne',
      parent: box,
    }),
    tel = inserer(db, { lieu, nom: 'Téléphone de Zoé', type: 'tel', ip: '10.99.0.52', personnel: true });
  demander(db, lieu, cam, 'analyse');
  db.prepare("UPDATE tache SET etat = 'fait', resultat = ? WHERE id = ?").run(
    JSON.stringify({
      services: [
        { nom: 'Telnet', faire: 'coupe-le.', port: 23, risque: 'revoir' },
        { nom: 'FTP', faire: 'coupe-le.', port: 21, risque: 'revoir' },
      ],
    }),
    prendre(db, lieu)!.id,
  );
  noter(db, { lieu, appareil: cam, type: 'Panne', vif: true, titre: 'x', brut: `touchés : {${tel}}`, t: t - 3 * J });
  noter(db, { lieu, appareil: tel, type: 'Nouvel appareil', vif: true, titre: `{${tel}}`, brut: '', t: t - H });
  for (const periode of ['jour', 'mois', 'semestre']) await envoyerRapport(db, { periode, lieu }, m.recevoir, t);
  for (const x of m.partis) {
    for (const s of [x.sujet, x.texte, x.html]) assert.doesNotMatch(s, /Telnet|FTP|Zoé|10\.99/);
    assert.doesNotMatch(x.html, /<a\b|<script|<img src="?\/\/|https?:/);
  }
  assert.equal(m.partis[0].sujet, 'Un appareil est en panne. Trois choses à faire');
  assert.match(
    m.partis[0].texte,
    /1 panne, 0 nouvel appareil, 0 alerte de sécurité[^]*2 points relevés par les analyses/,
  );
  assert.doesNotMatch(m.partis[0].texte, /Vitesse/);
  assert.match(m.partis[2].texte, /depuis environ 3 jours[^]*Vitesse[^]*en 6 mois[^]*ne sait pas/);
  assert.doesNotMatch(m.partis[0].html, /cid:/);
  assert.ok(m.partis[2].html.includes('&lt;img src=//x.test&gt;'));
  assert.ok(m.partis.every((x) => Buffer.byteLength(x.html) < 100_000));
  // Deux maisons : un seul message. Celle que Vigie n'a pas encore vue n'y est pas.
  const b = creerLieu(db, 'Appartement', '10.99.1.0/24');
  await envoyerRapport(db, { periode: 'jour' }, m.recevoir, t);
  assert.doesNotMatch(m.partis[3].html, /Appartement/);
  await assert.rejects(envoyerRapport(db, { periode: 'jour', lieu: b }, m.recevoir, t), /encore rien vu/);
  db.prepare('UPDATE lieu SET vu_a = 1 WHERE id = ?').run(b);
  await envoyerRapport(db, { periode: 'jour' }, m.recevoir, t);
  assert.match(m.partis[4].sujet, /^Une maison demande ton attention\./);
  assert.match(m.partis[4].html, /Maison des Tilleuls, Appartement[^]*>Appartement</);
  for (const periode of [undefined, 'an', 'toString'])
    await assert.rejects(envoyerRapport(db, { periode }, m.recevoir, t), /incomplète/);
  ecrireReglage(db, 'mail_erreur', 'x');
  await assert.rejects(
    envoyerRapport(
      db,
      { periode: 'jour' },
      async () => {
        throw { code: 'ETIMEDOUT' };
      },
      t,
    ),
    /joindre le serveur/,
  );
  assert.equal(lireReglage(db, 'mail_erreur'), 'x');
  arreterCourriel(db);
  await assert.rejects(envoyerRapport(db, { periode: 'jour' }, m.recevoir, t), /compte d’envoi/);
});
test('période : 24 heures, 30 jours ou 6 mois, et les choses à faire ne remontent jamais à plus d’un mois', () => {
  const m = maison(),
    { db, lieu, box } = m,
    t = a('2026-12-10T12:00Z'),
    lire = (p: 'jour' | 'mois' | 'semestre') => lireRapport(db, lieu, t, p)!.rapport;
  ecrireReglage(db, 'collecteur_vu', String(t));
  for (const il_y_a of [2 * H, 10 * J, 100 * J, 200 * J]) {
    noter(db, { lieu, appareil: box, type: 'Panne', vif: true, titre: 'x', brut: '', t: t - il_y_a });
    noter(db, { lieu, appareil: box, type: 'Retour', vif: false, titre: 'x', brut: '', t: t - il_y_a + H });
  }
  assert.deepEqual(
    (['jour', 'mois', 'semestre'] as const).map((p) => lire(p).chiffres[0]),
    [
      { n: 1, nom: 'panne' },
      { n: 2, nom: 'pannes' },
      { n: 3, nom: 'pannes' },
    ],
  );
  noter(db, { lieu, appareil: null, type: 'Sécurité', vif: true, titre: 'ancienne', brut: '', t: t - 60 * J });
  assert.deepEqual(
    [lire('semestre').chiffres[2].n, lire('semestre').aFaire.length, lire('semestre').calme],
    [1, 0, true],
  );
  noter(db, { lieu, appareil: null, type: 'Sécurité', vif: true, titre: 'récente', brut: '', t: t - 10 * J });
  assert.deepEqual([lire('jour').aFaire.length, lire('mois').aFaire.length], [0, 1]); // pas trente matins de suite
  noter(db, {
    lieu,
    appareil: null,
    type: 'Connexion',
    vif: true,
    titre: 'Connexion lente ou instable',
    brut: '',
    t: t - 2 * J,
  });
  assert.match(lire('jour').vitesse.join(' '), /une fois en 24 heures/); // commencée avant, toujours là
});
