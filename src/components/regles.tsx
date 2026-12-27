'use client';
import { ChevronRight, Mail, Plus, RotateCcw, Trash2, X } from 'lucide-react';
// Les règles d'alerte : #/reglages/regles, #/reglages/regle:<id>, et #/reglages/regle: pour en créer une. Tout s'enregistre au fur et à mesure.
import { useEffect } from 'react';
import { DEPART, defDe, FAITS, type Fait, NIVEAUX, preciser, type Regle, tropLarge } from '@/lib/alertes';
import type { EtatComplet } from '@/lib/etat';
import { notionsDuFait } from '@/lib/notions';
import { nommer } from '@/lib/regles';
import { Comprendre } from './comprendre';
import { Etiq, Reglage, Saisie } from './fiche';
import { type PageProps, useLire } from './pages';
import { Button } from './ui/button';
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from './ui/native-select';

/** Le niveau d'un événement : des barres, comme un signal, et son nom. Jamais la couleur seule. */
export const Niveau = ({ n, muet }: { n: number; muet?: boolean }) => (
  <span className={`niv n${n}`}>
    <span className="niv-b" aria-hidden>
      {[1, 2, 3, 4].map((k) => (
        <i key={k} className={k <= n ? 'oui' : ''} />
      ))}
    </span>
    {!muet && NIVEAUX[n].nom}
  </span>
);
export const ChoixNiveau = ({
  valeur,
  onChange,
  tous,
}: {
  valeur: string;
  onChange: (v: string) => void;
  tous: string;
}) => (
  <NativeSelect className="w-full" aria-label="Niveau" value={valeur} onChange={(e) => onChange(e.target.value)}>
    <NativeSelectOption value="">{tous}</NativeSelectOption>
    {['4', '3', '2', '1', '0'].map((v) => (
      <NativeSelectOption key={v} value={v}>
        {nomFiltre(v)}
      </NativeSelectOption>
    ))}
  </NativeSelect>
);
export const nomFiltre = (v: string) =>
  v === '4' || v === '0' ? `${NIVEAUX[Number(v)].nom} seulement` : `${NIVEAUX[Number(v)].nom} et plus`;

/** Ce qui manque pour que Vigie puisse le voir. */
function manque(f: Fait, etat: EtatComplet): string {
  const { exige } = defDe(f);
  return exige === 'agent' && !etat.agents.length
    ? 'Demande un agent'
    : exige === 'box' && !etat.lieux.some((l) => l.livebox?.etat === 'active')
      ? 'Demande la box'
      : '';
}
const ouvrir = (id: string) => `#/reglages/${encodeURIComponent(`regle:${id}`)}`;

export function PageRegles({ etat, agir, aller, demander, nom }: PageProps) {
  const connu = (id: string) => (etat.appareils.some((a) => a.id === id) ? nom(id) : undefined),
    sansAgent = !etat.agents.length;
  return (
    <>
      <p className="doux">
        Quand quelque chose arrive, la règle la plus haute qui correspond donne le niveau. Une enveloppe : la règle
        t’envoie un e-mail.
      </p>
      {sansAgent && (
        <p className="avis">
          <span>
            Scan nmap, réseau fouillé, honeypot : Vigie ne peut les voir que depuis l’intérieur de la maison. Ces règles
            attendent un <a href="#/reglages/agents">agent</a>, installé sur une machine Linux qui reste allumée.
          </span>
        </p>
      )}
      {NIVEAUX.map((_, i) => NIVEAUX.length - 1 - i).map((n) => {
        const l = etat.regles.filter((r) => r.niveau === n);
        return (
          l.length > 0 && (
            <section key={n} className="grid gap-2.5">
              <div>
                <h2 className="flex items-center gap-2.5">
                  <Niveau n={n} muet />
                  {NIVEAUX[n].nom}
                </h2>
                <p className="doux petit">{NIVEAUX[n].sens}</p>
              </div>
              <div className="bloc">
                {l.map((r) => {
                  const absent = manque(r.fait, etat);
                  return (
                    <a key={r.id} className={`rang${r.actif ? '' : ' eteinte'}`} href={ouvrir(r.id)}>
                      <span className="corps">
                        {r.nom}
                        <small>
                          {[r.fait === 'tout' ? 'Tous les événements.' : `${FAITS[r.fait].nom}.`, preciser(r, connu)]
                            .filter(Boolean)
                            .join(' ')}
                        </small>
                      </span>
                      {!r.actif ? (
                        <span className="doux petit flex-none">Arrêtée</span>
                      ) : absent ? (
                        <span className="doux petit flex-none max-sm:hidden">{absent}</span>
                      ) : r.mail && r.fait !== 'service' ? (
                        <Mail
                          size={16}
                          strokeWidth={1.75}
                          className="flex-none text-muted-foreground"
                          aria-label="Envoie un e-mail"
                        />
                      ) : null}
                      <ChevronRight size={18} className="flex-none text-muted-foreground" aria-hidden />
                    </a>
                  );
                })}
              </div>
            </section>
          )
        );
      })}
      {!etat.regles.length && (
        <p className="bloc marge">Plus aucune règle : tout est noté dans le journal, et rien n’est signalé.</p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => aller('reglages', 'regle:')}>
          <Plus />
          Nouvelle règle
        </Button>
        <Button
          variant="ghost"
          onClick={() =>
            demander({
              titre: 'Rétablir les règles de départ ?',
              detail: `Les ${DEPART.length} règles fournies avec Vigie reviennent comme au premier jour, même celles que tu as changées ou supprimées. Celles que tu as créées ne bougent pas.`,
              bouton: 'Rétablir',
              faire: () => {
                agir('retablirRegles', {}, { texte: 'Les règles de départ sont revenues.' });
              },
            })
          }
        >
          <RotateCcw />
          Rétablir celles de départ
        </Button>
      </div>
    </>
  );
}

/** Une règle commence par ce qu'elle surveille. Le reste se règle ensuite, sur sa page. */
export function NouvelleRegle({ etat, agir, aller }: PageProps) {
  const creer = async (fait: Fait) => {
    const id = await agir(
      'creerRegle',
      { fait, nom: FAITS[fait].nom },
      { texte: 'La règle est active. Règle-la comme tu veux.' },
    );
    if (id) aller('reglages', `regle:${id}`);
  };
  return (
    <>
      <p className="doux">Que doit-elle surveiller ?</p>
      <div className="bloc">
        {(Object.keys(FAITS) as Fait[]).map((f) => (
          <button key={f} type="button" className="rang" onClick={() => creer(f)}>
            <span className="corps">
              {FAITS[f].nom}
              <small>
                {FAITS[f].quand}
                {manque(f, etat) && ` ${manque(f, etat)}.`}
              </small>
            </span>
            <ChevronRight size={18} className="flex-none text-muted-foreground" aria-hidden />
          </button>
        ))}
      </div>
    </>
  );
}

const jour = new Intl.DateTimeFormat('fr', { day: 'numeric', month: 'long' });
/** Compté sur le journal, relu à chaque changement de la règle. */
function Apercu({ r, nom }: { r: Regle; nom: (id: string) => string }) {
  const { d, relire } = useLire<{ n: number; derniers: { t: number; titre: string }[] }>('regle', { id: r.id }, 60_000),
    cle = JSON.stringify(r);
  useEffect(() => {
    relire();
  }, [cle, relire]);
  if (!d)
    return (
      <p className="doux petit">
        {d === null ? 'Lecture du journal impossible pour le moment.' : 'Lecture du journal…'}
      </p>
    );
  return (
    <div className="bloc">
      <div className="rang">
        <span className="corps">
          {d.n
            ? `Ces 30 derniers jours, elle aurait compté ${d.n} fois.`
            : 'Ces 30 derniers jours, elle n’aurait rien signalé.'}
        </span>
      </div>
      {d.derniers.map((x, i) => (
        <div key={i} className="rang">
          <span className="corps">{nommer(x.titre, nom)}</span>
          <span className="doux petit flex-none">{jour.format(x.t)}</span>
        </div>
      ))}
    </div>
  );
}

export function UneRegle({ r, etat, agir, aller, nom }: PageProps & { r: Regle }) {
  const def = defDe(r.fait),
    absent = manque(r.fait, etat),
    changer = (patch: Partial<Regle>, texte?: string) => {
      agir('modifierRegle', { id: r.id, patch }, texte ? { texte } : undefined);
    };
  const apps = etat.appareils.filter((a) => a.type !== 'internet'),
    existe = (id: string) => apps.some((a) => a.id === id),
    entier = (v: string) => (/^\d{1,6}$/.test(v.trim()) ? Number(v) : NaN);
  const parLieu = (l: typeof apps) =>
    etat.lieux.map((x) => (
      <NativeSelectOptGroup key={x.id} label={x.nom}>
        {l
          .filter((a) => a.lieu === x.id)
          .map((a) => (
            <NativeSelectOption key={a.id} value={a.id}>
              {a.nom}
            </NativeSelectOption>
          ))}
      </NativeSelectOptGroup>
    ));
  const heure = (cle: 'de' | 'a', titre: string) => (
    <NativeSelect
      aria-label={titre}
      value={r[cle]}
      onChange={(e) =>
        changer({ [cle]: Number(e.target.value), fuseau: Intl.DateTimeFormat().resolvedOptions().timeZone })
      }
    >
      {Array.from({ length: 24 }, (_, h) => (
        <NativeSelectOption key={h} value={h}>
          {h} h
        </NativeSelectOption>
      ))}
    </NativeSelect>
  );
  const supprimer = () => {
    aller('reglages', 'regles');
    agir(
      'supprimerRegle',
      { id: r.id },
      {
        texte: `« ${r.nom} » est supprimée.`,
        annuler: () => {
          agir('creerRegle', r, { texte: 'La règle est revenue.' });
        },
      },
    );
  };
  return (
    <>
      {absent && (
        <p className="avis">
          <span>
            {absent === 'Demande un agent' ? (
              <>
                Sans <a href="#/reglages/agents">agent</a> dans la maison, Vigie ne peut pas voir ça.
              </>
            ) : (
              <>
                Vigie ne peut le voir que si la <a href="#/reglages/lieux">box</a> est reliée.
              </>
            )}{' '}
            La règle attend.
          </span>
        </p>
      )}
      {tropLarge(r) && (
        <p className="avis">
          <span>
            Cette règle attend que tu dises quoi suivre : écris un mot dans « Le détail contient ». Le plus simple est
            de partir d’une ligne du <a href="#/journaux/reseau">journal du réseau</a>, bouton « Créer une règle ».
          </span>
        </p>
      )}
      <div className="bloc divide-y divide-border px-4">
        <Reglage titre="Active" actif={r.actif} onChange={(v) => changer({ actif: v })} />
        {r.fait === 'service' ? (
          <p className="petit doux py-3!">
            Pas d’e-mail pour cette règle : un e-mail de Vigie ne contient jamais de résultat d’analyse.
          </p>
        ) : (
          <Reglage
            titre="Envoyer un e-mail"
            detail={etat.courriel ? undefined : 'Il te faut d’abord un compte d’envoi, dans Réglages, « Alertes ».'}
            actif={r.mail}
            onChange={(v) => changer({ mail: v })}
          />
        )}
      </div>
      <section className="grid gap-2.5">
        <h2 id="niveau">Niveau</h2>
        <div className="bloc" role="radiogroup" aria-labelledby="niveau">
          {NIVEAUX.map((x, i) => (
            <label key={x.nom} className="rang choix">
              <input
                type="radio"
                name="niveau"
                className="size-4.5 flex-none accent-primary"
                checked={r.niveau === i}
                onChange={() => changer({ niveau: i as Regle['niveau'] })}
              />
              <span className="corps">
                {x.nom}
                <small>{x.sens}</small>
              </span>
              <Niveau n={i} muet />
            </label>
          ))}
        </div>
      </section>
      <section className="grid gap-2.5">
        <h2>Quand</h2>
        <div className="bloc marge grid gap-4">
          <Etiq nom="Nom de la règle">
            <Saisie valeur={r.nom} maxLength={60} onEcrire={(v) => changer({ nom: v })} />
          </Etiq>
          <Etiq nom="Il se passe quoi">
            <NativeSelect
              className="w-full"
              value={r.fait}
              onChange={(e) => changer({ fait: e.target.value as Fait, seuil: 1 })}
            >
              {(Object.keys(FAITS) as Fait[]).map((f) => (
                <NativeSelectOption key={f} value={f}>
                  {FAITS[f].nom}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <span className="petit">{def.quand}</span>
          </Etiq>
          <Comprendre notions={notionsDuFait(r.fait)} />
          <Etiq nom="Chez qui">
            <NativeSelect className="w-full" value={r.qui} onChange={(e) => changer({ qui: e.target.value })}>
              <NativeSelectOption value="">Tous les appareils</NativeSelectOption>
              <NativeSelectOption value="important">Les appareils importants</NativeSelectOption>
              <NativeSelectOption value="inconnu">Les appareils inconnus</NativeSelectOption>
              {r.qui && !['important', 'inconnu'].includes(r.qui) && !existe(r.qui) && (
                <NativeSelectOption value={r.qui}>Un appareil retiré</NativeSelectOption>
              )}
              {parLieu(apps)}
            </NativeSelect>
          </Etiq>
          <Etiq nom="Le détail contient (facultatif)">
            <Saisie
              valeur={r.contient}
              maxLength={60}
              placeholder={r.fait === 'trame' ? 'wpad, « googlecast »…' : 'nmap, admin, telnet…'}
              onEcrire={(v) => changer({ contient: v })}
            />
          </Etiq>
          <fieldset className="grid gap-1.5 text-[13px] text-muted-foreground">
            <legend className="mb-1.5">À partir de</legend>
            <div className="flex flex-wrap items-center gap-2 text-sm text-foreground">
              <Saisie
                aria-label={def.unite ? `Nombre de ${def.unite}` : 'Nombre de fois'}
                className="w-20"
                inputMode="numeric"
                valeur={String(r.seuil)}
                onEcrire={(v) => changer({ seuil: entier(v) })}
              />
              {def.unite ?? 'fois'}
              {!def.unite && r.seuil > 1 && (
                <>
                  en
                  <Saisie
                    aria-label="Durée en minutes"
                    className="w-20"
                    inputMode="numeric"
                    valeur={String(r.minutes)}
                    onEcrire={(v) => changer({ minutes: entier(v) })}
                  />
                  minutes{!def.ensemble && ', pour le même appareil'}
                </>
              )}
            </div>
          </fieldset>
          <fieldset className="grid gap-1.5 text-[13px] text-muted-foreground">
            <legend className="mb-1.5">Heures</legend>
            <div className="flex flex-wrap items-center gap-2 text-sm text-foreground">
              Entre {heure('de', 'Début')} et {heure('a', 'Fin')}
            </div>
            <span>
              {r.de === r.a
                ? 'Toute la journée.'
                : r.fait === 'nouveau' || r.fait === 'tout'
                  ? 'L’heure d’arrivée d’un téléphone n’est jamais gardée : cette règle ne le verra pas.'
                  : ''}
            </span>
          </fieldset>
        </div>
      </section>
      <section className="grid gap-2.5">
        <h2>Exceptions</h2>
        <div className="bloc">
          {r.sauf.filter(existe).map((id) => (
            <div key={id} className="rang">
              <span className="corps">{nom(id)}</span>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Ne plus excepter ${nom(id)}`}
                onClick={() => changer({ sauf: r.sauf.filter((x) => x !== id) })}
              >
                <X />
              </Button>
            </div>
          ))}
          <div className="rang">
            <NativeSelect
              className="w-full"
              aria-label="Ajouter une exception"
              value=""
              onChange={(e) => e.target.value && changer({ sauf: [...r.sauf, e.target.value] })}
            >
              <NativeSelectOption value="">Ajouter un appareil</NativeSelectOption>
              {parLieu(apps.filter((a) => !r.sauf.includes(a.id)))}
            </NativeSelect>
          </div>
        </div>
        <p className="doux petit">Cette règle ne les regarde pas. L’agent, lui, ne se signale jamais lui-même.</p>
      </section>
      <section className="grid gap-2.5">
        <h2>Avec ces réglages</h2>
        <Apercu r={r} nom={nom} />
      </section>
      <Button variant="ghost" className="-ml-3 self-start act-al" onClick={supprimer}>
        <Trash2 />
        Supprimer cette règle
      </Button>
    </>
  );
}
