'use client';
import {
  Activity,
  Check,
  ChevronDown,
  CircleX,
  Ellipsis,
  FileText,
  Gauge,
  LayoutGrid,
  LogOut,
  Map as Plan,
  Plus,
  Radar,
  ScrollText,
  Settings,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { defDe } from '@/lib/alertes';
import type { EtatComplet } from '@/lib/etat';
import {
  type Appareil,
  calculer,
  derriere,
  duree,
  estPersonnel,
  lienPossible,
  nommer,
  SILENCE,
  type Vue,
} from '@/lib/regles';
import { Carte } from './carte';
import { Feuille } from './feuille';
import { Fiche } from './fiche';
import { FormLieu } from './formulaires';
import { Logo } from './icones';
import { Journaux } from './journaux';
import { Page, type Question, type Toast, useAdresse } from './pages';
import { Niveau } from './regles';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import { Input } from './ui/input';
import { ToggleGroup, ToggleGroupItem } from './ui/toggle-group';

const quand = new Intl.DateTimeFormat('fr', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }),
  leJour = new Intl.DateTimeFormat('fr', { day: 'numeric', month: 'long' });
const pluriel = (n: number, un: string, des: string) => `${n} ${n > 1 ? des : un}`;
const ECRANS = [
  ['carte', 'Carte', Plan],
  ['alertes', 'Alertes', ShieldAlert],
  ['audit', 'Audit', ShieldCheck],
  ['journaux', 'Journaux', ScrollText],
  ['reglages', 'Réglages', Settings],
] as const;
const VUES: [Vue, string][] = [
  ['dependance', 'Dépendance'],
  ['famille', 'Famille'],
  ['piece', 'Pièce'],
  ['box', 'Box'],
];

/** La plus grave des alertes pas encore vues : ce qui se passe, où, et le premier geste. */
function Bandeau({
  e,
  autres,
  etat,
  aller,
  cestVu,
}: {
  e: EtatComplet['alertes']['graves'][number];
  autres: number;
  etat: EtatComplet;
  aller: (page: string, id?: string) => void;
  cestVu: () => void;
}) {
  const a = etat.appareils.find((x) => x.id === e.appareil),
    geste = e.fait && defDe(e.fait).faire?.[0];
  return (
    <section className={`bandeau alerte${e.niveau === 4 ? ' critique' : ''}`} role="alert">
      <ShieldAlert size={26} strokeWidth={1.75} className="flex-none max-sm:hidden" aria-hidden />
      <div className="grid min-w-0 flex-1 gap-1">
        <p className="petit flex flex-wrap items-center gap-x-2.5">
          <Niveau n={e.niveau} />
          <span>
            {etat.lieux.find((l) => l.id === e.lieu)?.nom},{' '}
            {(a && estPersonnel(a) && e.type !== 'Honeypot' ? leJour : quand).format(e.t)}
          </span>
        </p>
        <h2>{nommer(e.titre, (id) => etat.appareils.find((x) => x.id === id)?.nom ?? 'Appareil retiré')}</h2>
        {geste && <p className="petit">{geste}</p>}
      </div>
      <div className="flex flex-wrap gap-1 sm:gap-2">
        <Button onClick={() => aller('alertes', String(e.id))}>Regarder</Button>
        {autres > 0 && (
          <Button variant="ghost" onClick={() => aller('alertes')}>
            {pluriel(autres, 'autre', 'autres')}
          </Button>
        )}
        <Button variant="ghost" onClick={cestVu}>
          {autres > 0 ? 'Tout est vu' : 'C’est vu'}
        </Button>
      </div>
    </section>
  );
}

export function Vigie({ version }: { version: string }) {
  const [etat, setEtat] = useState<EtatComplet | null>(null),
    [horsLigne, setHorsLigne] = useState(false);
  const [lieuChoisi, setLieu] = useState<string | null>(null),
    [vue, setVue] = useState<Vue>('dependance'),
    [sel, setSel] = useState<string | null>(null),
    [sim, setSim] = useState<string | null>(null);
  const [panneau, setPanneau] = useState<'fiche' | 'journaux'>('fiche'),
    [haute, setHaute] = useState(false),
    [cleRanger, setCleRanger] = useState(0);
  const [toast, setToast] = useState<Toast | null>(null),
    [question, setQuestion] = useState<Question | null>(null),
    [formLieu, setFormLieu] = useState(false),
    [voirEtat, setVoirEtat] = useState(false),
    [essai, setEssai] = useState(false);
  const tour = useRef(0),
    { page, id: idPage, aller } = useAdresse();

  const relire = useCallback(async () => {
    const n = tour.current,
      r = await fetch('/api/etat').catch(() => null);
    if (r?.status === 401) {
      location.replace('/connexion');
      return;
    }
    setHorsLigne(!r?.ok);
    if (r?.ok) {
      const e = await r.json();
      if (n === tour.current) setEtat(e);
    } // une action est passée entre-temps : cette réponse est périmée
  }, []);
  useEffect(() => {
    relire();
    const i = setInterval(() => {
        if (!document.hidden) relire();
      }, 10_000),
      v = () => {
        if (!document.hidden) relire();
      };
    document.addEventListener('visibilitychange', v);
    return () => {
      clearInterval(i);
      document.removeEventListener('visibilitychange', v);
    };
  }, [relire]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 7000);
    return () => clearTimeout(t);
  }, [toast]);

  const agir = useCallback(
    async (action: string, d: Record<string, unknown>, message?: Toast): Promise<string | null | false> => {
      tour.current++;
      const r = await fetch('/api/action', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, ...d }),
      }).catch(() => null);
      const c = await r?.json().catch(() => null);
      tour.current++;
      if (r?.status === 401) {
        location.replace('/connexion');
        return false;
      }
      if (!r?.ok) {
        setToast({ texte: c?.erreur ?? 'Vigie ne répond pas. Rien n’a été enregistré.', erreur: true });
        relire();
        return false;
      }
      setEtat(c.etat);
      setHorsLigne(false);
      if (message) setToast(message);
      return c.cree;
    },
    [relire],
  );

  const lieu = etat?.lieux.find((l) => l.id === lieuChoisi) ?? etat?.lieux[0];
  // React Flow compare par référence : un nouveau tableau seulement si le contenu change.
  const brutCle = JSON.stringify(etat?.appareils.filter((a) => a.lieu === lieu?.id) ?? []);
  const brut = useMemo(() => JSON.parse(brutCle) as EtatComplet['appareils'], [brutCle]);
  const brancheCle = JSON.stringify(lieu?.branche ?? null),
    branche = useMemo(() => JSON.parse(brancheCle) as EtatComplet['lieux'][number]['branche'], [brancheCle]);
  const gris = !!lieu && !lieu.joignable,
    simId = gris ? null : sim;
  const apps = useMemo(() => calculer(brut, simId), [brut, simId]);
  const nom = (id: string | null) => brut.find((a) => a.id === id)?.nom ?? '';

  // Affiche tout de suite, enregistre ensuite. Un refus du serveur remet l'état réel.
  const modifier = useCallback(
    (id: string, patch: Partial<Appareil>, message?: string) => {
      const avant = brut.find((a) => a.id === id);
      if (!avant) return;
      setEtat((e) => e && { ...e, appareils: e.appareils.map((a) => (a.id === id ? { ...a, ...patch } : a)) });
      const retour = Object.fromEntries(Object.keys(patch).map((k) => [k, avant[k as keyof Appareil]]));
      agir(
        'modifier',
        { id, patch },
        message
          ? {
              texte: message,
              annuler: () => {
                setToast(null);
                agir('modifier', { id, patch: retour });
              },
            }
          : undefined,
      );
    },
    [brut, agir],
  );
  const lier = (enfant: string, parent: string | null) => {
    if (parent && !lienPossible(brut, enfant, parent)) {
      setToast({
        texte:
          brut.find((a) => a.id === enfant)?.type === 'internet'
            ? 'Internet ne dépend de rien ici.'
            : `Impossible : « ${nom(parent)} » dépend déjà de « ${nom(enfant)} ». Ça ferait une boucle.`,
      });
      return;
    }
    modifier(
      enfant,
      { parent },
      parent
        ? `« ${nom(enfant)} » dépend maintenant de « ${nom(parent)} ».`
        : `« ${nom(enfant)} » ne dépend plus de rien.`,
    );
  };
  const choisir = (id: string | null) => {
    setSel(id);
    if (id === null) setHaute(false);
  };

  if (!etat)
    return (
      <main className="grid min-h-dvh place-items-center text-muted-foreground" role="status">
        {horsLigne ? 'Vigie ne répond pas. Nouvel essai dans quelques secondes.' : 'Chargement…'}
      </main>
    );
  if (!lieu)
    return (
      <main className="grid min-h-dvh place-items-center p-5">
        <div className="grid w-full max-w-sm gap-5">
          <div className="flex items-center gap-2.5 text-xl font-bold tracking-tight">
            <Logo />
            Vigie
          </div>
          <p className="text-muted-foreground">
            Ajoute la première maison à surveiller. Vigie cherche ensuite les appareils toute seule.
          </p>
          <FormLieu
            bouton="Ajouter ce lieu"
            onValider={async (d) => {
              const id = await agir('creerLieu', d);
              if (id) setLieu(id);
            }}
          />
        </div>
      </main>
    );

  const a = apps.find((x) => x.id === sel),
    surJournaux = panneau === 'journaux',
    ouvert = !!a || surJournaux;
  const muette = etat.maintenant - etat.collecteurVu > SILENCE;
  const pannes = apps.filter((x) => x.etat === 'panne'),
    touches = apps.filter((x) => x.etat === 'touche').length,
    neufs = apps.filter((x) => x.nouveau).length,
    nbSim = simId ? derriere(brut, simId).length : 0;
  // Une alerte élevée ou critique reste en haut de la carte jusqu'à « C'est vu », pour tous les lieux et sur tous les appareils.
  const { graves, nouvelles } = etat.alertes,
    grave = graves[0],
    ici = graves.find((e) => e.lieu === lieu.id);
  const cestVu = () => {
    const ids = graves.map((e) => e.id);
    agir(
      'suivreAlertes',
      { ids, statut: 'vue' },
      {
        texte: ids.length > 1 ? 'Vues. Elles restent dans Alertes.' : 'Vue. Elle reste dans Alertes.',
        annuler: () => {
          agir('suivreAlertes', { ids, statut: 'nouvelle' }, { texte: 'Annulé.' });
        },
      },
    );
  };
  // Une fenêtre ouverte floute tout ce qu'elle recouvre : l'erreur s'affiche dedans.
  const erreurForm =
    (formLieu || (question && 'motDePasse' in question)) && toast?.erreur ? (
      <p role="alert" className="text-sm act-al">
        {toast.texte}
      </p>
    ) : null;
  const attente = !lieu.vuA && !lieu.inventorie,
    parAgent = lieu.acces === 'agent';
  const phrase = horsLigne
    ? 'Vigie ne répond plus.'
    : muette
      ? 'La surveillance est arrêtée.'
      : attente
        ? 'En attente du premier signe.'
        : gris
          ? `Lieu injoignable depuis le ${quand.format(lieu.vuA!)}.`
          : simId
            ? `Et si « ${nom(simId)} » tombait ?`
            : pannes.length
              ? `En panne : ${pannes.map((x) => x.nom).join(', ')}.`
              : ici
                ? ici.niveau === 4
                  ? 'Alerte critique.'
                  : 'Une alerte à regarder.'
                : `Tout va bien${grave ? ' ici' : ''}.${neufs ? ` ${neufs > 1 ? `${neufs} appareils` : 'Un appareil'} à reconnaître.` : ''}`;
  const ilYa = (t: number) => (etat.maintenant - t < 60_000 ? 'à l’instant' : `il y a ${duree(etat.maintenant - t)}`);
  // Un maillon n'est jugé que si le précédent marche : sinon on n'en sait rien.
  const maillons: { nom: string; ou: string; ok: boolean | null; detail: string }[] = [
    {
      nom: 'Application',
      ou: 'Ce que tu regardes, sur ton serveur',
      ok: !horsLigne,
      detail: horsLigne ? 'Ne répond pas' : 'En marche',
    },
    {
      nom: 'Surveillance',
      ou: 'Vérifie la maison chaque minute, depuis ton serveur',
      ok: horsLigne ? null : !muette,
      detail: horsLigne
        ? 'Inconnu'
        : !etat.collecteurVu
          ? 'Jamais démarrée'
          : `${muette ? 'Arrêtée, dernier tour' : 'En marche, dernier tour'} ${ilYa(etat.collecteurVu)}`,
    },
    {
      nom: 'Lien avec la maison',
      ou: `${parAgent ? 'Agent, box' : 'Box'} et Internet sur place`,
      ok: horsLigne || muette || attente ? null : !gris,
      detail:
        horsLigne || muette
          ? 'Inconnu'
          : attente
            ? 'En attente du premier signe'
            : `${gris ? 'Coupé, dernière réponse' : 'En marche, dernière réponse'} ${ilYa(lieu.vuA ?? etat.maintenant)}`,
    },
  ];
  const arret = maillons.some((m) => m.ok === false),
    marche = horsLigne || muette ? 'Arrêtée' : arret ? 'Lien coupé' : attente ? 'En attente' : 'En marche';
  const sousPhrase = horsLigne
    ? 'Ce que tu vois date de la dernière réponse.'
    : muette
      ? 'Le collecteur ne tourne plus : ce que tu vois est ancien.'
      : attente
        ? parAgent
          ? etat.agents.some((x) => x.lieu === lieu.id)
            ? 'L’agent est relié. Ses premiers appareils arrivent.'
            : 'Il faut d’abord installer l’agent dans la maison : Réglages, Agents.'
          : 'Vigie cherche la maison. Si elle passe par un VPN, le relais sur place doit être allumé.'
        : gris
          ? `${parAgent ? 'Machine de l’agent' : 'Relais VPN'}, box ou Internet : Vigie ne peut pas trancher. La carte montre le dernier état connu.`
          : `${pluriel(brut.length - 1, 'appareil', 'appareils')}${touches && !simId ? `, ${pluriel(touches, 'touché', 'touchés')} par la panne` : ''}. ${!lieu.inventorie ? 'Premier inventaire en cours…' : `Vérifié ${ilYa(lieu.vuA ?? etat.maintenant)}.`}`;

  return (
    <div className="vg plein">
      <header className={`barre${page === 'carte' ? '' : ' flotte'}`}>
        <span className="marque">
          <Logo />
          <span>Vigie</span>
        </span>
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" className="min-w-0 shrink" />}>
            <span className="truncate">{lieu.nom}</span>
            <ChevronDown />
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-72 rounded-2xl p-1.5">
            {etat.lieux.map((l) => (
              <DropdownMenuItem
                key={l.id}
                onClick={() => {
                  setLieu(l.id);
                  setSel(null);
                  setSim(null);
                }}
              >
                <span className="min-w-0 flex-1 truncate">
                  {l.nom}
                  <small className="block text-[13px] text-muted-foreground">
                    {l.joignable ? l.plage : 'Injoignable'}
                  </small>
                </span>
                {l.id === lieu.id && <Check />}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => setFormLieu(true)}>
              <Plus />
              Ajouter un lieu
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={async () => {
                await fetch('/api/connexion', { method: 'DELETE' });
                location.replace('/connexion');
              }}
            >
              <LogOut />
              Se déconnecter<small className="ml-auto text-xs text-muted-foreground">{version}</small>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <nav className="nav" aria-label="Écrans">
          {ECRANS.map(([p, n, I]) => (
            <a
              key={p}
              href={p === 'carte' ? '#/' : `#/${p}`}
              className={p === page ? 'ici' : ''}
              aria-current={p === page ? 'page' : undefined}
              aria-label={p === 'alertes' && nouvelles ? `${n}, ${pluriel(nouvelles, 'nouvelle', 'nouvelles')}` : n}
            >
              <I size={18} strokeWidth={1.75} aria-hidden />
              <span className="court">{n}</span>
              {p === 'alertes' && nouvelles > 0 && (
                <b className={`nav-n${graves.length ? ' al' : ''}`} aria-hidden>
                  {nouvelles > 99 ? '99+' : nouvelles}
                </b>
              )}
            </a>
          ))}
        </nav>
        <Button
          variant="ghost"
          className={`${arret ? 'act-al' : ''}`}
          onClick={() => setVoirEtat(true)}
          aria-label={`Surveillance : ${marche}. Voir le détail`}
        >
          {arret ? <CircleX /> : <Activity />}
          <span className="court">{marche}</span>
        </Button>
      </header>

      {/* La clé redonne un conteneur neuf à chaque page : sinon elle s'ouvrirait à la hauteur de la précédente. */}
      {page !== 'carte' && (
        <div key={`${page}/${idPage}`} className="defile-page">
          <Page
            page={page}
            etat={etat}
            lieu={lieu}
            id={idPage}
            version={version}
            muette={muette}
            nom={(id) => etat.appareils.find((x) => x.id === id)?.nom ?? 'Appareil retiré'}
            agir={agir}
            aller={aller}
            demander={setQuestion}
            relire={relire}
            choisirLieu={(id) => {
              setLieu(id);
              setSel(null);
              setSim(null);
            }}
            montrer={(id) => {
              const x = etat.appareils.find((y) => y.id === id);
              if (!x) return;
              setLieu(x.lieu);
              setSim(null);
              setSel(id);
              setPanneau('fiche');
              aller('carte');
            }}
          />
        </div>
      )}
      {page === 'carte' && (
        <>
          <div className="phrase" role="status">
            <div className="grid min-w-0 gap-1">
              <h1>{phrase}</h1>
              <p className="doux petit">{sousPhrase}</p>
              {etat.courriel?.erreur && (
                <p className="petit act-al">Les e-mails d’alerte ne partent pas. {etat.courriel.erreur}</p>
              )}
            </div>
            {!attente && (
              <div className="actions">
                <Button variant="outline" aria-label="Tester la connexion" onClick={() => aller('connexion')}>
                  <Gauge />
                  <span className="court">Tester la connexion</span>
                </Button>
                <Button variant="outline" aria-label="Scanner le réseau" onClick={() => aller('scan')}>
                  <Radar />
                  <span className="court">Scanner</span>
                </Button>
                <Button variant="outline" aria-label="Rapport" onClick={() => aller('rapport')}>
                  <FileText />
                  <span className="court">Rapport</span>
                </Button>
              </div>
            )}
            {!attente && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      variant="outline"
                      size="icon"
                      className="actions-menu"
                      aria-label="Tester, scanner, rapport"
                    />
                  }
                >
                  <Ellipsis />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-60 rounded-2xl p-1.5">
                  <DropdownMenuItem onClick={() => aller('connexion')}>
                    <Gauge />
                    Tester la connexion
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => aller('scan')}>
                    <Radar />
                    Scanner le réseau
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => aller('rapport')}>
                    <FileText />
                    Rapport
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>

          {grave && !simId && (
            <Bandeau e={grave} autres={graves.length - 1} etat={etat} aller={aller} cestVu={cestVu} />
          )}
          {simId && (
            <div className="bandeau" role="status">
              <p>
                <b>Simulation.</b>{' '}
                {nbSim
                  ? `Si « ${nom(simId)} » tombe, ${pluriel(nbSim, 'appareil s’arrête', 'appareils s’arrêtent')} avec. Une seule cause.`
                  : `Si « ${nom(simId)} » tombe, rien d’autre ne s’arrête.`}{' '}
                Rien n’est coupé, enregistré ni envoyé.
              </p>
              <Button onClick={() => setSim(null)}>Terminer</Button>
            </div>
          )}

          <div className="scene">
            <main className="toile" aria-label="Carte du réseau">
              <Carte
                apps={apps}
                branche={branche}
                vue={vue}
                selection={sel}
                lieu={lieu.id}
                cleRanger={cleRanger}
                gris={gris}
                onChoisir={choisir}
                onLier={lier}
                onDetacher={(id) => lier(id, null)}
                peutLier={(e, p) => lienPossible(brut, e, p)}
                onDeplacer={(id, p) =>
                  modifier(id, { positions: { ...brut.find((x) => x.id === id)?.positions, [vue]: p } })
                }
              />
              <div className="outils">
                <ToggleGroup
                  aria-label="Vue de la carte"
                  value={[vue]}
                  onValueChange={(v) => {
                    if (v[0]) setVue(v[0] as Vue);
                  }}
                  className="verre rounded-[13px] border bg-muted p-[3px]"
                  spacing={0.5}
                >
                  {VUES.map(([id, n]) => (
                    <ToggleGroupItem key={id} value={id} className="max-sm:px-2 max-sm:text-[13px]">
                      {n}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
                <div className="flex gap-2">
                  {!ouvert && (
                    <Button
                      variant="outline"
                      aria-label="Journaux"
                      className="verre max-sm:hidden"
                      onClick={() => setPanneau('journaux')}
                    >
                      <ScrollText />
                      <span className="court">Journaux</span>
                    </Button>
                  )}
                  {vue !== 'box' && (
                    <Button
                      variant="outline"
                      aria-label="Ranger la carte"
                      className="verre max-sm:hidden"
                      onClick={() => {
                        const places = brut.filter((x) => x.positions[vue]);
                        agir(
                          'ranger',
                          { lieu: lieu.id, vue },
                          places.length
                            ? {
                                texte: 'Carte rangée.',
                                annuler: async () => {
                                  setToast(null);
                                  for (const x of places)
                                    await agir('modifier', { id: x.id, patch: { positions: x.positions } });
                                },
                              }
                            : undefined,
                        ).then(() => setCleRanger((k) => k + 1));
                      }}
                    >
                      <LayoutGrid />
                      <span className="court">Ranger</span>
                    </Button>
                  )}
                  {!gris && (
                    <Button
                      variant="outline"
                      aria-label="Ajouter un appareil"
                      className="verre"
                      onClick={async () => {
                        const id = await agir(
                          'ajouter',
                          { lieu: lieu.id, nom: 'Nouvel appareil' },
                          { texte: 'Appareil ajouté. Donne-lui un nom et son adresse IP.' },
                        );
                        if (id) {
                          setPanneau('fiche');
                          setSel(id);
                        }
                      }}
                    >
                      <Plus />
                      <span className="court">Appareil</span>
                    </Button>
                  )}
                </div>
              </div>
              {vue === 'box' && !branche && (
                <div className="carte-mot verre" role="status">
                  <p>
                    {lieu.acces === 'agent'
                      ? 'Pour lire la box, Vigie doit la joindre directement. Ce lieu passe par un agent.'
                      : !lieu.livebox || lieu.livebox.etat === 'arret'
                        ? 'Relie la box pour voir ce qui passe par le Wi-Fi, le câble, le téléphone ou l’USB.'
                        : !lieu.livebox.branche
                          ? 'La lecture des branchements est coupée.'
                          : lieu.livebox.erreur || 'Vigie attend la réponse de la box.'}
                  </p>
                  {lieu.acces !== 'agent' && (
                    <Button onClick={() => aller('reglages', `box:${lieu.id}`)}>
                      {!lieu.livebox || lieu.livebox.etat === 'arret' ? 'Relier la box' : 'Voir la box'}
                    </Button>
                  )}
                </div>
              )}
            </main>

            <Feuille
              ouvert={ouvert}
              haute={haute}
              cle={`${surJournaux}${sel}`}
              onHaute={setHaute}
              onFermer={() => {
                choisir(null);
                setPanneau('fiche');
              }}
              entete={
                <div className="flex items-center justify-between gap-2">
                  <ToggleGroup
                    aria-label="Contenu du panneau"
                    value={[surJournaux || !a ? 'journaux' : 'fiche']}
                    onValueChange={(v) => {
                      if (v[0]) setPanneau(v[0] as 'fiche' | 'journaux');
                    }}
                    className="rounded-[13px] border bg-muted p-[3px]"
                    spacing={0.5}
                  >
                    <ToggleGroupItem value="fiche" disabled={!a}>
                      Fiche
                    </ToggleGroupItem>
                    <ToggleGroupItem value="journaux">Journaux</ToggleGroupItem>
                  </ToggleGroup>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="-mr-2 rounded-full"
                    aria-label="Fermer le panneau"
                    onClick={() => {
                      choisir(null);
                      setPanneau('fiche');
                    }}
                  >
                    <X />
                  </Button>
                </div>
              }
            >
              {surJournaux || !a ? (
                <Journaux
                  evts={etat.evenements.filter((e) => e.lieu === lieu.id)}
                  apps={apps}
                  choisi={a}
                  onChoisir={choisir}
                  onTout={() => aller('journaux')}
                  onAlerte={(id) => aller('alertes', String(id))}
                />
              ) : (
                <Fiche
                  key={a.id}
                  a={a}
                  latences={etat.latences[a.id]}
                  volumes={etat.volumes[a.id]}
                  livebox={lieu.livebox}
                  relais={lieu.acces === 'relais'}
                  onRelier={() => aller('reglages', `box:${lieu.id}`)}
                  onAnalyser={() => aller('analyse', a.id)}
                  maintenant={etat.maintenant}
                  apps={apps}
                  gris={gris}
                  simulation={!!simId}
                  onModifier={(p, m) => modifier(a.id, p, m)}
                  onLier={(p) => lier(a.id, p)}
                  onSimuler={() => {
                    setSim(a.id);
                    choisir(null);
                  }}
                  onFusionner={(avec) =>
                    setQuestion({
                      titre: `Même appareil que « ${nom(avec)} » ?`,
                      detail: `« ${nom(avec)} » garde son nom, ses réglages et son journal, et prend l’adresse de « ${a.nom} ». La fiche « ${a.nom} » disparaît.`,
                      bouton: 'Réunir',
                      faire: () => {
                        agir('fusionner', { id: a.id, avec }, { texte: 'C’est noté : même appareil.' }).then((r) => {
                          if (r !== false) setSel(avec);
                        });
                      },
                    })
                  }
                  onRetirer={() =>
                    setQuestion({
                      titre: `Retirer « ${a.nom} » ?`,
                      detail:
                        'Sa fiche et son journal seront effacés. S’il est encore sur le réseau, il reviendra comme « Nouveau ».',
                      bouton: 'Retirer',
                      faire: () => {
                        agir('retirer', { id: a.id }, { texte: `« ${a.nom} » est retiré.` });
                        choisir(null);
                      },
                    })
                  }
                />
              )}
            </Feuille>
          </div>
        </>
      )}

      {toast && !erreurForm && (
        <div className="toast" role="status">
          <span>{toast.texte}</span>
          {toast.annuler && (
            <button type="button" onClick={toast.annuler}>
              Annuler
            </button>
          )}
          <button type="button" onClick={() => setToast(null)} aria-label="Fermer le message">
            OK
          </button>
        </div>
      )}

      <Dialog
        open={!!question}
        onOpenChange={(o) => {
          if (!o) setQuestion(null);
        }}
      >
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{question?.titre}</DialogTitle>
            <DialogDescription>{question?.detail}</DialogDescription>
          </DialogHeader>
          {question && 'motDePasse' in question ? (
            <form
              className="grid gap-4"
              onSubmit={async (e) => {
                e.preventDefault();
                const champ = e.currentTarget.elements.namedItem('motDePasse') as HTMLInputElement;
                setEssai(true);
                const r = await question.motDePasse(champ.value);
                setEssai(false);
                if (r === false) champ.select();
                else setQuestion(null);
              }}
            >
              <label className="grid gap-1.5 text-[13px] text-muted-foreground">
                Mot de passe de Vigie
                <Input
                  name="motDePasse"
                  type="password"
                  required
                  autoFocus
                  autoComplete="current-password"
                  maxLength={200}
                />
              </label>
              {toast?.erreur && (
                <p role="alert" className="text-sm act-al">
                  {toast.texte}
                </p>
              )}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setQuestion(null)}>
                  Pas maintenant
                </Button>
                <Button type="submit" disabled={essai}>
                  {question.bouton}
                </Button>
              </DialogFooter>
            </form>
          ) : (
            <DialogFooter>
              <Button variant="outline" onClick={() => setQuestion(null)}>
                Garder
              </Button>
              <Button
                onClick={() => {
                  question?.faire();
                  setQuestion(null);
                }}
              >
                {question?.bouton}
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={formLieu} onOpenChange={setFormLieu}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Ajouter un lieu</DialogTitle>
          </DialogHeader>
          {erreurForm}
          <FormLieu
            bouton="Ajouter ce lieu"
            onValider={async (d) => {
              const id = await agir('creerLieu', d);
              if (id) {
                setLieu(id);
                setSel(null);
                setFormLieu(false);
                aller(d.acces === 'agent' ? 'agent' : 'carte');
              }
            }}
          />
        </DialogContent>
      </Dialog>
      <Dialog open={voirEtat} onOpenChange={setVoirEtat}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>État de la surveillance</DialogTitle>
            <DialogDescription>
              {horsLigne || muette
                ? 'Un maillon est arrêté : rien n’est vérifié en ce moment.'
                : arret
                  ? 'Vigie tourne, mais la maison ne répond plus.'
                  : attente
                    ? 'Vigie attend la première réponse de la maison.'
                    : 'Tout est en marche.'}
            </DialogDescription>
          </DialogHeader>
          <ul className="grid gap-3">
            {maillons.map((m) => (
              <li key={m.nom} className="grid gap-0.5">
                <span className="font-medium">{m.nom}</span>
                <span className={`text-sm${m.ok === false ? ' act-al' : ''}`}>{m.detail}</span>
                <span className="text-[13px] text-muted-foreground">{m.ou}</span>
              </li>
            ))}
          </ul>
          <p className="text-[13px] text-muted-foreground">
            Un arrêt de la surveillance de plus de 5 minutes est noté dans le journal au redémarrage.
          </p>
        </DialogContent>
      </Dialog>
    </div>
  );
}
