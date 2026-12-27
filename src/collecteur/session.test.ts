import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dossier = await mkdtemp(join(tmpdir(), 'vigie-'));
process.env.DATA_DIR = dossier;
delete process.env.VIGIE_PASSWORD;
const { base, lireReglage } = await import('../lib/base.ts');
const s = await import('../lib/session.ts');
after(() => rm(dossier, { recursive: true, force: true }));
const BON = 'un mot de passe assez long';

test('première ouverture : rien ne marche sans le code du serveur', async () => {
  assert.equal(s.origine(), 'absent');
  assert.equal(s.jetonValide(s.creerJeton()), false);
  assert.equal(await s.essayer(''), false);
  await assert.rejects(s.choisirMotDePasse('trop court', s.codeInstallation()), /12 signes/);
  await assert.rejects(s.choisirMotDePasse(BON, 'deadbeef'), /bon code/);
  await assert.rejects(s.choisirMotDePasse(BON, undefined), /bon code/);
  const code = s.codeInstallation();
  await s.choisirMotDePasse(BON, ` ${code.toUpperCase()} `);
  assert.equal(s.origine(), 'choisi');
  assert.doesNotMatch(lireReglage(base(), 'mot_de_passe')!, /passe/); // une empreinte, jamais le texte
  await assert.rejects(s.choisirMotDePasse('un autre, assez long', code), /bon mot de passe/); // le code ne sert qu'une fois
  assert.equal(statSync(join(dossier, 'vigie.db')).mode & 0o077, 0);
});

test('changer de mot de passe, ou se déconnecter, coupe les anciennes sessions', async () => {
  assert.equal(await s.essayer(BON), true);
  const un = s.creerJeton();
  assert.equal(s.jetonValide(un), true);
  await s.choisirMotDePasse('le nouveau, assez long', BON);
  assert.equal(s.jetonValide(un), false);
  assert.equal(await s.essayer(BON), false);
  const deux = s.creerJeton();
  s.deconnecterPartout();
  assert.equal(s.jetonValide(deux), false);
  assert.equal(await s.essayer('le nouveau, assez long'), true);
});

test('des essais en rafale attendent leur tour, et le bon mot de passe marche encore après', async () => {
  const debut = Date.now(),
    r = await Promise.allSettled(
      Array.from({ length: 12 }, (_, i) => s.essayer(i === 2 ? 'le nouveau, assez long' : 'faux')),
    );
  assert.equal(r.filter((x) => x.status === 'rejected').length, 2);
  assert.ok(Date.now() - debut > 8000);
  assert.equal(await s.essayer('le nouveau, assez long'), true);
});

test('un inconnu qui remplit la file ne bloque pas un appareil déjà connecté', async () => {
  const jeton = s.creerJetonAppareil();
  s.deconnecterPartout();
  assert.equal(s.appareilConnu(jeton), true); // il survit à la déconnexion…
  assert.equal(s.jetonValide(jeton), false); // …mais n'ouvre rien
  for (const faux of [undefined, '', 'x', 'x.y', `${jeton}0`, jeton.replace(/^./, 'z'), s.creerJeton()])
    assert.equal(s.appareilConnu(faux), false);
  const attaque = Array.from({ length: 10 }, () => s.essayer('faux')),
    debut = Date.now();
  await assert.rejects(s.essayer('le nouveau, assez long'), /Trop d’essais/);
  assert.equal(await s.essayer('le nouveau, assez long', true), true);
  await s.redemander('le nouveau, assez long');
  assert.ok(Date.now() - debut < 3000);
  await Promise.all(attaque);
});

test('box : seule une box de la liste, que Vigie sait lire, peut être reliée', async () => {
  const { BOITES, demanderBoite } = await import('../lib/boites.ts'),
    { reglerLivebox } = await import('../lib/volume.ts'),
    { creerLieu } = await import('../lib/base.ts');
  const lieu = creerLieu(base(), 'Essai', '10.99.0.0/24', 'relais', null) as string;
  for (const boite of ['salt', 'autre', '__proto__', null])
    assert.throws(() => reglerLivebox(base(), lieu, 'x', 'UTC', false, boite), /pas encore lire/);
  const u = new URL(demanderBoite(BOITES.find((b) => b.id === 'salt')!));
  assert.deepEqual([u.hostname, u.searchParams.get('box')], ['github.com', 'Fiber Box (Salt, Suisse)']);
});

test('le mot de passe du serveur passe devant, et ne se change pas dans l’app', async () => {
  process.env.VIGIE_PASSWORD = 'donné par le serveur';
  assert.equal(s.origine(), 'serveur');
  assert.equal(await s.essayer('donné par le serveur'), true);
  assert.equal(await s.essayer('le nouveau, assez long'), false);
  await assert.rejects(s.choisirMotDePasse(BON, 'donné par le serveur'), /serveur/);
  delete process.env.VIGIE_PASSWORD;
});
