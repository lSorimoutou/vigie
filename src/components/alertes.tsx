'use client';
import { CircleCheck, Eye, ListFilter, type LucideIcon, Search, SearchCheck, ShieldAlert } from 'lucide-react';
// Les alertes : #/alertes, la file à traiter et tout l'historique, ou #/alertes/<id> pour en suivre une.
import { useEffect, useState } from 'react';
import { CONCLUSIONS, defDe, estOuverte, NIVEAUX, preciser, STATUTS, type Statut } from '@/lib/alertes';
import { notionsDuFait } from '@/lib/notions';
import { type Evenement, estPersonnel, nommer } from '@/lib/regles';
import type { UneAlerte } from '@/lib/suivi';
import { Honeypot } from './agents';
import { Comprendre } from './comprendre';
import { AUCUN, exporterCsv, type Filtres, heure, ICONES, nomJour, Pastille, useJournal, VersRegle } from './journal';
import { type PageProps, useLire } from './pages';
import { ChoixNiveau, Niveau, nomFiltre } from './regles';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from './ui/native-select';
import { Textarea } from './ui/textarea';
import { ToggleGroup, ToggleGroupItem } from './ui/toggle-group';

const pluriel = (n: number, un: string, des = `${un}s`) => `${n} ${n > 1 ? des : un}`;
const IMAGES: Partial<Record<Statut, LucideIcon>> = { nouvelle: ShieldAlert, vue: Eye, enquete: Search };
export function EtatAlerte({ s }: { s: Statut }) {
  const I = IMAGES[s] ?? CircleCheck;
  return (
    <span className={`puce${s === 'nouvelle' ? ' nf' : s === 'probleme' ? ' al' : ''}`}>
      <I className="ic" aria-hidden />
      {STATUTS[s].nom}
    </span>
  );
}
const date = new Intl.DateTimeFormat('fr', { weekday: 'long', day: 'numeric', month: 'long' }),
  court = new Intl.DateTimeFormat('fr', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }),
  courtJour = new Intl.DateTimeFormat('fr', { day: 'numeric', month: 'short', year: 'numeric' });

export function PageAlertes(p: PageProps) {
  return /^\d+$/.test(p.id) ? <UneSeule {...p} /> : <Liste {...p} />;
}

// ---- La liste ----

const ONGLETS = [
  ['ouvertes', 'À traiter'],
  ['closes', 'Traitées'],
  ['toutes', 'Toutes'],
] as const;

function Liste({ etat, nom, agir }: PageProps) {
  const [f, setF] = useState<Filtres>({ ...AUCUN, suivi: 'ouvertes' }),
    [q, setQ] = useState(''),
    [filtres, setFiltres] = useState(false),
    [exporte, setExporte] = useState<'' | 'encours' | 'rate'>('');
  useEffect(() => {
    const t = setTimeout(() => setF((x) => (x.q === q.trim() ? x : { ...x, q: q.trim() })), 250);
    return () => clearTimeout(t);
  }, [q]);
  const { lu, erreur, suite, voirPlus, enCours, relire } = useJournal(f);
  const maj = (p: Partial<Filtres>) => setF((x) => ({ ...x, ...p })),
    parId = new Map(etat.appareils.map((a) => [a.id, a])),
    nomLieu = (l: string) => etat.lieux.find((x) => x.id === l)?.nom ?? 'Lieu retiré',
    regle = (e: Evenement) => etat.regles.find((r) => r.id === e.regle)?.nom;
  const c = etat.alertes,
    file = f.suivi === 'ouvertes',
    onglet = ONGLETS.some(([v]) => v === f.suivi) ? f.suivi : 'closes';
  const evts = lu?.evts ?? [],
    neuves = evts.filter((e) => e.statut === 'nouvelle'),
    affine = !!(f.lieu || f.appareil || f.grav || f.q);
  // La file se lit par gravité, l'historique par jour.
  const groupes = [...Map.groupBy(evts, (e) => (file ? NIVEAUX[e.niveau].nom : nomJour(e.t)))];
  const suivre = async (ids: number[], statut: Statut, texte: string) => {
    const annuler = async () => {
      await agir('suivreAlertes', { ids, statut: 'nouvelle' }, { texte: 'Annulé.' });
      relire();
    };
    await agir('suivreAlertes', { ids, statut }, { texte, annuler });
    relire();
  };
  return (
    <main className="page">
      <div className="tete">
        <div>
          <h1>
            {c.ouvertes
              ? `${pluriel(c.ouvertes, 'alerte')} à traiter${c.critiques ? `, dont ${pluriel(c.critiques, 'critique')}` : ''}`
              : 'Aucune alerte à traiter'}
          </h1>
          <p className="doux petit">
            {c.mois
              ? `Sur 30 jours : ${pluriel(c.mois, 'alerte reçue', 'alertes reçues')}, ${c.faux ? pluriel(c.faux, 'faux positif', 'faux positifs') : 'aucun faux positif'}.`
              : 'Rien reçu depuis 30 jours.'}
          </p>
        </div>
      </div>
      <div className="grid gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <ToggleGroup
            aria-label="Alertes affichées"
            value={[onglet]}
            onValueChange={(v) => {
              if (v[0]) maj({ suivi: v[0] });
            }}
            className="rounded-[13px] border bg-muted p-[3px]"
            spacing={0.5}
          >
            {ONGLETS.map(([v, n]) => (
              <ToggleGroupItem key={v} value={v}>
                {n}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <Button variant="outline" aria-expanded={filtres} onClick={() => setFiltres(!filtres)}>
            <ListFilter />
            <span className="max-sm:sr-only">Filtrer</span>
          </Button>
        </div>
        {filtres && (
          <div className="grid gap-2">
            <Input
              type="search"
              aria-label="Chercher dans les alertes"
              placeholder="Chercher un appareil, un mot…"
              maxLength={200}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <NativeSelect
                className="w-full"
                aria-label="Lieu"
                value={f.lieu}
                onChange={(e) => maj({ lieu: e.target.value, appareil: '' })}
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
              <ChoixNiveau valeur={f.grav} onChange={(grav) => maj({ grav })} tous="Tous les niveaux" />
              <NativeSelect
                className="w-full"
                aria-label="Suivi"
                value={ONGLETS.some(([v]) => v === f.suivi) ? '' : f.suivi}
                onChange={(e) => maj({ suivi: e.target.value || 'toutes' })}
              >
                <NativeSelectOption value="">Tous les suivis</NativeSelectOption>
                {(Object.keys(STATUTS) as Statut[]).map((s) => (
                  <NativeSelectOption key={s} value={s}>
                    {STATUTS[s].nom}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
          </div>
        )}
        {(f.lieu || f.appareil || f.grav || f.q) && (
          <div className="flex flex-wrap gap-1.5">
            {f.q && (
              <Pastille
                texte={`« ${f.q} »`}
                oter={() => {
                  setQ('');
                  maj({ q: '' });
                }}
              />
            )}
            {f.lieu && <Pastille texte={nomLieu(f.lieu)} oter={() => maj({ lieu: '' })} />}
            {f.appareil && <Pastille texte={nom(f.appareil)} oter={() => maj({ appareil: '' })} />}
            {f.grav && <Pastille texte={nomFiltre(f.grav)} oter={() => maj({ grav: '' })} />}
          </div>
        )}
      </div>
      {(erreur || exporte === 'rate') && (
        <p className="avis al" role="alert">
          {exporte === 'rate'
            ? 'L’export n’a pas marché. Réessaie dans un instant.'
            : 'Vigie ne répond pas. Nouvel essai dans quelques secondes.'}
        </p>
      )}
      {!enCours && !evts.length && (
        <div className="bloc marge grid justify-items-start gap-3">
          <p>
            {affine
              ? 'Rien ne correspond à ces filtres.'
              : file
                ? 'Tout est traité. Les prochaines alertes arriveront ici, les plus graves en premier.'
                : f.suivi === 'closes'
                  ? 'Rien de traité pour l’instant. Une alerte arrive ici quand tu lui donnes une conclusion.'
                  : 'Aucune alerte de ce genre.'}
          </p>
          {affine && (
            <Button
              variant="outline"
              onClick={() => {
                setQ('');
                setF({ ...AUCUN, suivi: f.suivi });
              }}
            >
              Enlever les filtres
            </Button>
          )}
        </div>
      )}
      {enCours && !erreur && (
        <p className="doux petit" role="status">
          Lecture des alertes…
        </p>
      )}
      {!enCours &&
        groupes.map(([g, liste]) => {
          const grave = file && liste[0].niveau === 4;
          return (
            <section key={g} className="grid gap-2.5">
              <div className="grid gap-0.5">
                <h2 className="first-letter:uppercase">{g}</h2>
                {file && <p className="doux petit">{NIVEAUX[liste[0].niveau].sens}</p>}
              </div>
              <ul className={`bloc${grave ? ' grave' : ''}`}>
                {liste.map((e) => {
                  const a = parId.get(e.appareil ?? ''),
                    I = ICONES[e.type] ?? ShieldAlert,
                    perso = !!a && estPersonnel(a);
                  return (
                    <li key={e.id}>
                      <a className="rang" href={`#/alertes/${e.id}`}>
                        <I size={20} strokeWidth={1.75} className="flex-none max-sm:hidden" aria-hidden />
                        <span className="corps">
                          <span className={e.statut === 'nouvelle' ? 'font-semibold' : ''}>{nommer(e.titre, nom)}</span>
                          <small>
                            {[
                              file ? nomJour(e.t) : '',
                              perso ? '' : heure.format(e.t),
                              etat.lieux.length > 1 ? nomLieu(e.lieu) : '',
                              regle(e) && `règle « ${regle(e)} »`,
                            ]
                              .filter(Boolean)
                              .join(', ')}
                          </small>
                        </span>
                        <span className="flex flex-none flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-2.5">
                          {!file && <Niveau n={e.niveau} />}
                          <EtatAlerte s={e.statut} />
                        </span>
                      </a>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      {!enCours && evts.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {lu?.encore &&
            (file ? (
              <p className="doux petit">Les 300 plus graves sont affichées. Les suivantes viendront après.</p>
            ) : (
              <Button variant="outline" onClick={voirPlus} disabled={suite}>
                {suite ? 'Lecture…' : 'Voir plus'}
              </Button>
            ))}
          {file && neuves.length > 1 && (
            <Button
              variant="outline"
              onClick={() =>
                suivre(
                  neuves.map((e) => e.id),
                  'vue',
                  `${pluriel(neuves.length, 'alerte vue', 'alertes vues')}. Elles restent à traiter.`,
                )
              }
            >
              <Eye />
              Tout marquer comme vu
            </Button>
          )}
          <Button
            variant="ghost"
            disabled={exporte === 'encours'}
            onClick={async () => {
              setExporte('encours');
              setExporte((await exporterCsv(f, 'alertes')) ? '' : 'rate');
            }}
          >
            {exporte === 'encours' ? 'Export en cours…' : 'Exporter'}
          </Button>
        </div>
      )}
      <p className="doux petit">
        Une alerte est gardée un an. Si l’appareil est retiré de Vigie, ses alertes partent avec lui.
      </p>
    </main>
  );
}

// ---- Une alerte ----

function UneSeule(p: PageProps) {
  const { etat, id, nom, aller, montrer } = p,
    { d, relire } = useLire<UneAlerte>('alerte', { id });
  const retour = (
    <a className="petit doux" href="#/alertes">
      Toutes les alertes
    </a>
  );
  if (!d)
    return (
      <main className="page">
        <div className="tete">
          <div>
            {retour}
            <h1>{d === undefined ? 'Lecture de l’alerte…' : 'Alerte introuvable'}</h1>
            {d === null && <p className="doux">Elle a plus d’un an, ou l’appareil a été retiré avec son journal.</p>}
          </div>
        </div>
      </main>
    );
  const { alerte: e, semblables } = d,
    a = etat.appareils.find((x) => x.id === e.appareil),
    r = etat.regles.find((x) => x.id === e.regle),
    def = e.fait ? defDe(e.fait) : null,
    perso = !!a && estPersonnel(a) && e.type !== 'Honeypot',
    connu = (x: string) => (etat.appareils.some((y) => y.id === x) ? nom(x) : undefined);
  return (
    <main className="page large">
      <div className="tete">
        <div>
          {retour}
          <h1>{nommer(e.titre, nom)}</h1>
          <p className="doux petit flex flex-wrap items-center gap-x-2.5 gap-y-1">
            {e.niveau > 0 && <Niveau n={e.niveau} />}
            <span>
              {etat.lieux.find((l) => l.id === e.lieu)?.nom}, {date.format(e.t)}
              {perso ? '' : ` à ${heure.format(e.t)}`}
            </span>
          </p>
        </div>
      </div>
      <div className="deux">
        {e.niveau > 0 && <Suivi key={e.id} {...p} d={d} relire={relire} />}
        <div className="grid min-w-0 content-start gap-6.5">
          {e.type === 'Honeypot' ? (
            <Honeypot {...p} e={e} />
          ) : (
            <>
              {!!def?.faire && (
                <section className="grid gap-2.5">
                  <h2>{estOuverte(e) ? 'À faire maintenant' : 'Ce qu’il fallait vérifier'}</h2>
                  <ol className="bloc">
                    {def.faire.map((x, i) => (
                      <li key={x} className="rang">
                        <b className="w-4.5" aria-hidden>
                          {i + 1}
                        </b>
                        <span className="corps">{x}</span>
                      </li>
                    ))}
                  </ol>
                </section>
              )}
              <section className="grid gap-2.5">
                <h2>Ce qui s’est passé</h2>
                <div className="bloc marge">
                  <pre className="mono whitespace-pre-wrap wrap-anywhere">
                    {nommer(e.brut, nom) || 'Aucun autre détail.'}
                  </pre>
                </div>
                {a && a.type !== 'internet' && (
                  <div className="flex flex-wrap gap-2.5">
                    <Button variant="outline" onClick={() => montrer(a.id)}>
                      Voir sur la carte
                    </Button>
                    <Button variant="outline" onClick={() => aller('journaux', a.id)}>
                      Son journal
                    </Button>
                    {!perso && (
                      <Button variant="outline" onClick={() => aller('analyse', a.id)}>
                        Analyser
                      </Button>
                    )}
                  </div>
                )}
              </section>
            </>
          )}
          {e.fait && <Comprendre notions={notionsDuFait(e.fait)} />}
          {(r || def) && (
            <section className="grid gap-2.5">
              <h2>Pourquoi cette alerte</h2>
              <p className="doux">
                {def && `${def.nom}. ${def.quand}`} {r ? preciser(r, connu) : 'Sa règle a été supprimée depuis.'}
              </p>
              <div className="flex flex-wrap gap-2.5">
                <VersRegle e={e} {...p} />
              </div>
            </section>
          )}
          {semblables.n > 0 && (
            <section className="grid gap-2.5">
              <h2>Déjà arrivé</h2>
              <p className="doux">
                {pluriel(semblables.n, 'autre fois', 'autres fois')} en 90 jours
                {semblables.faux > 0 && `, dont ${pluriel(semblables.faux, 'faux positif', 'faux positifs')}`}.
              </p>
              <ul className="bloc">
                {semblables.derniers.map((x) => (
                  <li key={x.id}>
                    <a className="rang" href={`#/alertes/${x.id}`}>
                      <span className="corps">{(perso ? courtJour : court).format(x.t)}</span>
                      <EtatAlerte s={x.statut} />
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </main>
  );
}

function Suivi({ d, relire, agir }: PageProps & { d: UneAlerte; relire: () => void }) {
  const [note, setNote] = useState(''),
    [envoi, setEnvoi] = useState(false);
  const { alerte: e, semblables } = d,
    ouverte = estOuverte(e),
    choisie = CONCLUSIONS.includes(e.statut);
  const suivre = async (statut: Statut | undefined, texte: string, ids = [e.id]) => {
    setEnvoi(true);
    const avant = e.statut;
    const r = await agir(
      'suivreAlertes',
      { ids, statut, note: ids.length > 1 ? '' : note },
      {
        texte,
        // Un groupe n'a pas un seul état d'avant : chacune se rouvre à la main.
        ...(statut &&
          ids.length === 1 &&
          avant !== 'retablie' && {
            annuler: async () => {
              await agir('suivreAlertes', { ids, statut: avant }, { texte: 'Annulé.' });
              relire();
            },
          }),
      },
    );
    if (r !== false && ids.length === 1) setNote('');
    relire();
    setEnvoi(false);
  };
  return (
    <aside className="suivi" aria-label="Suivi de l’alerte">
      <div className="flex items-center justify-between gap-2">
        <h2>Suivi</h2>
        <EtatAlerte s={e.statut} />
      </div>
      {ouverte ? (
        <>
          {e.statut !== 'enquete' && (
            <div className="grid grid-cols-2 gap-2">
              {e.statut === 'nouvelle' && (
                <Button variant="outline" disabled={envoi} onClick={() => suivre('vue', 'Vue. Elle reste à traiter.')}>
                  <Eye />
                  C’est vu
                </Button>
              )}
              <Button
                disabled={envoi}
                className={e.statut === 'nouvelle' ? '' : 'col-span-2'}
                onClick={() => suivre('enquete', 'Enquête en cours. Conclus quand tu sais.')}
              >
                <SearchCheck />
                J’enquête
              </Button>
            </div>
          )}
          <div className="grid gap-2">
            <h3>Conclure</h3>
            <div className="bloc">
              {CONCLUSIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  className="rang"
                  disabled={envoi}
                  onClick={() => suivre(s, `Alerte rangée : ${STATUTS[s].nom.toLowerCase()}.`)}
                >
                  <span className="corps">
                    <span className="font-medium">{STATUTS[s].nom}</span>
                    <small>{STATUTS[s].sens}</small>
                  </span>
                </button>
              ))}
            </div>
          </div>
        </>
      ) : (
        <div className="grid justify-items-start gap-2.5">
          <p className="doux petit">{STATUTS[e.statut].sens}</p>
          {(e.statut === 'faux' || e.statut === 'normal') && e.regle && (
            <p className="petit">
              Pour ne plus la recevoir, change sa règle ou ajoute une exception, dans « Pourquoi cette alerte ».
            </p>
          )}
          {choisie && semblables.ouvertes.length > 0 && (
            <Button
              variant="outline"
              className="h-auto min-h-11 w-full whitespace-normal py-2"
              disabled={envoi}
              onClick={() =>
                suivre(
                  e.statut,
                  `${pluriel(semblables.ouvertes.length, 'autre alerte rangée', 'autres alertes rangées')}.`,
                  semblables.ouvertes.slice(0, 500),
                )
              }
            >
              Même conclusion pour {semblables.ouvertes.length > 1 ? `les ${semblables.ouvertes.length}` : 'l’'} autre
              {semblables.ouvertes.length > 1 ? 's' : ''} encore à traiter
            </Button>
          )}
          <Button
            variant="ghost"
            className="-ml-3"
            disabled={envoi}
            onClick={() => suivre('enquete', 'Alerte rouverte.')}
          >
            Rouvrir
          </Button>
        </div>
      )}
      <form
        className="grid gap-2"
        onSubmit={(x) => {
          x.preventDefault();
          suivre(undefined, 'Note ajoutée.');
        }}
      >
        <label className="grid gap-1.5 text-[13px] text-muted-foreground">
          Note
          <Textarea maxLength={500} value={note} onChange={(x) => setNote(x.target.value)} />
        </label>
        <Button type="submit" variant="outline" className="justify-self-start" disabled={envoi || !note.trim()}>
          Ajouter la note
        </Button>
      </form>
      <div className="grid gap-2">
        <h3>Historique</h3>
        <ol className="etapes-suivi">
          {e.etapes.toReversed().map((x, i) => (
            <li key={`${x.t}${i}`}>
              <span className="font-medium">{STATUTS[x.statut].nom}</span>
              <small>{court.format(x.t)}</small>
              {x.note && <p>{x.note}</p>}
            </li>
          ))}
          <li>
            <span className="font-medium">Alerte reçue</span>
          </li>
        </ol>
      </div>
    </aside>
  );
}
