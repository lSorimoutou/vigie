// Une seule personne, un seul mot de passe : celui que le serveur donne (VIGIE_PASSWORD), sinon celui choisi à la première ouverture.
// Le jeton est signé avec le secret de la base ET ce mot de passe : changer l'un des deux déconnecte partout.
import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { setTimeout as dormir } from 'node:timers/promises';
import { base, ecrireReglage, lireReglage, Refus } from './base.ts';

export const COOKIE = 'vigie_session',
  COOKIE_APPAREIL = 'vigie_appareil',
  DUREE = 90 * 86400,
  MINIMUM = 12;
const impose = () => process.env.VIGIE_PASSWORD || '';
/** Le mot de passe du serveur, ou l'empreinte de celui qui a été choisi : « sel.empreinte ». */
const retenu = () => impose() || lireReglage(base(), 'mot_de_passe') || '';
const signer = (texte: string) =>
  createHmac('sha256', `${lireReglage(base(), 'secret')}|${retenu()}`)
    .update(texte)
    .digest('hex');
const egal = (a: string, b: string) =>
  timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
const empreinte = (v: string, sel: string) =>
  scryptSync(v.normalize('NFC'), sel, 32, { N: 2 ** 15, r: 8, p: 3, maxmem: 2 ** 26 }).toString('hex');

/** « serveur » : donné par VIGIE_PASSWORD. « choisi » : dans la base. « absent » : première ouverture. */
export const origine = () => (impose() ? 'serveur' : retenu() ? 'choisi' : 'absent');

function motDePasseJuste(v: unknown) {
  if (typeof v !== 'string' || !v || v.length > 200) return false;
  if (impose()) return egal(v, impose());
  const [sel, attendue] = retenu().split('.');
  return !!attendue && egal(empreinte(v, sel), attendue);
}

/** Il s'affiche dans les journaux du serveur. Sans lui, le premier venu du réseau choisirait le mot de passe à ta place. */
export const codeInstallation = () => signer('installation').slice(0, 8);

/** À la première ouverture seulement, avec le code. Ensuite, avec l'ancien mot de passe. */
export async function choisirMotDePasse(nouveau: unknown, preuve: unknown) {
  if (impose())
    throw new Refus('Le mot de passe est donné par le serveur. Change VIGIE_PASSWORD, puis redémarre Vigie.');
  if (typeof nouveau !== 'string' || nouveau.length < MINIMUM || nouveau.length > 200)
    throw new Refus(`Choisis un mot de passe de ${MINIMUM} signes au moins.`);
  const avant = retenu();
  if (avant) await redemander(preuve);
  else if (
    !(await chacunSonTour(() => typeof preuve === 'string' && egal(preuve.trim().toLowerCase(), codeInstallation())))
  )
    throw new Refus('Ce n’est pas le bon code. Il est dans les journaux de Vigie, sur le serveur.');
  // Deux demandes en même temps : la seconde ne remplace pas la première.
  if (retenu() !== avant) throw new Refus('Le mot de passe vient d’être choisi ailleurs.');
  const sel = randomBytes(16).toString('hex');
  ecrireReglage(base(), 'mot_de_passe', `${sel}.${empreinte(nouveau, sel)}`);
}

export function creerJeton() {
  const fin = String(Date.now() + DUREE * 1000);
  return `${fin}.${signer(fin)}`;
}
export function jetonValide(jeton: string | undefined) {
  const [fin, sig] = (jeton ?? '').split('.');
  return !!retenu() && !!sig && Number(fin) > Date.now() && egal(sig, signer(fin));
}
/** Un jeton copié ailleurs ne vaut plus rien non plus. */
export const deconnecterPartout = () => ecrireReglage(base(), 'secret', randomBytes(32).toString('hex'));

/** Posé après une connexion réussie, et gardé après une déconnexion. Il n'ouvre rien : il donne seulement une autre file d'attente. */
const signerAppareil = (id: string) =>
  createHmac('sha256', lireReglage(base(), 'secret_appareils')!).update(id).digest('hex');
export function creerJetonAppareil() {
  const id = randomBytes(16).toString('hex');
  return `${id}.${signerAppareil(id)}`;
}
export function appareilConnu(jeton: string | undefined) {
  const [id, sig] = (jeton ?? '').split('.');
  return !!sig && egal(sig, signerAppareil(id));
}

// Un essai à la fois, et une seconde d'attente après chaque erreur : trop lent pour deviner.
// Deux files : un inconnu qui insiste remplit la sienne, jamais celle des appareils qui se sont déjà connectés.
// ponytail: un nouvel appareil attend avec les inconnus. Une limite par adresse demanderait de faire confiance à un proxy.
type File = { suite: Promise<unknown>; attente: number };
const inconnus: File = { suite: Promise.resolve(), attente: 0 },
  connus: File = { suite: Promise.resolve(), attente: 0 };
function chacunSonTour(verifier: () => boolean, file = inconnus): Promise<boolean> {
  if (file.attente >= 10) throw new Refus('Trop d’essais en même temps. Réessaie dans quelques secondes.');
  file.attente++;
  const tour = file.suite.then(async () => {
    try {
      const juste = verifier();
      if (!juste) await dormir(1000);
      return juste;
    } finally {
      file.attente--;
    }
  });
  file.suite = tour.catch(() => {});
  return tour;
}
export const essayer = async (v: unknown, connu = false) =>
  chacunSonTour(() => motDePasseJuste(v), connu ? connus : inconnus);
/** Une action qui touche une machine de la maison redemande le mot de passe, même connecté. */
export async function redemander(v: unknown) {
  if (!(await essayer(v, true))) throw new Refus('Ce n’est pas le bon mot de passe.');
}
