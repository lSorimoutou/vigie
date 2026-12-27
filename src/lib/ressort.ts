// Le mouvement de la feuille, sans navigateur : un ressort réglé comme sur iOS (réponse 0,35 s), l'élan, et la résistance au bord.
const W = (2 * Math.PI) / 0.35;
export type Elan = { y: number; v: number }; // px, px/s
/** `amorti` 1 : sans dépassement. 0,85 : à peine, seulement après un lancer. */
export const pasRessort = ({ y, v }: Elan, cible: number, amorti: number, dt: number): Elan => {
  const n = v + (-W * W * (y - cible) - 2 * amorti * W * v) * dt;
  return { y: y + n * dt, v: n };
};
/** Tout en haut, à mi-hauteur, fermée. */
export const crans = (h: number) => [0, Math.round(h * 0.36), h];
/** Le cran le plus proche de l'endroit où le geste emmène la feuille, pas de l'endroit où on la lâche. */
export const visee = (y: number, v: number, c: number[]) => {
  const p = y + ((v / 1000) * 0.998) / 0.002;
  return c.reduce((m, x) => (Math.abs(x - p) < Math.abs(m - p) ? x : m));
};
export const elastique = (trop: number, taille: number) => (trop * taille * 0.55) / (taille + 0.55 * trop);
