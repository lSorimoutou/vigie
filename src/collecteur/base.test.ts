// Le collecteur et la base ensemble, sur un faux réseau : aucun paquet ne sort.

import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  ajouterAppareil,
  appareils,
  creerLieu,
  ecrireReglage,
  evenements,
  fusionner,
  inserer,
  latenceHabituelle,
  latences24h,
  lieux,
  lireReglage,
  modifierAppareil,
  noterLatence,
  ouvrir,
  ranger,
  retirerAppareil,
} from '../lib/base.ts';
import { arreterCourriel, courrielPublic, type Envoi, envoyerAlertes, reglerCourriel } from '../lib/courriel.ts';
import { modifierRegle } from '../lib/moteur.ts';
import { chercher, confirmer, mesurer, noterReprise, type Sonde } from './index.ts';

const faux = (reseau: Record<string, { nom?: string; ports?: number[] }>): Sonde => {
  const m = (repond: boolean) => ({ repond, latence: repond ? 150 : null });
  return {
    joindre: async (ip) => m(ip in reseau),
    ping: async (ip) => m(ip in reseau),
    qualite: async (ip) => (ip in reseau ? { ms: 150, pertes: 0 } : null),
    port: async (ip, p) => m(!!reseau[ip]?.ports?.includes(p)),
    portsOuverts: async (ip) => reseau[ip]?.ports ?? [],
    nomDonneParLaBox: async (_, ip) => reseau[ip]?.nom ?? '',
  };
};
const R: Record<string, { nom?: string; ports?: number[] }> = {
  '10.0.0.1': {},
  '10.0.0.5': { nom: 'iphone-x', ports: [62078] },
  '10.0.0.6': { ports: [6444] },
  '10.0.0.7': {},
};
async function maison() {
  const db = ouvrir(':memory:'),
    id = creerLieu(db, 'Test', '10.0.0.0/28'),
    l = () => lieux(db).find((x) => x.id === id)!;
  await mesurer(db, l(), faux(R));
  await chercher(db, l(), true, faux(R));
  return { db, id, l, par: (ip: string) => appareils(db, id).find((a) => a.ip === ip) };
}

test('premier inventaire : tout le monde apparaît, seuls les inconnus sont « nouveaux »', async () => {
  const { db, par } = await maison();
  assert.equal(par('10.0.0.5')!.type, 'tel');
  assert.ok(par('10.0.0.5')!.personnel);
  assert.ok(!par('10.0.0.5')!.nouveau);
  assert.equal(par('10.0.0.6')!.type, 'clim');
  assert.ok(par('10.0.0.7')!.nouveau);
  assert.deepEqual(
    evenements(db).map((e) => e.titre),
    ['Premier inventaire terminé'],
  );
});
test('un nouvel appareil doit être vu deux fois, et une seule ligne est écrite', async () => {
  const { db, l, par } = await maison(),
    plus = faux({ ...R, '10.0.0.9': { nom: 'tiens' } });
  await chercher(db, l(), false, plus);
  assert.equal(par('10.0.0.9'), undefined);
  await confirmer(db, l(), plus);
  assert.ok(par('10.0.0.9')!.nouveau);
  await chercher(db, l(), false, plus);
  await confirmer(db, l(), plus);
  assert.equal(evenements(db).filter((e) => e.type === 'Nouvel appareil').length, 1);
  await chercher(db, l(), false, faux({ ...R, '10.0.0.10': {} }));
  await confirmer(db, l(), faux(R));
  assert.equal(par('10.0.0.10'), undefined);
});
test('changer d’adresse avec le même nom ne crée pas un nouveau', async () => {
  const { db, l, par } = await maison(),
    { '10.0.0.5': tel, ...reste } = R,
    bouge = faux({ ...reste, '10.0.0.12': tel }),
    id = par('10.0.0.5')!.id;
  await mesurer(db, l(), bouge);
  await chercher(db, l(), false, bouge);
  await confirmer(db, l(), bouge);
  assert.equal(par('10.0.0.12')!.id, id);
});
test('aucune heure de présence d’un appareil personnel dans la base', async () => {
  const { db, l, par } = await maison(),
    { '10.0.0.5': _, ...absent } = R,
    tel = par('10.0.0.5')!;
  for (let i = 0; i < 5; i++) await mesurer(db, l(), faux(absent));
  await mesurer(db, l(), faux(R));
  assert.equal(evenements(db).filter((e) => e.appareil === tel.id).length, 0);
  assert.equal(new Date(tel.vu).toISOString().slice(11), '12:00:00.000Z');
  // Déclaré personnel après coup : ses pannes passées s'effacent.
  const clim = par('10.0.0.6')!,
    { '10.0.0.6': __, ...sansClim } = R;
  for (let i = 0; i < 4; i++) await mesurer(db, l(), faux(sansClim));
  assert.equal(evenements(db).filter((e) => e.appareil === clim.id).length, 1);
  modifierAppareil(db, clim.id, { personnel: true });
  assert.equal(evenements(db).filter((e) => e.appareil === clim.id).length, 0);
});
test('fiche : refus et fusion', async () => {
  const { db, id, l, par } = await maison(),
    clim = par('10.0.0.6')!,
    box = par('10.0.0.1')!;
  assert.throws(() => modifierAppareil(db, box.id, { parent: clim.id }), /boucle/);
  assert.throws(() => modifierAppareil(db, clim.id, { nom: '  ' }), /vide/);
  assert.throws(() => modifierAppareil(db, clim.id, { ip: '8.8.8.8' }), /plage/);
  assert.throws(() => modifierAppareil(db, clim.id, { ip: '10.0.0.7' }), /déjà/);
  assert.throws(() => creerLieu(db, 'Autre', '10.0.0.0/24'), /déjà/);
  assert.throws(() => creerLieu(db, 'Autre', '1.1.1.0/24'), /privée/);
  modifierAppareil(db, clim.id, { nom: 'Clim chambre', positions: { dependance: { x: 1.4, y: 2 } }, type: 'internet' });
  assert.deepEqual(
    [par('10.0.0.6')!.nom, par('10.0.0.6')!.type, par('10.0.0.6')!.positions.dependance],
    ['Clim chambre', 'clim', { x: 1, y: 2 }],
  );
  ranger(db, id, 'dependance');
  assert.deepEqual(par('10.0.0.6')!.positions, {});
  const pont = ajouterAppareil(db, { lieu: id, nom: 'Pont', type: 'pont' });
  modifierAppareil(db, clim.id, { parent: pont });
  retirerAppareil(db, pont);
  assert.equal(par('10.0.0.6')!.parent, box.id);
  fusionner(db, par('10.0.0.7')!.id, clim.id);
  assert.equal(par('10.0.0.7')!.nom, 'Clim chambre');
  assert.equal(par('10.0.0.6'), undefined);
  await mesurer(db, l(), faux(R));
  assert.equal(par('10.0.0.7')!.etat, 'ligne');
});
test('latence : jamais pour un appareil personnel ou inconnu, et effacée s’il le devient', async () => {
  const { db, l, par } = await maison(),
    clim = par('10.0.0.6')!.id;
  await mesurer(db, l(), faux(R));
  assert.deepEqual(Object.keys(latences24h(db)).sort(), [par('10.0.0.1')!.id, clim].sort());
  assert.equal(latences24h(db)[clim][23], 150);
  assert.equal(latenceHabituelle(db, clim), null);
  for (let k = 1; k < 30; k++) noterLatence(db, clim, k === 3 ? 5000 : 100, Date.now() - k * 36e5);
  assert.equal(latenceHabituelle(db, clim), 100);
  modifierAppareil(db, clim, { type: 'tel' });
  assert.equal(latences24h(db)[clim], undefined);
});
test('courriel : essai d’abord, un seul envoi groupé, rien de perdu, mot de passe jamais montré', async () => {
  const { db, l, par } = await maison(),
    partis: { sujet: string; texte: string }[] = [],
    clim = par('10.0.0.6')!,
    { '10.0.0.6': _, ...sansClim } = R;
  const ok: Envoi = async (_, m) => {
      partis.push(m);
    },
    casse: Envoi = async () => {
      throw Object.assign(new Error('non'), { code: 'EAUTH' });
    };
  const d = {
    serveur: 'smtp.exemple.test',
    port: '465',
    utilisateur: 'vigie@exemple.test',
    motDePasse: 'secret-essai',
    vers: '',
    fuseau: 'Europe/Paris',
  };
  for (let i = 0; i < 4; i++) await mesurer(db, l(), faux(sansClim)); // avant le réglage : ne partira jamais
  await mesurer(db, l(), faux(R));
  modifierAppareil(db, clim.id, { nom: 'Clim', important: true });
  await assert.rejects(reglerCourriel(db, d, casse), /mot de passe refusé/);
  assert.equal(courrielPublic(db), null);
  await assert.rejects(reglerCourriel(db, { ...d, utilisateur: 'a@b\nBcc: x@y' }, ok), /adresse/);
  await assert.rejects(reglerCourriel(db, { ...d, port: 25 }, ok), /port/);
  await reglerCourriel(db, d, ok);
  assert.equal(partis.length, 1);
  assert.ok(!JSON.stringify(courrielPublic(db)).includes('secret-essai'));
  await assert.rejects(reglerCourriel(db, { ...d, motDePasse: '', serveur: 'autre.test' }, ok), /mot de passe/); // il ne part pas ailleurs
  await envoyerAlertes(db, ok);
  assert.equal(partis.length, 1);
  const plus = faux({ ...sansClim, '10.0.0.9': { nom: 'tiens' } });
  await chercher(db, l(), false, plus);
  await confirmer(db, l(), plus);
  for (let i = 0; i < 4; i++) await mesurer(db, l(), plus);
  const t = Date.now();
  await envoyerAlertes(db, casse, t);
  assert.match(lireReglage(db, 'mail_erreur')!, /refusé/);
  await envoyerAlertes(db, ok, t + 1000);
  assert.equal(partis.length, 1); // on patiente avant de réessayer
  await envoyerAlertes(db, ok, t + 11 * 60_000);
  await envoyerAlertes(db, ok, t + 12 * 60_000);
  assert.equal(partis.length, 2);
  assert.equal(partis[1].sujet, '2 alertes');
  assert.match(partis[1].texte, /Clim est en panne/);
  assert.match(partis[1].texte, /Tiens vient d’arriver/);
  assert.ok(!partis[1].texte.includes('10.0.0.'));
  assert.equal(lireReglage(db, 'mail_erreur'), undefined);
  // Un appareil non important ne dérange personne ; un lieu injoignable seulement si on l'a demandé.
  modifierAppareil(db, clim.id, { important: false });
  await mesurer(db, l(), faux(R));
  for (let i = 0; i < 4; i++) await mesurer(db, l(), faux({}));
  await envoyerAlertes(db, ok);
  assert.equal(partis.length, 3);
  assert.match(partis[2].sujet, /Clim est de retour/); // promis par l'e-mail de la panne
  modifierRegle(db, 'injoignable', { mail: true });
  await mesurer(db, l(), faux(R));
  for (let i = 0; i < 4; i++) await mesurer(db, l(), faux({}));
  await envoyerAlertes(db, ok, Date.now() + 20 * 60_000);
  await mesurer(db, l(), faux(R));
  await envoyerAlertes(db, ok);
  partis.length = 0;
  const coupure = async () => {
    for (let i = 0; i < 4; i++) await mesurer(db, l(), faux({}));
  };
  await coupure();
  await envoyerAlertes(db, ok);
  await mesurer(db, l(), faux(R));
  await envoyerAlertes(db, ok, Date.now() + 20 * 60_000);
  assert.equal(partis.length, 0); // coupure de moins de 15 minutes
  await coupure();
  await envoyerAlertes(db, ok, Date.now() + 13 * 60_000);
  assert.equal(partis[0].sujet, 'Lieu injoignable');
  await mesurer(db, l(), faux(R));
  await envoyerAlertes(db, ok);
  assert.match(partis[1].sujet, /de nouveau joignable/);
  arreterCourriel(db);
  assert.equal(courrielPublic(db), null);
});
test('un arrêt de la surveillance se voit dans le journal, pas un simple redémarrage', async () => {
  const { db } = await maison(),
    t = Date.now(),
    vus = () => evenements(db).filter((e) => e.type === 'Surveillance');
  noterReprise(db, t);
  assert.equal(vus().length, 0); // tout premier démarrage
  ecrireReglage(db, 'collecteur_vu', String(t));
  noterReprise(db, t + 2 * 60_000);
  assert.equal(vus().length, 0);
  noterReprise(db, t + 3 * 36e5);
  assert.equal(vus().length, 1);
  assert.match(vus()[0].brut, /environ 3 h/);
});
test('un appareil reconnu porte le nom de son type, un nom choisi ne bouge jamais', async () => {
  const { db, id, l, par } = await maison(),
    clim2 = faux({ ...R, '10.0.0.8': { ports: [6444] } });
  assert.deepEqual(
    [par('10.0.0.6')!.nom, par('10.0.0.5')!.nom, par('10.0.0.7')!.nom],
    ['Climatiseur', 'iPhone X', 'Appareil 7'],
  );
  await chercher(db, l(), false, clim2);
  await confirmer(db, l(), clim2);
  assert.equal(par('10.0.0.8')!.nom, 'Climatiseur 2');
  modifierAppareil(db, par('10.0.0.7')!.id, { type: 'lampe' });
  assert.equal(par('10.0.0.7')!.nom, 'Lampe');
  modifierAppareil(db, par('10.0.0.7')!.id, { type: 'camera' });
  assert.equal(par('10.0.0.7')!.nom, 'Caméra');
  modifierAppareil(db, par('10.0.0.7')!.id, { nom: 'Caméra du portail' });
  modifierAppareil(db, par('10.0.0.7')!.id, { type: 'lampe' });
  assert.equal(par('10.0.0.7')!.nom, 'Caméra du portail');
  modifierAppareil(db, par('10.0.0.5')!.id, { type: 'tablette' });
  assert.equal(par('10.0.0.5')!.nom, 'iPhone X');
  assert.equal(appareils(db, id).length, 6);
});
test('mise à niveau : « Appareil 11 » devient « Climatiseur », le reste ne bouge pas', () => {
  const f = join(mkdtempSync(join(tmpdir(), 'vigie-')), 'v.db'),
    db = ouvrir(f),
    id = creerLieu(db, 'Test', '10.0.0.0/28');
  const mettre = (nom: string, type: 'clim' | 'inconnu' | 'enceinte', ip: string) =>
    inserer(db, { lieu: id, nom, type, ip });
  const mac = inserer(db, {
    lieu: id,
    nom: 'air-de-lea',
    nomReseau: 'air-de-lea',
    type: 'inconnu',
    ip: '10.0.0.10',
    nouveau: true,
  });
  mettre('Appareil 11', 'clim', '10.0.0.11');
  mettre('Appareil 12', 'clim', '10.0.0.12');
  mettre('Appareil 13', 'inconnu', '10.0.0.13');
  mettre('Echo du salon', 'enceinte', '10.0.0.14');
  db.exec(
    'DROP INDEX evenement_statut; ALTER TABLE evenement DROP COLUMN statut; ALTER TABLE evenement DROP COLUMN suivi; ALTER TABLE evenement DROP COLUMN niveau; ALTER TABLE evenement DROP COLUMN fait; ALTER TABLE evenement DROP COLUMN regle; ALTER TABLE evenement DROP COLUMN n; ALTER TABLE appareil DROP COLUMN annonces; DROP TABLE regle; ALTER TABLE lieu DROP COLUMN livebox; ALTER TABLE lieu DROP COLUMN audit; ALTER TABLE lieu DROP COLUMN acces; ALTER TABLE lieu DROP COLUMN site; ALTER TABLE appareil DROP COLUMN mac; ALTER TABLE appareil DROP COLUMN analysable; ALTER TABLE appareil DROP COLUMN autorise; ALTER TABLE appareil DROP COLUMN muet; ALTER TABLE tache DROP COLUMN fond; PRAGMA user_version = 2',
  );
  db.close();
  const apres = appareils(ouvrir(f)),
    m = apres.find((a) => a.id === mac)!;
  assert.deepEqual(
    [m.type, m.personnel, m.nouveau, new Date(m.vu).toISOString().slice(11, 16)],
    ['ordi', true, false, '12:00'],
  );
  assert.deepEqual(
    apres.slice(2).map((a) => a.nom),
    ['MacBook Air de Lea', 'Climatiseur', 'Climatiseur 2', 'Appareil 13', 'Echo du salon'],
  );
});
test('un iPhone en veille ou une caméra muette est trouvé par son nom sur la box, sans être dit présent ni compté deux fois', async () => {
  const { db, id, l, par } = await maison(),
    noms: Record<string, string> = {
      '10.0.0.11': 'iphone-de-lea',
      '10.0.0.12': 'iphone-x',
      '10.0.0.13': 'camera-muette',
      '10.0.0.14': 'ip-10-0-0-14',
    };
  const veille: Sonde = { ...faux(R), nomDonneParLaBox: async (_, ip) => noms[ip] ?? R[ip]?.nom ?? '' };
  await chercher(db, l(), false, veille);
  assert.equal(par('10.0.0.11'), undefined); // seulement avec la recherche complète
  await chercher(db, l(), true, veille);
  await chercher(db, l(), true, veille);
  const t = par('10.0.0.11')!;
  assert.deepEqual([t.nom, t.etat, t.personnel], ['iPhone de Lea', 'silencieux', true]);
  assert.equal(par('10.0.0.12'), undefined);
  assert.equal(par('10.0.0.14'), undefined);
  assert.equal(appareils(db, id).length, 7); // un nom fabriqué avec l'adresse ne prouve rien
  const c = par('10.0.0.13')!;
  assert.deepEqual([c.etat, c.nouveau, c.muet], ['silencieux', true, true]);
  modifierAppareil(db, c.id, { type: 'camera', nouveau: false, important: true });
  for (let i = 0; i < 5; i++) await mesurer(db, l(), veille);
  assert.equal(evenements(db).filter((e) => e.type === 'Panne').length, 0);
  assert.equal(par('10.0.0.13')!.etat, 'silencieux'); // reconnue, mais toujours pas de fausse panne
  // Elle finit par répondre : c'est maintenant un appareil ordinaire, son silence compte.
  await mesurer(db, l(), faux({ ...R, '10.0.0.13': {} }));
  assert.deepEqual([par('10.0.0.13')!.etat, par('10.0.0.13')!.muet], ['ligne', false]);
  for (let i = 0; i < 3; i++) await mesurer(db, l(), veille);
  assert.equal(par('10.0.0.13')!.etat, 'panne');
});
test('un appareil ajouté à la main qui ignore le ping n’est pas déclaré en panne', async () => {
  const { db, id, l, par } = await maison();
  ajouterAppareil(db, { lieu: id, nom: 'Caméra', type: 'camera', ip: '10.0.0.12' });
  for (let i = 0; i < 5; i++) await mesurer(db, l(), faux(R));
  assert.equal(par('10.0.0.12')!.etat, 'silencieux');
  for (let i = 0; i < 4; i++) await mesurer(db, l(), faux({}));
  assert.equal(l().joignable, false); // les autres jugent toujours le lieu
});
