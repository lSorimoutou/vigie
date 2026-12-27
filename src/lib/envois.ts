// Les rapports par e-mail : un résumé par jour, un rapport par semestre, ou tout de suite à la demande. C'est le rapport de l'écran, rien n'est gardé.
import type { DatabaseSync } from 'node:sqlite';
import { ecrireReglage, lieux, lireReglage, Refus, transaction } from './base.ts';
import {
  type Envoi,
  enPause,
  expliquer,
  lireCompte,
  lireRapports,
  oublier,
  poster,
  type Rapports,
  smtp,
  tenter,
} from './courriel.ts';
import { lettreRapport } from './lettre.ts';
import { compter, lireRapport, type Rapport } from './rapport.ts';
import { PERIODES, type Periode } from './regles.ts';

/** Le jour, le semestre et l'heure, là où vit la personne. */
function cles(t: number, timeZone: string) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
      timeZone,
    })
      .formatToParts(t)
      .map((x) => [x.type, x.value]),
  );
  return {
    jour: `${p.year}-${p.month}-${p.day}`,
    semestre: `${p.year}-${Number(p.month) <= 6 ? 1 : 2}`,
    heure: Number(p.hour),
  };
}

/** Ne change que ce qui est donné. Oublier le dernier envoi : le prochain se recalcule, et rien ne part au moment où on active. */
export function reglerRapports(db: DatabaseSync, d: Record<string, unknown>) {
  const c = Object.entries(d.choix && typeof d.choix === 'object' ? d.choix : {}) as [keyof Rapports, unknown][];
  if (
    !c.length ||
    c.some(([k, v]) =>
      k === 'heure'
        ? !Number.isInteger(v) || (v as number) < 0 || (v as number) > 23
        : (k !== 'jour' && k !== 'semestre') || typeof v !== 'boolean',
    )
  )
    throw new Refus('Demande incomplète.');
  transaction(db, () => {
    ecrireReglage(db, 'rapports', JSON.stringify({ ...lireRapports(db), ...Object.fromEntries(c) }));
    for (const [k] of c) oublier(db, k === 'semestre' ? 'rapport_semestre' : 'rapport_jour');
  });
}

/** Un e-mail ne porte jamais un résultat d'analyse : ces points deviennent une seule ligne, sans le détail. */
function pourMail(r: Rapport): Rapport {
  const n = r.aFaire.filter((x) => x.page === 'analyse').length,
    i = r.aFaire.findIndex((x) => x.page === 'analyse');
  const aFaire = r.aFaire.flatMap((x, j) =>
    x.page !== 'analyse'
      ? [x]
      : j === i
        ? [
            {
              titre: `Regarder ${n > 1 ? `${n} points relevés` : 'un point relevé'} par les analyses`,
              detail: 'Ouvre Vigie pour lire lesquels : le détail ne part jamais par e-mail.',
              page: 'analyse' as const,
            },
          ]
        : [],
  );
  return { ...r, aFaire, resume: `${r.etat} ${compter(aFaire.length)}` };
}
/** null : Vigie n'a encore rien vu, il n'y a rien à raconter. */
function composer(db: DatabaseSync, periode: Periode, t: number, lieu?: string) {
  const l = lieux(db)
    .filter((x) => !lieu || x.id === lieu)
    .flatMap((x) => {
      const r = lireRapport(db, x.id, t, periode)?.rapport;
      return r && !r.vide ? [pourMail(r)] : [];
    });
  if (!l.length) return null;
  const n = l.filter((r) => !r.calme).length,
    titre =
      l.length === 1
        ? l[0].resume
        : `${!n ? 'Tes maisons vont bien.' : n === 1 ? 'Une maison demande ton attention.' : `${n} maisons demandent ton attention.`} ${compter(l.reduce((s, r) => s + r.aFaire.length, 0))}`;
  return lettreRapport(l, periode, titre);
}

/** Chaque minute. Le rapport du semestre contient tout : ce jour-là, il remplace le résumé. En cas d'échec, nouvel essai après la pause. */
export async function envoyerRapports(db: DatabaseSync, envoi: Envoi = smtp, t = Date.now()) {
  const c = lireCompte(db),
    r = lireRapports(db);
  if (!c || !(r.jour || r.semestre) || enPause(db, t)) return;
  const k = cles(t, c.fuseau),
    noter = (g: 'jour' | 'semestre', v: string) => ecrireReglage(db, `rapport_${g}`, v);
  const dus = (['semestre', 'jour'] as const).filter((g) => {
    if (!r[g]) return false;
    const dernier = lireReglage(db, `rapport_${g}`);
    if (dernier === undefined) {
      noter(g, g === 'semestre' || k.heure >= r.heure ? k[g] : 'à venir');
      return false;
    } // tout juste activé
    return dernier !== k[g] && k.heure >= r.heure;
  });
  if (!dus.length) return;
  await tenter(db, t, async () => {
    const m = composer(db, dus[0], t);
    if (m) await poster(c, m, envoi);
    transaction(db, () => {
      for (const g of dus) noter(g, k[g]);
    });
  });
}
/** Le bouton. Sans lieu, toutes les maisons. */
export async function envoyerRapport(
  db: DatabaseSync,
  d: Record<string, unknown>,
  envoi: Envoi = smtp,
  t = Date.now(),
) {
  const c = lireCompte(db);
  if (typeof d.periode !== 'string' || !Object.hasOwn(PERIODES, d.periode)) throw new Refus('Demande incomplète.');
  if (!c) throw new Refus('Donne d’abord un compte d’envoi, dans Réglages, « Alertes ».');
  const m = composer(db, d.periode as Periode, t, typeof d.lieu === 'string' ? d.lieu : undefined);
  if (!m) throw new Refus('Vigie n’a encore rien vu de cette maison. Il n’y a rien à envoyer.');
  try {
    await poster(c, m, envoi);
  } catch (e) {
    throw new Refus(expliquer(e));
  }
  oublier(db, 'mail_erreur', 'mail_pause'); // l'envoi marche : ce qui attendait repart
}
