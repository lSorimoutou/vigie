// La lecture de la box, quelle qu'elle soit : le volume et les protections une fois par heure, et qui est connecté, pour les appareils qui ignorent les tests de Vigie.
// Ce qui est propre à chaque box est dans boites/.
import type { DatabaseSync } from 'node:sqlite';
import { agentPresent, propre } from '../lib/agents.ts';
import { type AppareilBase, appareils, noter as consigner, type LieuBase, lieux, transaction } from '../lib/base.ts';
import { type Branche, noterBranche, noterSecu } from '../lib/box.ts';
import { sortir } from '../lib/coffre.ts';
import { adresseDe, comptable, dansPlage, dansUneUrl, deviner, estMuet } from '../lib/regles.ts';
import {
  boxDe,
  dernierReleve,
  type Livebox,
  lireLivebox,
  modifierLivebox,
  noterDemarrage,
  noterVolume,
} from '../lib/volume.ts';
import { livebox } from './boites/livebox.ts';
import {
  CERTIFICAT,
  ErreurBox,
  type Hote,
  MUETTE,
  type Pilote,
  SANS_VOLUME,
  type SessionBox,
} from './boites/pilote.ts';
import { type Mesure, MINUTES_BOX } from './etat.ts';
import { appliquer, inscrire } from './index.ts'; // boucle d'import sans danger, comme dans reception.ts
import { parPetitsGroupes, pourLieu, type Sonde } from './sonde.ts';

/** Une box par ligne. Son nom et sa notice sont dans src/lib/boites.ts. */
const PILOTES: Record<string, Pilote> = { livebox };
const HEURE = 36e5;
const RATTRAPAGE = 7 * 86_400; // après un long arrêt, on ne redemande pas plus d'une semaine de relevés

const DEPLACEE = 'L’adresse de la box a changé dans Vigie. Redonne le mot de passe pour reprendre.';
const ILLISIBLE = 'Vigie ne peut plus lire le mot de passe : la clé du serveur a changé. Redonne-le pour reprendre.';
const estMobile = (nom: string) => deviner(nom.replace(/[^\w-]+/g, '-'), []).personnel;
/** L'adresse matérielle de l'objet, retenue une fois trouvée : si son adresse IP passe à un téléphone, on ne lit pas le téléphone. */
function trouverMac(a: AppareilBase, retenue: string, hotes: Hote[]): string {
  if (retenue) return retenue;
  const h = hotes.find((x) => x.actif && x.ips.includes(a.ip)); // un ancien appareil éteint peut porter la même adresse
  return h && !(estMobile(h.nom) && !estMobile(a.nomReseau)) ? h.mac : '';
}
const macRetenue = (db: DatabaseSync, id: string) =>
  (db.prepare('SELECT mac FROM appareil WHERE id = ?').get(id) as { mac: string } | undefined)?.mac ?? '';

/** Qui est branché où. Un appareil éteint garde son dernier branchement connu. */
async function lireBranche(
  db: DatabaseSync,
  lieu: string,
  box: SessionBox,
  hotes: Hote[],
  avant: Branche['de'],
  t: number,
): Promise<Branche> {
  const actifs = hotes.filter((h) => h.actif),
    de: Branche['de'] = {},
    pris = new Set<Hote>();
  for (const a of appareils(db, lieu)) {
    const mac = macRetenue(db, a.id).toLowerCase(),
      h = mac
        ? hotes.find((x) => x.mac.toLowerCase() === mac)
        : actifs.find((x) => a.ip && x.prise?.ou !== 'invite' && x.ips.includes(a.ip));
    if (h) pris.add(h);
    const p = h?.prise ?? avant[a.id];
    if (p) de[a.id] = p;
  }
  const invites = actifs
    .filter((h) => h.prise?.ou === 'invite' && !pris.has(h))
    .slice(0, 50)
    .map((h) => ({ nom: propre(h.nom, 40) || 'Invité sans nom', detail: 'Connecté' }));
  return { t, de, invites, ...(await box.branche()) };
}

const muets = (db: DatabaseSync, lieu: string) => appareils(db, lieu).filter((a) => a.ip && estMuet(a));
const adressesDe = (h: Hote, plage: string) =>
  h.ips.filter(
    (x): x is string => typeof x === 'string' && dansPlage(x, plage) && x === x.split('.').map(Number).join('.'),
  );

/** Ce que la box voit et que Vigie ne voit pas : une adresse encore sans fiche, un appareil muet qui a changé d'adresse, et si les muets sont là. */
async function completer(db: DatabaseSync, lieu: LieuBase, boxIp: string, hotes: Hote[], sonde: Sonde, t: number) {
  const actifs = hotes.filter((h) => h.actif);
  if (!lieu.inventorie || !actifs.length) return; // une liste vide est une panne de la box, pas une maison vide
  await parPetitsGroupes(actifs, 4, async (h) => {
    const ip = adressesDe(h, lieu.plage)[0],
      apps = appareils(db, lieu.id),
      parMac = apps.find((a) => macRetenue(db, a.id).toLowerCase() === h.mac.toLowerCase());
    if (!ip || parMac?.ip === ip || (parMac ? !estMuet(parMac) : apps.some((a) => a.ip === ip))) return;
    // Il répond peut-être, on ne l'avait juste pas encore cherché. Et son nom se demande comme partout ailleurs : écrit autrement, il ferait un doublon.
    const [p, ports, dns] = await Promise.all([
      sonde.ping(ip),
      sonde.portsOuverts(ip),
      sonde.nomDonneParLaBox(boxIp, ip),
    ]);
    const nom =
      dns ||
      h.nom
        .toLowerCase()
        .replace(/[^\w-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 63);
    // Sans adresse matérielle retenue, le même nom suffit si plus rien n'est à son ancienne adresse.
    const lui =
      parMac ??
      apps.find(
        (a) =>
          nom &&
          a.nomReseau === nom &&
          estMuet(a) &&
          !macRetenue(db, a.id) &&
          !actifs.some((x) => x.ips.includes(a.ip)),
      );
    transaction(db, () =>
      inscrire(db, lieu, { ip, ports, nom, meme: lui?.id, parNom: !parMac, endormi: !p.repond && !ports.length }),
    );
  });
  transaction(db, () => {
    const l = lieux(db).find((x) => x.id === lieu.id);
    if (!l?.joignable || l.echecs || agentPresent(db, lieu.id)) return; // lien coupé : les états restent figés. Un agent voit mieux que la box.
    const m = new Map(
      muets(db, lieu.id).map((a): [string, Mesure] => {
        const mac = trouverMac(a, macRetenue(db, a.id), hotes).toLowerCase();
        return [a.id, { repond: !!mac && actifs.some((h) => h.mac.toLowerCase() === mac), latence: null }];
      }),
    );
    if (m.size) appliquer(db, lieu.id, m, undefined, t, true);
  });
}
/** Rend vrai si les lectures de l'heure ont été faites, et pas seulement la liste des appareils. */
async function lire(
  db: DatabaseSync,
  l: LieuBase,
  lb: Livebox,
  t: number,
  motDePasse: string,
  pilote: Pilote,
  adresses: string[],
  sonde: Sonde,
): Promise<boolean> {
  const lieu = l.id,
    noter = (plus: Partial<Livebox>) => modifierLivebox(db, lieu, lb.motDePasse, plus);
  const debutLecture = performance.now(),
    // L'empreinte est notée avant l'envoi du mot de passe : une fausse box qui coupe ensuite ne sera pas oubliée.
    box = await pilote.ouvrir(adresses, motDePasse, lb, (empreinte) => noter({ empreinte }));
  try {
    const hotes = await box.hotes(),
      fin = Math.floor(t / 1000);
    if (hotes.some((h) => h.actif)) {
      await completer(db, l, lb.ip, hotes, sonde, t);
      noter({ vuA: t });
    }
    if (t < (lb.volumesA ?? 0) + HEURE) return false;
    noter({ volumesA: t });
    if (!lb.sansBranche) noterBranche(db, lieu, lb, await lireBranche(db, lieu, box, hotes, lb.branche?.de ?? {}, t));
    if (!lb.sansSecu) noterSecu(db, lieu, lb, await box.secu(t));
    if (lb.sansVolume) return true;
    const compter = await box.volume(t);
    // La fiche ou le réglage peuvent changer pendant la lecture : on revérifie avant de demander, et avant d'écrire.
    const encoreBon = (id: string) => {
      const a = lireLivebox(db, lieu)?.motDePasse === lb.motDePasse && appareils(db, lieu).find((x) => x.id === id);
      // biome-ignore lint/complexity/useOptionalChain: a peut valoir false
      return a && a.ip && comptable(a) ? a : null;
    };
    let lus = 0,
      rates = 0;
    for (const { id } of appareils(db, lieu)) {
      const a = encoreBon(id),
        avant = macRetenue(db, id),
        mac = a && trouverMac(a, avant, hotes);
      if (!a || !mac) continue;
      const debut = Math.max(dernierReleve(db, id) ?? fin - 3600, fin - RATTRAPAGE);
      let releves: Awaited<ReturnType<typeof compter>>;
      try {
        releves = await compter(mac, debut, fin);
        lus++;
      } catch (e) {
        if (!(e instanceof ErreurBox)) throw e;
        rates++;
        continue;
      } // un objet que la box ne compte pas n'arrête pas les autres
      transaction(db, () => {
        if (encoreBon(id)?.ip !== a.ip || macRetenue(db, id) !== avant) return;
        db.prepare('UPDATE appareil SET mac = ? WHERE id = ?').run(mac, id);
        noterVolume(db, a, releves, lb.fuseau, t);
      });
    }
    if (rates && !lus) throw new ErreurBox(SANS_VOLUME);
    return true;
  } finally {
    // En dernier, et sans lever d'erreur : ce que la box répond ici ne change rien au volume.
    const s = await box.allumage();
    if (s !== null) noterDemarrage(db, lieu, lb, Math.round(t + performance.now() - debutLecture - s * 1000)); // lire beaucoup d'objets prend parfois des minutes
    await box.fermer();
  }
}

const enCours = new Set<string>();
/** Appelé toutes les 2 secondes : un nouveau réglage est essayé tout de suite, les autres sont lus une fois par heure, ou toutes les 10 minutes s'il y a un appareil muet à suivre. */
export async function tourVolumes(
  db: DatabaseSync,
  t = Date.now(),
  adresse?: (ip: string) => string | string[], // une fausse box, dans les tests
  sonde = (l: LieuBase): Sonde => pourLieu(l),
) {
  await Promise.all(
    lieux(db).map(async (l) => {
      const { id } = l;
      if (l.acces === 'agent') return; // sans relais, cette adresse mène peut-être à une autre maison
      const lb = lireLivebox(db, id);
      if (!lb?.motDePasse || enCours.has(id)) return;
      const noter = (plus: Partial<Livebox>) => modifierLivebox(db, id, lb.motDePasse, plus);
      if (boxDe(db, id)?.ip !== lb.ip) {
        noter({ motDePasse: '', erreur: DEPLACEE });
        return;
      } // le mot de passe ne part jamais vers une autre adresse
      if (t < lb.prochain) return;
      const motDePasse = sortir(lb.motDePasse);
      if (motDePasse === null) {
        noter({ motDePasse: '', erreur: ILLISIBLE });
        return;
      }
      const pilote = PILOTES[lb.boite ?? 'livebox'];
      if (!pilote) return; // une box retirée de la liste
      const ou = adresseDe(l, lb.ip);
      enCours.add(id);
      // Le prochain essai est noté avant celui-ci : un collecteur qui redémarre en boucle n'essaie pas le mot de passe en boucle.
      noter({ prochain: t + HEURE });
      try {
        if (
          await lire(
            db,
            l,
            lb,
            t,
            motDePasse,
            pilote,
            [adresse ? adresse(ou) : pilote.adresses(dansUneUrl(ou))].flat(),
            sonde(l),
          )
        )
          noter({ luA: t, erreur: '' });
      } catch (e) {
        if (!(e instanceof ErreurBox)) console.error('[box]', (e as Error)?.name, (e as { code?: string })?.code ?? ''); // jamais le contenu : il peut porter la session
        noter({
          erreur: e instanceof ErreurBox ? e.message : MUETTE,
          ...(e instanceof ErreurBox && e.definitive && { motDePasse: '' }),
        });
        const box = boxDe(db, id);
        if (e instanceof ErreurBox && e.message === CERTIFICAT && box)
          consigner(db, {
            lieu: id,
            appareil: box.id,
            type: 'Sécurité',
            vif: true,
            t,
            titre: `Le certificat de {${box.id}} a changé`,
            brut: 'Vigie n’a rien envoyé, et a effacé le mot de passe de la box\nune box remplacée ou réinitialisée suffit\nsinon, quelqu’un se fait peut-être passer pour elle',
          });
      } finally {
        enCours.delete(id);
      }
      if (lireLivebox(db, id)?.vuA === t && muets(db, id).length) noter({ prochain: t + MINUTES_BOX * 60_000 });
    }),
  );
}
