// Le collecteur : aucune interface. Un tour par minute, une recherche de nouveaux toutes les 10 minutes. Aucun port ouvert, sauf la porte des agents si on la demande (reception.ts).
import type { DatabaseSync } from 'node:sqlite';
import { agentPresent, aUnAgent } from '../lib/agents.ts';
import {
  appareils,
  base,
  ecrireReglage,
  inserer,
  type LieuBase,
  latenceHabituelle,
  lieux,
  lireReglage,
  noter,
  noterLatence,
  transaction,
} from '../lib/base.ts';
import { envoyerAlertes } from '../lib/courriel.ts';
import { envoyerRapports } from '../lib/envois.ts';
import { aVerifier } from '../lib/majs.ts';
import {
  deviner,
  duree,
  estMuet,
  estPersonnel,
  lirePlage,
  mesurable,
  nomLisible,
  SILENCE,
  versIp,
} from '../lib/regles.ts';
import { scansDuJour } from '../lib/scan.ts';
import { purgerTrames } from '../lib/trames.ts';
import { boxSuit, purgerVolumes } from '../lib/volume.ts';
import { tourVolumes } from './box.ts';
import { type Mesure, type Qualite, qualiteSuivante, tourSuivant } from './etat.ts';
import { ouvrirPorte, surveillerAgents, tourSansReleve } from './reception.ts';
import * as reseau from './sonde.ts';
import { abandonner, tourTaches } from './taches.ts';

export type Sonde = reseau.Sonde;
const TOUR = 60_000,
  AN = 365 * 864e5;

export async function mesurer(db: DatabaseSync, lieu: LieuBase, sonde: Sonde = reseau.pourLieu(lieu)) {
  const liste = appareils(db, lieu.id).filter((a) => a.ip);
  const m = new Map<string, Mesure>();
  const box = liste.find((a) => a.type === 'box');
  const [q] = await Promise.all([
    box ? sonde.qualite(box.ip) : null,
    reseau.parPetitsGroupes(liste, 8, async (a) => {
      m.set(a.id, await sonde.joindre(a.ip, a.ports));
    }),
  ]);
  transaction(db, () => {
    if (agentPresent(db, lieu.id)) return; // un agent est arrivé pendant les mesures : lui seul compte
    ecarterMuets(db, lieu.id, m);
    // L'agent de ce lieu se tait : l'état se juge d'ici, mais ces latences-là ne se comparent pas aux siennes.
    appliquer(db, lieu.id, m, aUnAgent(db, lieu.id) ? undefined : q);
  });
}
/** Un appareil muet qui répond enfin devient un appareil ordinaire. Sinon ce silence ne compte pas : la box dit s'il est là, ou bien on ne sait pas. */
function ecarterMuets(db: DatabaseSync, lieu: string, m: Map<string, Mesure>) {
  const suivi = boxSuit(db, lieu);
  for (const a of appareils(db, lieu).filter((x) => x.muet && m.has(x.id))) {
    if (m.get(a.id)!.repond) db.prepare('UPDATE appareil SET muet = 0 WHERE id = ?').run(a.id);
    else if (estMuet(a)) {
      m.delete(a.id);
      if (!suivi) db.prepare("UPDATE appareil SET etat = 'silencieux', echecs = 0 WHERE id = ?").run(a.id);
    }
  }
}
/** Le second temps d'un tour, avec les mesures du serveur ou celles d'un agent. À appeler dans une transaction. `q` absent : les latences ne sont pas gardées. */
export function appliquer(
  db: DatabaseSync,
  lieu: string,
  m: Map<string, Mesure>,
  q: { ms: number; pertes: number } | null | undefined,
  maintenant = Date.now(),
  parBox = false,
) {
  const ici = lieux(db).find((l) => l.id === lieu);
  if (!ici) return; // retiré pendant le tour
  // Relire après les mesures : la fiche a pu changer entre-temps. Un appareil sans adresse n'est pas surveillé.
  const apps = appareils(db, lieu).filter((a) => a.type === 'internet' || a.ip),
    box = apps.find((a) => a.type === 'box');
  const t = tourSuivant(ici, apps, m, parBox);
  for (const a of t.appareils)
    db.prepare('UPDATE appareil SET etat = ?, echecs = ?, latence = ? WHERE id = ?').run(
      a.etat,
      a.echecs,
      a.latence,
      a.id,
    );
  db.prepare('UPDATE lieu SET joignable = ?, echecs = ?, vu_a = CASE WHEN ? THEN ? ELSE vu_a END WHERE id = ?').run(
    Number(t.lieu.joignable),
    t.lieu.echecs,
    Number(t.lieu.echecs === 0),
    maintenant,
    lieu,
  );
  for (const e of t.evenements)
    noter(db, { lieu, ...e, brut: ici.acces === 'agent' ? e.brut.replace('relais', 'agent') : e.brut, t: maintenant });
  if (q !== undefined)
    for (const a of apps) {
      const ms = m.get(a.id)?.latence;
      if (typeof ms === 'number' && mesurable(a)) noterLatence(db, a.id, ms, maintenant);
    }
  const avant = JSON.parse(
    (db.prepare('SELECT qualite FROM lieu WHERE id = ?').get(lieu) as { qualite: string }).qualite,
  ) as Qualite;
  const s = qualiteSuivante(
    avant,
    t.lieu.echecs ? null : (q ?? null),
    box ? latenceHabituelle(db, box.id, maintenant) : null,
    maintenant,
  );
  db.prepare('UPDATE lieu SET qualite = ? WHERE id = ?').run(JSON.stringify(s.qualite), lieu);
  for (const e of s.evenements) noter(db, { lieu, ...e, t: maintenant });
}

/** Cherche des adresses inconnues. Un nouvel appareil doit être vu deux fois de suite avant d'apparaître. */
export async function chercher(db: DatabaseSync, lieu: LieuBase, tcp: boolean, sonde: Sonde = reseau.pourLieu(lieu)) {
  const connus = appareils(db, lieu.id),
    box = connus.find((a) => a.type === 'box')?.ip;
  const { debut, fin } = lirePlage(lieu.plage)!,
    connues = new Set(connus.map((a) => a.ip));
  const libres = Array.from({ length: fin - debut - 1 }, (_, i) => versIp(debut + 1 + i)).filter(
    (ip) => !connues.has(ip),
  );
  const vus = (
    await reseau.parPetitsGroupes(libres, 12, async (ip) => {
      if ((await sonde.ping(ip)).repond) return ip;
      // Une enceinte, par exemple, peut ignorer le ping : quelques ports, une fois par heure seulement.
      return tcp && (await Promise.all([80, 62078, 55443].map((p) => sonde.port(ip, p)))).some((m) => m.repond)
        ? ip
        : '';
    })
  ).filter(Boolean);
  // Un iPhone en veille ou une caméra bien fermée ne répond à rien, mais la box connaît son nom. Ce nom ne prouve pas une présence : il arrive « Silencieux ».
  if (tcp && box)
    await reseau.parPetitsGroupes(
      libres.filter((ip) => !vus.includes(ip)),
      12,
      async (ip) => {
        const nom = await sonde.nomDonneParLaBox(box, ip);
        if (nom) await accueillir(db, lieu, ip, sonde, nom);
      },
    );
  if (lieu.inventorie)
    for (const ip of vus) db.prepare('INSERT OR IGNORE INTO candidat VALUES (?, ?)').run(lieu.id, ip);
  else {
    for (const ip of vus) await accueillir(db, lieu, ip, sonde);
    if (!vus.length) return; // lieu pas encore joignable : le premier inventaire reste à faire
    db.prepare('UPDATE lieu SET inventorie = 1 WHERE id = ?').run(lieu.id);
    noter(db, {
      lieu: lieu.id,
      appareil: null,
      type: 'Action',
      vif: false,
      titre: 'Premier inventaire terminé',
      brut: `${appareils(db, lieu.id).length - connus.length} appareils trouvés`,
    });
  }
}
export async function confirmer(db: DatabaseSync, lieu: LieuBase, sonde: Sonde = reseau.pourLieu(lieu)) {
  const ips = (db.prepare('SELECT ip FROM candidat WHERE lieu = ?').all(lieu.id) as { ip: string }[]).map((c) => c.ip);
  await reseau.parPetitsGroupes(ips, 4, async (ip) => {
    if ((await sonde.joindre(ip, [80, 62078, 55443])).repond) await accueillir(db, lieu, ip, sonde);
    db.prepare('DELETE FROM candidat WHERE lieu = ? AND ip = ?').run(lieu.id, ip);
  });
}
async function accueillir(db: DatabaseSync, lieu: LieuBase, ip: string, sonde: Sonde, endormi = '') {
  const box = appareils(db, lieu.id).find((a) => a.type === 'box');
  const [ports, nom] = endormi
    ? [[], endormi]
    : await Promise.all([sonde.portsOuverts(ip), box?.ip ? sonde.nomDonneParLaBox(box.ip, ip) : '']);
  transaction(db, () => inscrire(db, lieu, { ip, ports, nom, endormi: !!endormi }));
}
/** Une adresse inconnue devient une fiche, ou la nouvelle adresse d'un appareil connu. À appeler dans une transaction.
 * `meme` : l'appareil reconnu par sa MAC, ou par son seul nom si `parNom`. `autres` : ceux dont la MAC est différente, un nom identique ne suffit alors plus. */
export function inscrire(
  db: DatabaseSync,
  lieu: LieuBase,
  {
    ip,
    ports,
    nom,
    endormi = false,
    meme: parMac,
    parNom = false,
    autres = [],
  }: {
    ip: string;
    ports: number[];
    nom: string;
    endormi?: boolean;
    meme?: string;
    parNom?: boolean;
    autres?: string[];
  },
): string | null {
  if (!lieux(db).some((l) => l.id === lieu.id)) return null;
  const apps = appareils(db, lieu.id),
    box = apps.find((a) => a.type === 'box'),
    occupant = apps.find((a) => a.ip === ip),
    sur = apps.find((a) => a.id === parMac);
  if (occupant && !sur) return null;
  if (endormi && !sur && nom && (nom.includes(ip.replaceAll('.', '-')) || apps.some((a) => a.nomReseau === nom)))
    return null; // un nom fabriqué avec l'adresse, ou celui d'une ancienne adresse
  // Même nom sur la box et silencieux à son ancienne adresse : c'est lui, il a juste changé d'adresse.
  const meme =
    sur ??
    (nom ? apps.find((a) => a.nomReseau === nom && (a.echecs > 0 || estMuet(a)) && !autres.includes(a.id)) : undefined);
  if (meme) {
    // La box a redonné l'adresse d'un autre. Il prend l'ancienne : s'il n'y est pas, son silence se verra.
    if (occupant) {
      db.prepare("UPDATE appareil SET ip = '' WHERE id = ?").run(meme.id);
      db.prepare('UPDATE appareil SET ip = ? WHERE id = ?').run(meme.ip, occupant.id);
    }
    db.prepare(
      "UPDATE appareil SET ip = ?, ports = ?, echecs = 0, mac = CASE WHEN ? THEN mac ELSE '' END WHERE id = ?",
    ).run(ip, JSON.stringify(sur && !ports.length ? meme.ports : ports), Number(!!sur), meme.id);
    // Sa date dirait quand un appareil personnel est revenu : on ne la garde pas.
    if (!estPersonnel(meme))
      noter(db, {
        lieu: lieu.id,
        appareil: meme.id,
        type: 'Changement',
        vif: false,
        titre: `{${meme.id}} : nouvelle adresse IP`,
        brut: `${meme.ip} devient ${ip}\n${sur && !parNom ? 'même adresse MAC' : 'même nom sur la box'}, donc même appareil`,
      });
    return meme.id;
  }
  const { type, personnel } = deviner(nom, ports),
    nouveau = lieu.inventorie || type === 'inconnu';
  const id = inserer(db, {
    lieu: lieu.id,
    nom: nomLisible(
      nom,
      type,
      ip,
      apps.map((a) => a.nom),
    ),
    type,
    parent: box?.id,
    ip,
    nomReseau: nom,
    ports,
    personnel,
    nouveau,
    muet: endormi,
    etat: endormi ? 'silencieux' : 'ligne',
    dort: ['imprimante', 'tele'].includes(type),
  });
  if (lieu.inventorie) {
    const vu = appareils(db, lieu.id).find((a) => a.id === id)!.vu;
    noter(db, {
      lieu: lieu.id,
      appareil: id,
      type: 'Nouvel appareil',
      vif: true,
      titre: `Nouvel appareil : {${id}}`,
      brut: `${endormi ? 'ne répond pas à Vigie, connu de la box' : 'vu 2 fois de suite'}\nadresse ${ip}\nnom donné par la box : ${nom || 'aucun'}`,
      t: vu,
    });
  }
  return id;
}

const recherches = new Set<string>();
/** À côté des tours : balayer toute la plage prend quelques minutes et ne doit pas retarder la détection d'une panne. */
function lancerRecherche(db: DatabaseSync, lieu: LieuBase, tcp: boolean) {
  if (recherches.has(lieu.id)) return;
  recherches.add(lieu.id);
  chercher(db, lieu, tcp)
    .catch((e) => console.error(`[${lieu.id}]`, e))
    .finally(() => recherches.delete(lieu.id));
}

/** Un rappel par trimestre et par lieu, tant qu'il reste des objets à vérifier. Rien la première semaine : il y a déjà assez à faire. */
export function rappelerMajs(db: DatabaseSync, t = Date.now()) {
  for (const l of lieux(db)) {
    const apps = appareils(db, l.id),
      n = apps.filter((a) => aVerifier(a, t)).length,
      debut = apps.find((a) => a.type === 'internet')?.vu ?? t;
    if (
      !n ||
      !l.vuA ||
      t - debut < 7 * 864e5 ||
      db
        .prepare(
          "SELECT 1 FROM evenement WHERE lieu = ? AND type = 'Mise à jour' AND titre LIKE 'Mises à jour à vérifier%' AND t > ?",
        )
        .get(l.id, t - 90 * 864e5)
    )
      continue;
    noter(db, {
      lieu: l.id,
      appareil: null,
      type: 'Mise à jour',
      vif: true,
      titre: `Mises à jour à vérifier : ${n} objet${n > 1 ? 's' : ''}`,
      brut: 'le message à envoyer à la famille est prêt dans Réglages, Mises à jour\nprochain rappel dans trois mois',
      t,
    });
  }
}

/** Au démarrage : un trou dans la surveillance doit se voir dans le journal, sinon il ressemble à une période calme. */
export function noterReprise(db: DatabaseSync, t = Date.now()) {
  const vu = Number(lireReglage(db, 'collecteur_vu') ?? t);
  if (t - vu > SILENCE)
    for (const l of lieux(db))
      noter(db, {
        lieu: l.id,
        appareil: null,
        type: 'Surveillance',
        vif: false,
        titre: 'Surveillance de nouveau en marche',
        brut: `arrêtée pendant environ ${duree(t - vu)}\nrien n’a été vérifié pendant ce temps`,
      });
}

export async function boucle(db = base()) {
  noterReprise(db);
  abandonner(db);
  ouvrirPorte(db);
  setInterval(() => {
    tourTaches(db).catch((e) => console.error('[tache]', e));
  }, 2000);
  setInterval(() => {
    tourVolumes(db).catch((e) => console.error('[box]', e));
  }, 2000); // à part des tours : la box peut être lente
  const depuis = Date.now();
  for (let n = 0; ; n++) {
    const debut = Date.now(),
      liste = lieux(db);
    ecrireReglage(db, 'collecteur_vu', String(debut));
    await Promise.all(
      liste.map(async (l) => {
        try {
          // Un agent sur place voit mieux que nous, et une maison sans relais ne se sonde pas d'ici.
          if (l.acces === 'agent' || agentPresent(db, l.id)) {
            tourSansReleve(db, l);
            return;
          }
          await mesurer(db, l);
          if (!lieux(db).find((x) => x.id === l.id)?.joignable) return;
          await confirmer(db, l);
          if (!l.inventorie || n % 10 === 0) lancerRecherche(db, l, !l.inventorie || n % 60 === 0);
        } catch (e) {
          console.error(`[${l.id}]`, e);
        } // un lieu en erreur n'arrête pas les autres
      }),
    );
    try {
      scansDuJour(db);
    } catch (e) {
      console.error('[scan]', e);
    }
    try {
      surveillerAgents(db, depuis);
    } catch (e) {
      console.error('[agents]', e);
    }
    await envoyerAlertes(db).catch((e) => console.error('[courriel]', e)); // la surveillance continue quoi qu'il arrive
    await envoyerRapports(db).catch((e) => console.error('[rapport]', e));
    if (n % 1440 === 0) {
      rappelerMajs(db);
      db.prepare('DELETE FROM evenement WHERE t < ?').run(debut - AN);
      db.prepare('DELETE FROM latence WHERE h < ?').run((debut - AN) / 36e5);
      purgerVolumes(db, debut - AN);
      purgerTrames(db, debut);
      db.prepare('DELETE FROM tache WHERE t < ?').run(debut - AN);
    }
    // Un lieu tout juste ajouté n'attend pas la fin de la minute.
    do await new Promise((r) => setTimeout(r, 2000));
    while (Date.now() < debut + TOUR && lieux(db).length <= liste.length);
  }
}
if (import.meta.main) await boucle();
