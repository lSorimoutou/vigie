'use client';
import { ChevronDown, ChevronRight, Plus, ScanSearch, Trash2, Unplug, X } from 'lucide-react';
import { useId, useState } from 'react';
import type { LectureAnalyse } from '@/lib/analyse';
import type { Annonces } from '@/lib/base';
import { MAJ } from '@/lib/majs';
import { SERVICE } from '@/lib/protocoles';
import {
  type AppareilCalcule,
  type Champ,
  derriere,
  ETATS,
  estMuet,
  estPersonnel,
  type JourVolume,
  lienPossible,
  mesurable,
  TYPES,
  type TypeId,
} from '@/lib/regles';
import { ICO_ETAT, ICO_TYPE } from './icones';
import { useLire } from './pages';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { NativeSelect, NativeSelectOption } from './ui/native-select';
import { Switch } from './ui/switch';
import { Textarea } from './ui/textarea';
import { type LiveboxEtat, Volume } from './volume';

const CONNUS: Record<string, 'long' | 'text' | 'date'> = {
  Note: 'long',
  Emplacement: 'text',
  'Date d’achat': 'date',
  [MAJ]: 'date',
};
const date = new Intl.DateTimeFormat('fr', { day: 'numeric', month: 'short', year: 'numeric' });

export const Reglage = ({
  titre,
  detail,
  actif,
  onChange,
}: {
  titre: string;
  detail?: string;
  actif: boolean;
  onChange: (v: boolean) => void;
}) => (
  <label className="flex min-h-12 cursor-pointer items-center gap-3 py-2">
    <span className="min-w-0 flex-1">
      {titre}
      {detail && <small className="block text-[13px] leading-snug text-muted-foreground">{detail}</small>}
    </span>
    <Switch checked={actif} onCheckedChange={onChange} />
  </label>
);
export const Etiq = ({ nom, children }: { nom: string; children: React.ReactNode }) => (
  // biome-ignore lint/a11y/noLabelWithoutControl: le champ arrive par children
  <label className="grid gap-1.5 text-[13px] text-muted-foreground">
    {nom}
    {children}
  </label>
);
/** Un champ qui s'enregistre en le quittant ou avec Entrée. Il ne se laisse pas écraser par un rafraîchissement pendant la saisie. */
export function Saisie({
  valeur,
  onEcrire,
  ...p
}: { valeur: string; onEcrire: (v: string) => void } & Omit<React.ComponentProps<'input'>, 'value'>) {
  return (
    <Input
      {...p}
      key={valeur}
      defaultValue={valeur}
      onBlur={(e) => {
        if (e.target.value !== valeur) onEcrire(e.target.value);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          e.currentTarget.value = valeur;
          e.currentTarget.blur();
        }
      }}
    />
  );
}

/** Une moyenne par heure sur 24 heures. Le survol ou le clic montre l'heure visée ; le résumé donne le plus haut sans survol. */
function Latence({ pts, maintenant }: { pts: (number | null)[]; maintenant: number }) {
  const [vise, setVise] = useState<number | null>(null);
  const connus = pts.flatMap((p, i) => (p === null ? [] : [{ p, i }]));
  if (connus.length < 2)
    return <p className="doux petit">Encore trop peu de mesures. La courbe se remplit heure par heure.</p>;
  const haut = connus.reduce((a, b) => (b.p > a.p ? b : a)),
    i = vise !== null && pts[vise] !== null ? vise : connus.at(-1)!.i;
  const y = (p: number) => 60 - (p / (haut.p * 1.1)) * 60,
    x = (k: number) => (k / 23) * 230;
  const heure = (k: number) => {
    const d = new Date(maintenant - (23 - k) * 36e5);
    return `${d.getDate() === new Date(maintenant).getDate() ? '' : 'hier '}vers ${d.getHours()} h`;
  };
  const trace = pts
    .map((p, k) => (p === null ? '' : `${k && pts[k - 1] !== null ? 'L' : 'M'}${x(k)} ${y(p).toFixed(1)}`))
    .join('');
  return (
    <div>
      <p className="act-val">
        {pts[i]} ms<small>{i === 23 ? 'en moyenne cette heure-ci' : heure(i)}</small>
      </p>
      <div className="act-ligne" onMouseLeave={() => setVise(null)} aria-hidden>
        <svg viewBox="0 0 230 60" preserveAspectRatio="none" aria-hidden>
          <path d={trace} />
        </svg>
        <span className="act-point" style={{ left: `${(i / 23) * 100}%`, top: `${(y(pts[i]!) / 60) * 100}%` }} />
        <div className="act-cols">
          {pts.map((_, k) => (
            // biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: dessin caché aux lecteurs d'écran, les valeurs sont écrites à côté
            <span key={k} onMouseEnter={() => setVise(k)} onClick={() => setVise(k)} />
          ))}
        </div>
      </div>
      <div className="act-axe">
        <span>Il y a 24 h</span>
        <span>Maintenant</span>
      </div>
      <p className="doux petit mt-1!">
        Au plus haut : {haut.p} ms {heure(haut.i)}.
      </p>
    </div>
  );
}

/** Les services qui répondent, lus seulement quand on ouvre les détails. */
function Ports({ a }: { a: AppareilCalcule }) {
  const { d } = useLire<LectureAnalyse>('analyse', { appareil: a.id }, 30_000),
    perso = estPersonnel(a);
  if (perso && !a.analysable)
    return <p className="petit doux">Appareil personnel : ses ports ne sont pas regardés sans accord.</p>;
  if (!d) return <p className="petit doux">{d === null ? 'Lecture impossible pour le moment.' : 'Lecture…'}</p>;
  const l = d.derniere
    ? d.derniere.resultat.services
    : d.vus.map((x) => ({ ...x, protocole: 'tcp', indice: undefined }));
  return (
    <div className="grid gap-2">
      {l.length > 0 && (
        <ul className="grid gap-2 text-sm">
          {l.map((s) => (
            <li key={`${s.protocole}/${s.port}`} className="flex gap-3">
              <span className="mono w-20 shrink-0">
                {s.port}/{s.protocole}
              </span>
              <span className="min-w-0">
                {s.nom}
                {s.indice && <small className="mono doux block break-words">{s.indice}</small>}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="petit doux">
        {d.derniere
          ? `${l.length ? '' : 'Aucun port n’a répondu. '}Analyse du ${date.format(d.derniere.fini)}, une centaine de ports TCP courants.`
          : l.length
            ? 'Remarqués à sa découverte. Une analyse donnera la liste complète.'
            : 'Aucun port connu. Lance une analyse pour les chercher.'}
      </p>
    </div>
  );
}
/** Le deuxième chiffre de l'adresse dit si elle a été inventée par l'appareil, comme le font les téléphones et certaines télés. */
const macPrivee = (mac: string) => /^.[26ae]/i.test(mac);

export type FicheProps = {
  latences?: (number | null)[];
  volumes?: JourVolume[];
  livebox: LiveboxEtat;
  relais: boolean;
  onRelier: () => void;
  onAnalyser: () => void;
  maintenant: number;
  a: AppareilCalcule & { echecs?: number; mac?: string; annonces?: Annonces };
  apps: AppareilCalcule[];
  gris: boolean;
  simulation: boolean;
  onModifier: (patch: Record<string, unknown>, message?: string) => void;
  onLier: (parent: string | null) => void;
  onFusionner: (avec: string) => void;
  onRetirer: () => void;
  onSimuler: () => void;
};
export function Fiche({
  a,
  latences,
  volumes,
  livebox,
  relais,
  onRelier,
  onAnalyser,
  maintenant,
  apps,
  gris,
  simulation,
  onModifier,
  onLier,
  onFusionner,
  onRetirer,
  onSimuler,
}: FicheProps) {
  const [types, setTypes] = useState(false),
    [technique, setTechnique] = useState(false),
    idPieces = useId();
  const Ico = ICO_TYPE[a.type],
    EtatIco = ICO_ETAT[a.etat],
    fixe = a.type === 'internet',
    suite = derriere(apps, a.id);
  const nom = (id: string | null) => apps.find((x) => x.id === id)?.nom ?? '',
    autres = apps.filter((x) => x.id !== a.id);
  const champs = (l: Champ[], m?: string) => onModifier({ champs: l }, m);
  const explication = gris
    ? 'Dernier état connu.'
    : a.etat === 'touche'
      ? `Cause : ${nom(a.cause)}.`
      : a.etat === 'panne'
        ? simulation
          ? 'Simulation.'
          : `Sans réponse depuis environ ${a.echecs ?? 3} min.`
        : !fixe && !a.ip
          ? 'Sans adresse IP, Vigie ne peut pas le surveiller.'
          : a.etat === 'silencieux'
            ? a.dort || estPersonnel(a)
              ? 'C’est normal.'
              : !estMuet(a)
                ? 'Il ne répond pas en ce moment.'
                : `Il ignore les tests de Vigie, comme beaucoup d’objets connectés. ${livebox?.etat === 'active' ? 'La box ne le voit pas connecté.' : relais ? 'Relie la box pour savoir s’il est connecté.' : 'Vigie ne peut pas dire s’il est connecté.'}`
            : a.etat === 'ligne' && estMuet(a)
              ? relais && livebox?.etat === 'active'
                ? 'Vu connecté par la box.'
                : 'Vu sur le réseau de la maison.'
              : '';
  return (
    <>
      <div className="fiche-tete">
        <div className="flex items-center gap-2">
          {!fixe && (
            <Button variant="ghost" className="-ml-2.5 px-2.5" onClick={() => setTypes(!types)} aria-expanded={types}>
              <Ico />
              {TYPES[a.type].nom}
              <ChevronDown />
            </Button>
          )}
          {a.nouveau && <span className="puce nf">Nouveau</span>}
        </div>
        {types && (
          <div className="types">
            {(Object.keys(TYPES) as TypeId[])
              .filter((t) => t !== 'internet')
              .map((t) => {
                const I = ICO_TYPE[t];
                return (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={a.type === t}
                    onClick={() => {
                      onModifier({ type: t });
                      setTypes(false);
                    }}
                  >
                    <I size={18} strokeWidth={1.75} aria-hidden />
                    {TYPES[t].nom}
                  </button>
                );
              })}
          </div>
        )}
        {fixe ? (
          <h2 className="text-[21px]!">{a.nom}</h2>
        ) : (
          <Saisie
            aria-label="Nom de l’appareil"
            maxLength={60}
            className="-ml-2 h-auto border-transparent bg-transparent px-2 py-1.5 text-[21px] font-semibold tracking-tight hover:bg-muted focus:bg-popover md:text-[21px]"
            valeur={a.nom}
            onEcrire={(v) => onModifier({ nom: v })}
          />
        )}
        <div className="flex flex-wrap items-center gap-2">
          <span className={`puce${!gris && (a.etat === 'panne' || a.etat === 'touche') ? ' al' : ''}`}>
            <EtatIco size={14} aria-hidden />
            {ETATS[a.etat]}
          </span>
          {a.isole && <span className="puce">Isolé</span>}
          <span className="doux petit">{explication}</span>
        </div>
      </div>

      {a.nouveau && (
        <section>
          <h2>Tu le reconnais ?</h2>
          <Button onClick={() => onModifier({ nouveau: false }, `« ${a.nom} » est reconnu. Tu peux le renommer.`)}>
            Je le connais
          </Button>
          <Etiq nom="C’est le même que…">
            <NativeSelect className="w-full" value="" onChange={(e) => e.target.value && onFusionner(e.target.value)}>
              <NativeSelectOption value="">Choisir un appareil</NativeSelectOption>
              {autres
                .filter((x) => x.type !== 'internet')
                .map((x) => (
                  <NativeSelectOption key={x.id} value={x.id}>
                    {x.nom}
                  </NativeSelectOption>
                ))}
            </NativeSelect>
          </Etiq>
        </section>
      )}

      {!fixe && (
        <section>
          <Etiq nom="Dépend de">
            <NativeSelect className="w-full" value={a.parent ?? ''} onChange={(e) => onLier(e.target.value || null)}>
              <NativeSelectOption value="">Rien</NativeSelectOption>
              {autres.map((x) => {
                const ok = lienPossible(apps, a.id, x.id);
                return (
                  <NativeSelectOption key={x.id} value={x.id} disabled={!ok}>
                    {x.nom}
                    {ok ? '' : ' (ferait une boucle)'}
                  </NativeSelectOption>
                );
              })}
            </NativeSelect>
          </Etiq>
          <Etiq nom="Pièce">
            <Saisie
              valeur={a.piece}
              maxLength={40}
              placeholder="Salon, étage, dehors…"
              list={idPieces}
              onEcrire={(v) => onModifier({ piece: v })}
            />
          </Etiq>
          <datalist id={idPieces}>
            {[...new Set(apps.map((x) => x.piece).filter(Boolean))].map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
          <div>
            <Reglage
              titre="Important"
              detail="Un e-mail part s’il tombe en panne, puis à son retour."
              actif={a.important}
              onChange={(v) => onModifier({ important: v })}
            />
            <Reglage
              titre="S’endort souvent"
              detail="Son silence n’est pas une panne."
              actif={a.dort}
              onChange={(v) => onModifier({ dort: v })}
            />
            <Reglage
              titre="Isolé"
              detail="Déplacé sur le Wi-Fi invité de la box."
              actif={a.isole}
              onChange={(v) => onModifier({ isole: v })}
            />
            <Reglage
              titre="Appareil personnel"
              detail="Vigie montre son état du moment et n’enregistre jamais ses heures de présence."
              actif={a.personnel}
              onChange={(v) => onModifier({ personnel: v })}
            />
            {estPersonnel(a) && (
              <Reglage
                titre="Autoriser l’analyse"
                detail="Protégé tant que tu ne l’actives pas ici. Demande d’abord à la personne."
                actif={a.analysable}
                onChange={(v) => onModifier({ analysable: v })}
              />
            )}
          </div>
        </section>
      )}

      {!fixe && <Volume a={a} jours={volumes} livebox={livebox} relais={relais} onRelier={onRelier} />}
      {mesurable(a) && a.ip && (
        <section>
          <h2>Latence, 24 dernières heures</h2>
          <Latence pts={latences ?? []} maintenant={maintenant} />
        </section>
      )}

      <section>
        <h2>Ce qui s’arrête s’il tombe</h2>
        <p className="text-sm">{TYPES[a.type].effet}</p>
        {suite.length > 0 && (
          <ul className="grid gap-2 text-sm">
            {suite.map((x) => {
              const I = ICO_TYPE[x.type];
              return (
                <li key={x.id} className="flex gap-2.5">
                  <I size={18} strokeWidth={1.75} className="mt-0.5 shrink-0" aria-hidden />
                  <span>
                    <b className="font-semibold">{x.nom}</b>
                    <br />
                    <span className="doux">{TYPES[x.type].effet}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {!gris && !simulation && (
          <Button variant="outline" onClick={onSimuler}>
            <Unplug />
            Simuler sa panne
          </Button>
        )}
      </section>

      {!fixe && (
        <section>
          <h2>Mes infos</h2>
          {a.champs.map((c, i) => {
            const genre = CONNUS[c.nom],
              ecrire = (x: Partial<Champ>) => champs(a.champs.map((y, j) => (j === i ? { ...y, ...x } : y)));
            return (
              <div key={`${i}${c.nom}`} className="grid gap-1.5 text-[13px] text-muted-foreground">
                <div className="flex items-center gap-2">
                  {genre ? (
                    <span className="flex-1">{c.nom}</span>
                  ) : (
                    <Saisie
                      aria-label="Nom du champ"
                      className="h-9 flex-1"
                      valeur={c.nom}
                      onEcrire={(v) => ecrire({ nom: v })}
                    />
                  )}
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Retirer le champ ${c.nom}`}
                    onClick={() =>
                      champs(
                        a.champs.filter((_, j) => j !== i),
                        `Champ « ${c.nom} » retiré.`,
                      )
                    }
                  >
                    <X />
                  </Button>
                </div>
                {genre === 'long' ? (
                  <Textarea
                    key={c.valeur}
                    aria-label={c.nom}
                    maxLength={1000}
                    defaultValue={c.valeur}
                    onBlur={(e) => {
                      if (e.target.value !== c.valeur) ecrire({ valeur: e.target.value });
                    }}
                  />
                ) : (
                  <Saisie
                    aria-label={c.nom}
                    type={genre ?? 'text'}
                    valeur={c.valeur}
                    onEcrire={(v) => ecrire({ valeur: v })}
                  />
                )}
              </div>
            );
          })}
          <div className="flex flex-wrap gap-1.5">
            {[...Object.keys(CONNUS).filter((n) => !a.champs.some((c) => c.nom === n)), 'Autre champ'].map((n) => (
              <Button
                key={n}
                variant="outline"
                size="sm"
                onClick={() => champs([...a.champs, { nom: n === 'Autre champ' ? 'Nouveau champ' : n, valeur: '' }])}
              >
                <Plus />
                {n}
              </Button>
            ))}
          </div>
        </section>
      )}

      <section className="py-2!">
        <details onToggle={(e) => setTechnique(e.currentTarget.open)}>
          <summary>
            <h2>Détails techniques</h2>
            <ChevronRight size={18} className="chev" aria-hidden />
          </summary>
          <div className="grid gap-3 pb-3">
            {!fixe && (
              <Etiq nom="Adresse IP">
                <Saisie
                  className="font-mono"
                  inputMode="decimal"
                  valeur={a.ip}
                  placeholder="Inconnue"
                  onEcrire={(v) => onModifier({ ip: v })}
                />
              </Etiq>
            )}
            <dl className="lire">
              {!fixe && (
                <>
                  <dt>Adresse MAC</dt>
                  <dd className={a.mac ? 'mono' : ''}>
                    {estPersonnel(a)
                      ? 'Jamais gardée'
                      : a.mac
                        ? `${a.mac.toUpperCase()}${macPrivee(a.mac) ? ' (privée)' : ''}`
                        : livebox?.etat === 'active'
                          ? 'Pas encore lue'
                          : 'Inconnue sans la box'}
                  </dd>
                </>
              )}
              <dt>Nom sur le réseau</dt>
              <dd className="mono">{a.nomReseau || 'Aucun'}</dd>
              {!fixe && a.ip && (
                <>
                  <dt>Répond aux tests</dt>
                  <dd>
                    {estMuet(a)
                      ? 'Jamais'
                      : gris
                        ? 'Maison injoignable'
                        : a.etat === 'ligne'
                          ? 'Oui'
                          : 'Pas en ce moment'}
                  </dd>
                </>
              )}
              <dt>Première apparition</dt>
              <dd>
                {date.format(a.vu)}
                {a.manuel && ', ajouté à la main'}
              </dd>
              <dt>Latence</dt>
              <dd>{a.etat === 'ligne' && a.latence !== null && !gris ? `${a.latence} ms` : 'Pas de mesure'}</dd>
            </dl>
            {!!a.annonces?.par?.length && (
              <div className="grid gap-2">
                <h3 className="text-sm font-semibold">Ce qu’il annonce au réseau</h3>
                <dl className="lire">
                  {a.annonces.nom && (
                    <>
                      <dt>Son nom</dt>
                      <dd className="mono">{a.annonces.nom}</dd>
                    </>
                  )}
                  {a.annonces.systeme && (
                    <>
                      <dt>Son système</dt>
                      <dd className="mono">{a.annonces.systeme}</dd>
                    </>
                  )}
                  <dt>Ses services</dt>
                  <dd>{[...new Set(a.annonces.services?.map((s) => SERVICE[s] ?? s))].join(', ') || 'Aucun'}</dd>
                  <dt>Entendu par</dt>
                  <dd>{a.annonces.par.join(', ')}</dd>
                </dl>
                <a className="petit" href={`#/journaux/reseau:${a.id}`}>
                  Voir ses messages sur le réseau
                </a>
                <p className="petit doux">
                  Il le dit tout seul à toute la maison. L’agent écoute, sans rien demander, et Vigie ne note pas quand.
                </p>
              </div>
            )}
            {!fixe && technique && (
              <div className="grid gap-2">
                <h3 className="text-sm font-semibold">Ports ouverts</h3>
                <Ports a={a} />
              </div>
            )}
          </div>
        </details>
      </section>
      {!fixe && (
        <section>
          {a.ip && (!estPersonnel(a) || a.analysable) && (
            <Button variant="outline" onClick={onAnalyser}>
              <ScanSearch />
              Analyser cet appareil
            </Button>
          )}
          <Button variant="ghost" onClick={onRetirer}>
            <Trash2 />
            Retirer cet appareil
          </Button>
        </section>
      )}
    </>
  );
}
