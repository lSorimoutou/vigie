// Les explications : chaque constat de l'audit a la sienne, et chaque lien mène à une page chiffrée, en français.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { FAITS, type Fait } from '../lib/alertes.ts';
import { notionsDesPorts, notionsDuConstat, notionsDuFait, regleConnue } from '../lib/notions.ts';

test('chaque constat de l’audit explique ses mots', () => {
  const code = readFileSync(new URL('../lib/audit.ts', import.meta.url), 'utf8'),
    ids = [...code.matchAll(/^ {2,4}id: '([\w-]+)',$/gm)].map((m) => m[1]);
  assert.ok(ids.length >= 20, `${ids.length} constats trouvés`);
  assert.deepEqual(
    ids.filter((id) => !notionsDuConstat(id).length),
    [],
  );
  assert.deepEqual(notionsDuConstat('constructor'), []);
});
test('chaque lien est en https, sur un site en français connu', () => {
  const SITES = [
    'fr.wikipedia.org',
    'www.cybermalveillance.gouv.fr',
    'www.cnil.fr',
    'assistance.orange.fr',
    'www.it-connect.fr',
  ];
  const toutes = [...(Object.keys(FAITS) as Fait[]).flatMap(notionsDuFait), ...notionsDesPorts()];
  assert.ok(toutes.length > 10);
  for (const n of toutes)
    for (const l of n.liens) {
      const u = new URL(l.url);
      assert.ok(u.protocol === 'https:' && SITES.includes(u.hostname), l.url);
    }
});
test('une règle connue est expliquée, sans rien affirmer', () => {
  assert.match(regleConnue('STB Remote PVR rule'), /d’habitude.*décodeur TV d’Orange/);
  assert.match(regleConnue('libtorrent 2.0'), /BitTorrent/);
  for (const nom of ['', 'Caméra', 'STB', 'pvr']) assert.equal(regleConnue(nom), '');
});
