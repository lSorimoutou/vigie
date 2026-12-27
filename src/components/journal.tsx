'use client';
import {
  Activity,
  ArrowRightLeft,
  ArrowUpFromLine,
  ChevronRight,
  CircleCheck,
  CircleQuestionMark,
  CircleX,
  Clock,
  Download,
  Gauge,
  type LucideIcon,
  Radar,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
// Les journaux de tous les lieux : #/journaux, ou #/journaux/<id d'un appareil> pour arriver filtré.
import { useEffect, useRef, useState } from 'react';
import { estAlerte } from '@/lib/alertes';
import type { PageJournal } from '@/lib/journal';
import { type Evenement, estPersonnel, nommer, TYPES_EVENEMENT, type TypeEvenement } from '@/lib/regles';
import type { PageProps, Toast } from './pages';
import { ChoixNiveau, Niveau, nomFiltre } from './regles';
import { VueJournal } from './reseau';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from './ui/native-select';

export const ICONES: Record<TypeEvenement, LucideIcon> = {
  Panne: CircleX,
  Retour: CircleCheck,
  'Nouvel appareil': CircleQuestionMark,
  'Lieu injoignable': Clock,
  Connexion: Activity,
  Volume: ArrowUpFromLine,
  Sécurité: ShieldAlert,
  Honeypot: ShieldAlert,
  Surveillance: Radar,
  'Mise à jour': Download,
  Changement: ArrowRightLeft,
  Action: Gauge,
};
export const heure = new Intl.DateTimeFormat('fr', { hour: '2-digit', minute: '2-digit' }),
  jour = new Intl.DateTimeFormat('fr', { weekday: 'long', day: 'numeric', month: 'long' }),
  jourAn = new Intl.DateTimeFormat('fr', { day: 'numeric', month: 'long', year: 'numeric' });
export function nomJour(t: number) {
  const d = new Date(t),
    hier = new Date();
  if (d.toDateString() === hier.toDateString()) return 'Aujourd’hui';
  hier.setDate(hier.getDate() - 1);
  return d.toDateString() === hier.toDateString()
    ? 'Hier'
    : (d.getFullYear() === new Date().getFullYear() ? jour : jourAn).format(t);
}
async function demander<T>(params: Record<string, string>): Promise<T | null> {
  const r = await fetch(`/api/lire?${new URLSearchParams({ quoi: 'journal', ...params })}`).catch(() => null);
  if (r?.status === 401) location.replace('/connexion');
  return r?.ok ? ((await r.json().catch(() => null)) as T | null) : null;
}

export type Filtres = { lieu: string; appareil: string; type: string; grav: string; q: string; suivi: string };
export const AUCUN: Filtres = { lieu: '', appareil: '', type: '', grav: '', q: '', suivi: '' };
type Lu = PageJournal & { cle: string };

/** Lit la première page, puis relit toutes les 10 secondes ce qui est affiché. Le résultat d'un ancien filtre ne remplace jamais le nouveau. */
export function useJournal(f: Filtres) {
  const [lu, setLu] = useState<Lu | null>(null),
    [erreur, setErreur] = useState(false),
    [suite, setSuite] = useState(false),
    cle = JSON.stringify(f),
    actuel = useRef<Lu | null>(null),
    relire = useRef(() => {});
  const poser = (l: Lu) => {
    actuel.current = l;
    setLu(l);
  };
  useEffect(() => {
    let vivant = true;
    const lire = async () => {
      const avant = actuel.current?.cle === cle ? actuel.current : null;
      const p = await demander<PageJournal>({
        ...(JSON.parse(cle) as Filtres),
        ...(avant?.fin && { jusqua: avant.fin }),
      });
      if (!vivant) return;
      setErreur(!p);
      if (p && (!avant || actuel.current === avant)) poser({ ...p, cle }); // sinon « Voir plus » est passé entre-temps
    };
    lire();
    relire.current = lire;
    const i = setInterval(() => {
      if (!document.hidden) lire();
    }, 10_000);
    return () => {
      vivant = false;
      clearInterval(i);
    };
  }, [cle]);
  const voirPlus = async () => {
    const avant = actuel.current;
    if (!avant?.fin || avant.cle !== cle) return;
    setSuite(true);
    const p = await demander<PageJournal>({ ...f, apres: avant.fin }),
      l = actuel.current;
    setSuite(false);
    setErreur(!p);
    // Une relecture a pu passer entre-temps : elle s'arrête au même endroit, la suite se pose donc après elle.
    if (p && l?.cle === cle && l.fin === avant.fin)
      poser({ cle, evts: [...l.evts, ...p.evts], fin: p.fin ?? avant.fin, encore: p.encore });
  };
  return { lu, erreur, suite, voirPlus, enCours: lu?.cle !== cle, relire: () => relire.current() };
}

/** Tout le résultat des filtres, dans un fichier. Rend faux si la lecture échoue. */
export async function exporterCsv(f: Filtres, nom: string): Promise<boolean> {
  const r = await demander<{ csv: string }>({
    ...f,
    format: 'csv',
    fuseau: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  if (!r) return false;
  const url = URL.createObjectURL(new Blob([r.csv], { type: 'text/csv;charset=utf-8' })),
    a = document.createElement('a');
  a.href = url;
  a.download = `vigie-${nom}-${new Intl.DateTimeFormat('sv', { dateStyle: 'short' }).format(Date.now())}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return true;
}
export const Pastille = ({ texte, oter, forte }: { texte: string; oter: () => void; forte?: boolean }) => (
  <button
    type="button"
    className={`pastille${forte ? ' forte' : ''}`}
    onClick={oter}
    aria-label={`Enlever le filtre ${texte}`}
  >
    <span>{texte}</span>
    <X size={15} aria-hidden />
  </button>
);
/** De l'événement à sa règle, et l'exception la plus courante en un geste. */
export function VersRegle({ e, etat, agir, aller }: { e: Evenement } & Pick<PageProps, 'etat' | 'agir' | 'aller'>) {
  const r = etat.regles.find((x) => x.id === e.regle),
    a = etat.appareils.find((x) => x.id === e.appareil);
  if (!r) return null;
  const sauf = (l: string[], message: Toast) => {
    agir('modifierRegle', { id: r.id, patch: { sauf: l } }, message);
  };
  return (
    <>
      <Button variant="outline" onClick={() => aller('reglages', `regle:${r.id}`)}>
        Règle « {r.nom} »
      </Button>
      {a && a.type !== 'box' && !r.sauf.includes(a.id) && (
        <Button
          variant="ghost"
          onClick={() =>
            sauf([...r.sauf, a.id], {
              texte: `« ${r.nom} » ne regarde plus « ${a.nom} ».`,
              annuler: () => sauf(r.sauf, { texte: 'Annulé.' }),
            })
          }
        >
          Ajouter aux exceptions
        </Button>
      )}
    </>
  );
}

export function PageJournaux({ etat, id, nom, agir, aller, montrer }: PageProps) {
  const [f, setF] = useState<Filtres>({ ...AUCUN, appareil: etat.appareils.some((a) => a.id === id) ? id : '' }),
    [q, setQ] = useState(''),
    [ouvert, setOuvert] = useState(0),
    [exporte, setExporte] = useState(false),
    [rate, setRate] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setF((x) => (x.q === q.trim() ? x : { ...x, q: q.trim() })), 250);
    return () => clearTimeout(t);
  }, [q]); // une recherche quand la frappe s'arrête
  const { lu, erreur, suite, voirPlus, enCours } = useJournal(f);
  const parId = new Map(etat.appareils.map((a) => [a.id, a])),
    choisi = parId.get(f.appareil),
    nomLieu = (l: string) => etat.lieux.find((x) => x.id === l)?.nom ?? 'Lieu retiré';
  const maj = (p: Partial<Filtres>) => setF((x) => ({ ...x, ...p })),
    effacer = () => {
      setF(AUCUN);
      setQ('');
    };
  const filtre = Object.values(f).some(Boolean),
    seul = Object.entries(f).every(([k, v]) => !v || k === 'appareil');
  const evts = lu?.evts ?? [],
    jours = Map.groupBy(evts, (e) => nomJour(e.t));
  const exporter = async () => {
    setExporte(true);
    setRate(false);
    setRate(!(await exporterCsv({ ...f, q: q.trim() }, 'journal')));
    setExporte(false);
  };
  return (
    <main className="page">
      <div className="tete">
        <div>
          <h1>Journaux</h1>
          <p className="doux petit">
            Tous les lieux, du plus récent au plus ancien. Touche un appareil pour le voir sur la carte.
          </p>
        </div>
        <VueJournal vue="evenements" aller={aller} />
      </div>
      <div className="grid gap-2.5">
        <div className="relative">
          <Search size={18} className="pointer-events-none absolute left-3 top-3 text-muted-foreground" aria-hidden />
          <Input
            type="search"
            aria-label="Chercher dans les journaux"
            placeholder="Chercher un appareil, une panne…"
            maxLength={200}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="pl-10"
          />
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <NativeSelect
            className="w-full"
            aria-label="Lieu"
            value={f.lieu}
            onChange={(e) =>
              maj({
                lieu: e.target.value,
                ...(choisi && e.target.value && choisi.lieu !== e.target.value && { appareil: '' }),
              })
            }
          >
            <NativeSelectOption value="">Tous les lieux</NativeSelectOption>
            {etat.lieux.map((l) => (
              <NativeSelectOption key={l.id} value={l.id}>
                {l.nom}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <NativeSelect
            className="w-full"
            aria-label="Appareil"
            value={f.appareil}
            onChange={(e) => maj({ appareil: e.target.value })}
          >
            <NativeSelectOption value="">Tous les appareils</NativeSelectOption>
            {etat.lieux
              .filter((l) => !f.lieu || l.id === f.lieu)
              .map((l) => (
                <NativeSelectOptGroup key={l.id} label={l.nom}>
                  {etat.appareils
                    .filter((a) => a.lieu === l.id && a.type !== 'internet')
                    .map((a) => (
                      <NativeSelectOption key={a.id} value={a.id}>
                        {a.nom}
                      </NativeSelectOption>
                    ))}
                </NativeSelectOptGroup>
              ))}
          </NativeSelect>
          <NativeSelect
            className="w-full"
            aria-label="Type"
            value={f.type}
            onChange={(e) => maj({ type: e.target.value })}
          >
            <NativeSelectOption value="">Tous les types</NativeSelectOption>
            {TYPES_EVENEMENT.map((t) => (
              <NativeSelectOption key={t} value={t}>
                {t}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <ChoixNiveau valeur={f.grav} onChange={(grav) => maj({ grav })} tous="Tous les niveaux" />
        </div>
        {(f.lieu || f.appareil || f.type || f.grav) && (
          <div className="flex flex-wrap gap-1.5">
            {f.appareil && <Pastille forte texte={nom(f.appareil)} oter={() => maj({ appareil: '' })} />}
            {f.lieu && <Pastille texte={nomLieu(f.lieu)} oter={() => maj({ lieu: '' })} />}
            {f.type && <Pastille texte={f.type} oter={() => maj({ type: '' })} />}
            {f.grav && <Pastille texte={nomFiltre(f.grav)} oter={() => maj({ grav: '' })} />}
          </div>
        )}
      </div>
      {choisi && estPersonnel(choisi) && (
        <p className="avis">
          Appareil personnel : Vigie garde seulement la date de sa première apparition et les alertes de sécurité.
          Jamais ses connexions, ses départs ni son volume.
        </p>
      )}
      {rate && (
        <p className="avis al" role="alert">
          L’export n’a pas marché. Réessaie dans un instant.
        </p>
      )}
      {erreur && (
        <p className="avis al" role="alert">
          {lu
            ? 'Vigie ne répond pas. Ce que tu vois date de la dernière lecture.'
            : 'Vigie ne peut pas lire le journal. Nouvel essai dans quelques secondes.'}
        </p>
      )}
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-2">
        <p className="doux petit" role="status">
          {enCours
            ? erreur
              ? ''
              : lu
                ? 'Recherche…'
                : 'Lecture du journal…'
            : evts.length
              ? `${evts.length} événement${evts.length > 1 ? 's' : ''}${lu?.encore ? ' affichés, il y en a d’autres' : ''}.`
              : ''}
        </p>
        {evts.length > 0 && (
          <Button variant="ghost" onClick={exporter} disabled={exporte}>
            <Download />
            {exporte ? 'Export en cours…' : 'Exporter'}
          </Button>
        )}
      </div>
      {!enCours && !evts.length && (
        <div className="bloc marge grid justify-items-start gap-3">
          <p>
            {!filtre
              ? 'Aucun événement pour le moment.'
              : choisi && seul
                ? `Aucun événement pour « ${choisi.nom} ».`
                : 'Rien ne correspond à ces filtres.'}
          </p>
          {filtre && (
            <Button variant="outline" onClick={effacer}>
              Tout afficher
            </Button>
          )}
        </div>
      )}
      {[...jours].map(([j, liste]) => (
        <section key={j} className="grid gap-2.5">
          <h2 className="first-letter:uppercase">{j}</h2>
          <ul className="bloc">
            {liste.map((e) => {
              const a = e.appareil ? parId.get(e.appareil) : undefined,
                I = ICONES[e.type] ?? Activity,
                deplie = ouvert === e.id;
              return (
                <li key={e.id}>
                  <div className="rang">
                    <span className="mono doux w-[42px] flex-none">
                      {a && estPersonnel(a) ? '' : heure.format(e.t)}
                    </span>
                    <I size={18} strokeWidth={1.75} className="flex-none max-sm:hidden" aria-hidden />
                    <div className="corps">
                      {/* Un morceau sur deux est l'identifiant d'un appareil. */}
                      {e.titre.split(/\{([\w-]+)\}/).map((m, i) =>
                        i % 2 === 0 ? (
                          m
                        ) : parId.has(m) ? (
                          <button
                            key={i}
                            type="button"
                            className="jl-nom"
                            onClick={() => montrer(m)}
                            title="Montrer sur la carte"
                          >
                            {nom(m)}
                          </button>
                        ) : (
                          nom(m)
                        ),
                      )}
                      {e.niveau > 0 && (
                        <>
                          {' '}
                          <Niveau n={e.niveau} />
                        </>
                      )}
                      <small>
                        {nomLieu(e.lieu)}, {e.type.toLowerCase()}
                      </small>
                    </div>
                    <button
                      type="button"
                      className={`jl-chev grid min-h-11 place-items-center${deplie ? ' ouvert' : ''}`}
                      onClick={() => setOuvert(deplie ? 0 : e.id)}
                      aria-expanded={deplie}
                      aria-label={`Détail : ${nommer(e.titre, nom)}`}
                    >
                      <ChevronRight size={18} className="ic" aria-hidden />
                    </button>
                  </div>
                  {deplie && (
                    <div className="grid justify-items-start gap-3 px-4 pb-4 sm:pl-[102px]">
                      <pre className="mono doux whitespace-pre-wrap wrap-anywhere">
                        {nommer(e.brut, nom) || 'Aucun autre détail.'}
                      </pre>
                      <div className="flex flex-wrap gap-2">
                        {(estAlerte(e) || e.type === 'Honeypot') && (
                          <Button variant="outline" onClick={() => aller('alertes', String(e.id))}>
                            {estAlerte(e) ? 'Suivre l’alerte' : 'Voir l’événement'}
                          </Button>
                        )}
                        <VersRegle e={e} etat={etat} agir={agir} aller={aller} />
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {!enCours && lu?.encore && (
        <Button variant="outline" className="self-start" onClick={voirPlus} disabled={suite}>
          {suite ? 'Lecture…' : 'Voir plus'}
        </Button>
      )}
      <p className="doux petit">
        Les heures de présence des proches ne sont jamais enregistrées, donc jamais affichées ici.
      </p>
    </main>
  );
}
