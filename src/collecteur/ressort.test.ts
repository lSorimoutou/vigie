import assert from 'node:assert/strict';
import test from 'node:test';
import { crans, elastique, pasRessort, visee } from '../lib/ressort.ts';

test('feuille : le ressort arrive sans dépasser, un lancer choisit le cran, le bord résiste', () => {
  const [haut, mi, bas] = crans(700);
  let e = { y: bas, v: 0 },
    min = bas;
  for (let i = 0; i < 200; i++) {
    e = pasRessort(e, mi, 1, 0.004);
    min = Math.min(min, e.y);
  }
  assert.ok(Math.abs(e.y - mi) < 0.5 && min > mi - 0.5, `${e.y} ${min}`);
  assert.equal(visee(mi + 20, 0, [haut, mi, bas]), mi);
  assert.equal(visee(mi + 20, 900, [haut, mi, bas]), bas);
  assert.equal(visee(mi - 20, -900, [haut, mi, bas]), haut);
  assert.ok(elastique(50, 700) < 28 && elastique(400, 700) < 400 * 0.45);
});
