'use client';
import { ChevronRight, Plus, Search, X } from 'lucide-react';
// Le journal du réseau : ce que les objets envoient à toute la maison. #/journaux/reseau, ou #/journaux/reseau:<id d'un appareil> pour arriver filtré.
import { useEffect, useState } from 'react';
import { PROTOCOLES, type Proto } from '@/lib/protocoles';
import { estPersonnel } from '@/lib/regles';
import type { LigneReseau, PageReseau } from '@/lib/trames';
import { type PageProps, useLire } from './pages';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from './ui/native-select';
import { ToggleGroup, ToggleGroupItem } from './ui/toggle-group';

const heure = new Intl.DateTimeFormat('fr', { hour: '2-digit', minute: '2-digit' }),
  jour = new Intl.DateTimeFormat('fr', { weekday: 'long', day: 'numeric', month: 'long' }),
  nombre = new Intl.NumberFormat('fr');
const nomJour = (t: number) => {
  const j = new Date(t).toDateString(),
    hier = new Date();
  hier.setDate(hier.getDate() - 1);
  return j === new Date().toDateString() ? 'Aujourd’hui' : j === hier.toDateString() ? 'Hier' : jour.format(t);
};
export const VueJournal = ({ vue, aller }: { vue: 'evenements' | 'reseau'; aller: PageProps['aller'] }) => (
  <ToggleGroup
    aria-label="Journal affiché"
    value={[vue]}
    onValueChange={(v) => {
      if (v[0] && v[0] !== vue) aller('journaux', v[0] === 'reseau' ? 'reseau' : undefined);
    }}
    className="rounded-[13px] border bg-muted p-[3px]"
    spacing={0.5}
  >
    <ToggleGroupItem value="evenements">Événements</ToggleGroupItem>
    <ToggleGroupItem value="reseau">Réseau</ToggleGroupItem>
  </ToggleGroup>
);

export function PageReseauJournal({ etat, id, nom, agir, aller, montrer }: PageProps) {
  const demande = id.slice(7),
    [f, setF] = useState({
      lieu: '',
      appareil: etat.appareils.some((a) => a.id === demande) ? demande : '',
      proto: '',
      q: '',
    }),
    [q, setQ] = useState(''),
    [n, setN] = useState(200),
    [ouvert, setOuvert] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => setF((x) => (x.q === q.trim() ? x : { ...x, q: q.trim() })), 250);
    return () => clearTimeout(t);
  }, [q]);
  const { d } = useLire<PageReseau>('reseau', { ...f, n: String(n) });
  const parId = new Map(etat.appareils.map((a) => [a.id, a])),
    choisi = parId.get(f.appareil),
    maj = (p: Partial<typeof f>) => {
      setF((x) => ({ ...x, ...p }));
      setN(200);
    };
  const filtre = Object.values(f).some(Boolean),
    lignes = d?.lignes ?? [],
    jours = Map.groupBy(lignes, (l) => nomJour(l.fin));
  const objets = etat.appareils.filter(
    (a) => a.type !== 'internet' && !estPersonnel(a) && (!f.lieu || a.lieu === f.lieu),
  );
  const suivre = async (l: LigneReseau) => {
    const cree = await agir(
      'creerRegle',
      {
        fait: 'trame',
        nom: `${PROTOCOLES[l.proto].nom} suivi`,
        contient: l.cherche,
        qui: l.appareil ?? '',
        niveau: 2,
        mail: false,
      },
      { texte: 'La règle est active. Choisis son niveau.' },
    );
    if (cree) aller('reglages', `regle:${cree}`);
  };
  const ecoute = etat.agents.some((a) => a.journal);
  return (
    <main className="page">
      <div className="tete">
        <div>
          <h1>Journaux</h1>
          <p className="doux petit">
            Ce que les objets envoient à toute la maison, gardé 30 jours. Jamais les téléphones ni les ordinateurs.
          </p>
        </div>
        <VueJournal vue="reseau" aller={aller} />
      </div>
      {!ecoute && (
        <p className="avis">
          <span>
            {etat.agents.length ? (
              <>
                Ton agent est trop ancien pour envoyer ce journal. Mets-le à jour dans{' '}
                <a href="#/reglages/agents">Réglages, « Agents »</a>.
              </>
            ) : (
              <>
                Ces messages ne sortent pas de la maison : il faut un <a href="#/reglages/agents">agent</a> sur place,
                sur une machine Linux qui reste allumée.
              </>
            )}
          </span>
        </p>
      )}
      {(ecoute || lignes.length > 0 || filtre) && (
        <div className="grid gap-2.5">
          <div className="relative">
            <Search size={18} className="pointer-events-none absolute left-3 top-3 text-muted-foreground" aria-hidden />
            <Input
              type="search"
              aria-label="Chercher dans le journal du réseau"
              placeholder="Chercher un objet, une adresse, un service…"
              maxLength={200}
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setN(200);
              }}
              className="pl-10"
            />
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <NativeSelect
              className="w-full max-sm:col-span-2"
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
              aria-label="Objet"
              value={f.appareil}
              onChange={(e) => maj({ appareil: e.target.value })}
            >
              <NativeSelectOption value="">Tous les objets</NativeSelectOption>
              {etat.lieux
                .filter((l) => !f.lieu || l.id === f.lieu)
                .map((l) => (
                  <NativeSelectOptGroup key={l.id} label={l.nom}>
                    {objets
                      .filter((a) => a.lieu === l.id)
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
              aria-label="Protocole"
              value={f.proto}
              onChange={(e) => maj({ proto: e.target.value })}
            >
              <NativeSelectOption value="">Tous les protocoles</NativeSelectOption>
              {(Object.keys(PROTOCOLES) as Proto[]).map((p) => (
                <NativeSelectOption key={p} value={p}>
                  {PROTOCOLES[p].nom}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
        </div>
      )}
      {choisi && estPersonnel(choisi) ? (
        <p className="avis">Appareil personnel : Vigie ne garde aucun de ses messages.</p>
      ) : d === null ? (
        <p className="avis al" role="alert">
          Vigie ne peut pas lire ce journal. Nouvel essai dans quelques secondes.
        </p>
      ) : (
        !lignes.length &&
        (d === undefined ? (
          <p className="doux petit" role="status">
            Lecture du journal…
          </p>
        ) : (
          (filtre || ecoute) && (
            <div className="bloc marge grid justify-items-start gap-3">
              <p>
                {filtre
                  ? 'Rien ne correspond à ces filtres.'
                  : 'Rien pour le moment. Les premières lignes arrivent dans la minute.'}
              </p>
              {filtre && (
                <Button
                  variant="outline"
                  onClick={() => {
                    maj({ lieu: '', appareil: '', proto: '', q: '' });
                    setQ('');
                  }}
                >
                  <X />
                  Tout afficher
                </Button>
              )}
            </div>
          )
        ))
      )}
      {[...jours].map(([j, l]) => (
        <section key={j} className="grid gap-2.5">
          <h2 className="first-letter:uppercase">{j}</h2>
          <ul className="bloc">
            {l.map((x) => {
              const a = x.appareil ? parId.get(x.appareil) : undefined,
                deplie = ouvert === x.id,
                p = PROTOCOLES[x.proto];
              return (
                <li key={x.id}>
                  <div className="rang">
                    <span className="mono doux w-[42px] flex-none">{heure.format(x.fin)}</span>
                    <div className="corps">
                      {a ? (
                        <button
                          type="button"
                          className="jl-nom"
                          onClick={() => montrer(a.id)}
                          title="Montrer sur la carte"
                        >
                          {nom(a.id)}
                        </button>
                      ) : (
                        <b className="font-semibold">Appareil inconnu</b>
                      )}{' '}
                      {x.texte.replaceAll('« ', '«\u00a0').replaceAll(' »', '\u00a0»')}
                      <small>
                        {p.nom}
                        {etat.lieux.length > 1 && `, ${etat.lieux.find((y) => y.id === x.lieu)?.nom ?? 'lieu retiré'}`}
                        {x.fois > 1 &&
                          `, ${nombre.format(x.fois)} fois${x.fin - x.debut >= 60_000 ? ` depuis ${heure.format(x.debut)}` : ''}`}
                      </small>
                    </div>
                    <button
                      type="button"
                      className={`jl-chev grid min-h-11 place-items-center${deplie ? ' ouvert' : ''}`}
                      onClick={() => setOuvert(deplie ? 0 : x.id)}
                      aria-expanded={deplie}
                      aria-label={`Détail : ${a ? nom(a.id) : 'appareil inconnu'} ${x.texte}`}
                    >
                      <ChevronRight size={18} className="ic" aria-hidden />
                    </button>
                  </div>
                  {deplie && (
                    <div className="grid justify-items-start gap-3 px-4 pb-4 sm:pl-[71px]">
                      <p className="petit">{p.role}</p>
                      <pre className="mono doux whitespace-pre-wrap wrap-anywhere">{`origine : ${x.ip || 'adresse IP cachée'}\nadresse MAC : ${x.mac}`}</pre>
                      <Button variant="outline" onClick={() => suivre(x)}>
                        <Plus />
                        Créer une règle
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {d?.encore &&
        (n < 2000 ? (
          <Button variant="outline" className="self-start" onClick={() => setN(n + 200)}>
            Voir plus
          </Button>
        ) : (
          <p className="doux petit">
            Seules les 2 000 dernières lignes sont affichées. Filtre pour remonter plus loin.
          </p>
        ))}
    </main>
  );
}
