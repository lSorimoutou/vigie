// Les tâches demandées depuis l'interface, et deux maisons aux mêmes adresses. Aucun paquet ne sort.

import assert from 'node:assert/strict';
import test from 'node:test';
import { conclureAnalyse } from '../lib/analyse.ts';
import {
  appareils,
  creerLieu,
  evenements,
  inserer,
  type LieuBase,
  lieux,
  modifierAppareil,
  ouvrir,
} from '../lib/base.ts';
import { adresseDe, dansUneUrl } from '../lib/regles.ts';
import { demanderScan, lireScan, scansDuJour } from '../lib/scan.ts';
import { demander, enCours, finies, prendre, type Tache } from '../lib/taches.ts';
import { conclureScan, executerScan, REPERES } from './scan.ts';
import type { Sonde } from './sonde.ts';
import { abandonner, tourTaches } from './taches.ts';

const maison = () => {
  const db = ouvrir(':memory:'),
    lieu = creerLieu(db, 'Test', '10.0.0.0/28');
  return {
    db,
    lieu,
    cam: inserer(db, { lieu, nom: 'Caméra', type: 'camera', ip: '10.0.0.6' }),
    tel: inserer(db, { lieu, nom: 'Téléphone', type: 'tel', ip: '10.0.0.5', personnel: true }),
  };
};
const genre = (executer: (a: string) => Promise<unknown>) => ({
    executer,
    conclure: (_: unknown, __: Tache, brut: unknown) => brut,
  }),
  avec = (f: (a: string) => Promise<unknown>) => ({
    analyse: genre(f),
    connexion: genre(f),
    scan: genre(f),
    audit: genre(f),
  });

test('une tâche part vers la bonne adresse, une seule fois, et une erreur se lit', async () => {
  const { db, lieu, cam } = maison(),
    vues: string[] = [];
  demander(db, lieu, cam, 'analyse');
  demander(db, lieu, cam, 'analyse');
  assert.equal(enCours(db, lieu).length, 1);
  await tourTaches(
    db,
    avec(async (a) => {
      vues.push(a);
      return { ok: 1 };
    }),
  );
  assert.deepEqual(vues, ['10.0.0.6']);
  assert.deepEqual(finies(db, lieu, 'analyse', cam)[0].resultat, { ok: 1 });
  demander(db, lieu, null, 'connexion');
  await tourTaches(
    db,
    avec(async (a) => {
      vues.push(a);
      throw new Error('x');
    }),
  );
  assert.equal(vues[1], '10.0.0.1');
  assert.match(finies(db, lieu, 'connexion')[0].erreur, /Réessaie/);
});
test('un appareil personnel ne s’analyse qu’avec l’accord, sans heure ni ancien résultat, et tout s’efface avec l’accord', async () => {
  const { db, lieu, tel } = maison(),
    ok = avec(async () => ({}));
  assert.throws(() => demander(db, lieu, tel, 'analyse'), /personnel/);
  modifierAppareil(db, tel, { analysable: true });
  for (let i = 0; i < 2; i++) {
    demander(db, lieu, tel, 'analyse');
    await tourTaches(db, ok);
  }
  const l = finies(db, lieu, 'analyse', tel);
  assert.equal(l.length, 1);
  for (const t of [l[0].t, l[0].fini!]) assert.equal(new Date(t).toISOString().slice(11), '12:00:00.000Z');
  modifierAppareil(db, tel, { analysable: false });
  assert.equal(finies(db, lieu, 'analyse', tel).length, 0);
});
test('un appareil retiré pendant le travail, ou un redémarrage, ne bloque rien', async () => {
  const { db, lieu, cam } = maison();
  demander(db, lieu, cam, 'analyse');
  await tourTaches(
    db,
    avec(async () => {
      db.prepare('DELETE FROM appareil WHERE id = ?').run(cam);
      return {};
    }),
  );
  assert.equal(enCours(db, lieu).length, 0);
  demander(db, lieu, null, 'connexion');
  db.exec("UPDATE tache SET etat = 'encours'");
  abandonner(db);
  assert.equal(finies(db, lieu, 'connexion')[0].etat, 'echec');
});
test('deux maisons aux mêmes adresses : refusées par le même chemin, acceptées avec un site ou un agent', () => {
  const { db } = maison();
  assert.throws(() => creerLieu(db, 'B', '10.0.0.0/28'), /déjà ces adresses/);
  const b = creerLieu(db, 'B', '10.0.0.0/28', 'relais', '7');
  creerLieu(db, 'C', '10.0.0.0/28', 'agent');
  assert.throws(() => creerLieu(db, 'D', '10.0.0.0/28', 'relais', 7), /déjà ces adresses/);
  assert.throws(() => creerLieu(db, 'D', '10.0.0.0/28', 'relais', 70000), /65535/);
  assert.equal(appareils(db).filter((a) => a.ip === '10.0.0.1').length, 3);
  assert.equal(adresseDe(lieux(db).find((l) => l.id === b)!, '10.1.1.16'), 'fd7a:115c:a1e0:b1a:0:7:a01:110'); // exemple de la documentation de Tailscale
  assert.equal(dansUneUrl('fd7a::1'), '[fd7a::1]');
  assert.equal(dansUneUrl('10.0.0.1'), '10.0.0.1');
});

// ---- Le scan complet ----
const essais: [string, number][] = [];
const reseau = (r: Record<string, number[]>, noms: Record<string, string> = {}): Sonde => {
  const jamais = async () => {
    throw new Error('le scan ne doit pas faire de ping');
  };
  return {
    ping: jamais,
    joindre: jamais,
    qualite: jamais,
    portsOuverts: jamais,
    port: async (ip, p) => {
      essais.push([ip, p]);
      return { repond: !!r[ip]?.includes(p), latence: null };
    },
    nomDonneParLaBox: async (_, ip) => noms[ip] ?? '',
  };
};
const genres = (s: Sonde, analyses: string[]) => ({
  connexion: genre(async () => ({})),
  audit: genre(async () => ({ upnp: null, cameras: [] })),
  analyse: {
    executer: async (a: string) => {
      analyses.push(a);
      return { ouverts: [{ port: 80, protocole: 'tcp' }], dureeMs: 1 };
    },
    conclure: conclureAnalyse,
  },
  scan: {
    executer: (a: string, sig: AbortSignal, l: LieuBase, db: ReturnType<typeof ouvrir>) =>
      executerScan(a, sig, l, db, s),
    conclure: conclureScan,
  },
});

test('scan complet : toutes les adresses sans fiche, sans ping, puis une analyse par appareil non protégé', async () => {
  const { db, lieu, cam, tel } = maison(),
    analyses: string[] = [];
  db.prepare('UPDATE lieu SET inventorie = 1').run();
  essais.length = 0;
  const g = genres(reseau({ '10.0.0.9': [23, 8080], '10.0.0.10': [62078] }, { '10.0.0.11': 'sonnette' }), analyses);
  demanderScan(db, lieu);
  demanderScan(db, lieu);
  assert.deepEqual(
    enCours(db, lieu).map((t) => t.genre),
    ['scan', 'audit'],
  );
  assert.equal(lireScan(db, lieu).enCours, 'attente');
  await tourTaches(db, g);
  assert.deepEqual([...new Set(essais.map((e) => e[0]))].length, 11);
  assert.ok(!essais.some(([ip]) => ['10.0.0.1', '10.0.0.5', '10.0.0.6'].includes(ip)));
  assert.equal(essais.length, 11 * REPERES.length);
  const par = (ip: string) => appareils(db, lieu).find((a) => a.ip === ip)!;
  assert.deepEqual([par('10.0.0.9').muet, par('10.0.0.11').muet, par('10.0.0.10').type], [false, true, 'tel']);
  assert.deepEqual(
    [lireScan(db, lieu).enCours, lireScan(db, lieu).reste, lireScan(db, lieu).derniere!.nouveaux],
    ['analyses', 4, 2],
  ); // box, caméra et les deux objets trouvés
  demander(db, lieu, null, 'connexion');
  await tourTaches(db, g);
  assert.equal(finies(db, lieu, 'connexion').length, 1); // une demande faite à la main passe devant
  for (let i = 0; i < 6; i++) await tourTaches(db, g);
  assert.deepEqual(analyses.sort(), ['10.0.0.1', '10.0.0.11', '10.0.0.6', '10.0.0.9']);
  const l = lireScan(db, lieu);
  assert.deepEqual(
    [l.enCours, l.proteges, l.lignes.map((x) => x.ip)],
    [null, 2, ['10.0.0.1', '10.0.0.6', '10.0.0.9', '10.0.0.11']],
  );
  assert.equal(l.lignes[1].ports[0].port, 80);
  assert.deepEqual(
    evenements(db)
      .filter((e) => e.type === 'Action')
      .map((e) => e.titre),
    ['Scan complet : toutes les adresses sont vérifiées'],
  ); // pas une ligne par appareil
  // Un objet qui se révèle personnel disparaît du tableau, avec ses ports.
  modifierAppareil(db, cam, { type: 'tel' });
  assert.ok(!lireScan(db, lieu).lignes.some((x) => x.id === cam));
  assert.ok(!lireScan(db, lieu).lignes.some((x) => x.id === tel));
});
test('scan du jour : seul, une fois par 24 heures, discret, jamais un appareil personnel même avec accord', async () => {
  const { db, lieu, tel } = maison(),
    analyses: string[] = [],
    g = genres(reseau({}), analyses),
    T = Date.now(),
    H = 36e5,
    n = () => finies(db, lieu, 'scan').length,
    tout = async () => {
      for (let i = 0; i < 5; i++) await tourTaches(db, g);
    };
  modifierAppareil(db, tel, { analysable: true });
  scansDuJour(db, T);
  assert.equal(enCours(db, lieu).length, 0); // pas avant le premier inventaire
  db.prepare('UPDATE lieu SET inventorie = 1').run();
  scansDuJour(db, T);
  scansDuJour(db, T);
  await tout();
  assert.equal(n(), 1);
  assert.deepEqual(analyses.sort(), ['10.0.0.1', '10.0.0.6']);
  assert.equal(evenements(db).length, 0);
  scansDuJour(db, T + 23 * H);
  assert.equal(enCours(db, lieu).length, 0);
  scansDuJour(db, T + 25 * H);
  await tout();
  assert.equal(n(), 2);
  demanderScan(db, lieu);
  await tout();
  assert.ok(analyses.includes('10.0.0.5')); // à la main, l'accord compte
  // Maison coupée pendant le scan : rien n'est inventé, nouvel essai trois heures plus tard.
  scansDuJour(db, T + 50 * H);
  db.prepare('UPDATE lieu SET joignable = 0').run();
  await tout();
  assert.match(lireScan(db, lieu).echec!.erreur, /ne répondait pas/);
  db.prepare('UPDATE lieu SET joignable = 1').run();
  scansDuJour(db, Date.now() + 2 * H);
  assert.equal(enCours(db, lieu).length, 0);
  scansDuJour(db, Date.now() + 4 * H);
  assert.equal(enCours(db, lieu).length, 2);
});
test('une analyse demandée à la main passe devant celles du scan', () => {
  const { db, lieu, cam } = maison();
  demander(db, lieu, appareils(db, lieu).find((a) => a.type === 'box')!.id, 'analyse', true);
  demander(db, lieu, cam, 'analyse', true);
  demander(db, lieu, cam, 'analyse');
  assert.equal(enCours(db, lieu).length, 2);
  assert.deepEqual(
    [prendre(db, lieu)].map((t) => [t!.appareil, t!.fond]),
    [[cam, 0]],
  );
});
test('scan du jour : un service qui va et vient ne crie qu’une fois', async () => {
  const { db, lieu, cam } = maison(),
    alertes = () => evenements(db).filter((e) => e.type === 'Sécurité').length;
  const jour = async (ports: number[]) => {
    demander(db, lieu, cam, 'analyse', true);
    await tourTaches(db, {
      ...genres(reseau({}), []),
      analyse: {
        executer: async () => ({ ouverts: ports.map((port) => ({ port, protocole: 'tcp' })), dureeMs: 1 }),
        conclure: conclureAnalyse,
      },
    });
  };
  await jour([80]);
  await jour([80, 23]);
  assert.equal(alertes(), 1);
  for (let i = 0; i < 3; i++) {
    await jour([80]);
    await jour([80, 23]);
  }
  assert.equal(alertes(), 1);
});
test('scan d’une maison à agent : seulement les analyses, l’agent ne reçoit jamais « scan »', () => {
  const { db } = maison(),
    b = creerLieu(db, 'B', '10.0.0.0/28', 'agent');
  inserer(db, { lieu: b, nom: 'Télé', type: 'tele', ip: '10.0.0.7' });
  demanderScan(db, b);
  assert.deepEqual(
    enCours(db, b).map((t) => t.genre),
    ['analyse', 'analyse'],
  );
  assert.equal(lireScan(db, b).derniere!.essayees, null);
});
