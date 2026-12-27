'use client';
import { ChevronRight, CircleCheck, Copy, Plus, Radar, ShieldAlert, ShieldCheck } from 'lucide-react';
// Installer un agent, le régler, et lire un contact avec le honeypot.
import { useEffect, useRef, useState } from 'react';
import { estOuverte } from '@/lib/alertes';
import type { EtatComplet } from '@/lib/etat';
import { duree, type Evenement, estPersonnel, nommer } from '@/lib/regles';
import { Reglage } from './fiche';
import type { PageProps } from './pages';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { NativeSelect, NativeSelectOption } from './ui/native-select';
import { ToggleGroup, ToggleGroupItem } from './ui/toggle-group';

const DUREE_CODE = 15 * 60_000,
  CLE_ADRESSE = 'vigie-porte',
  ETIQ = 'grid gap-1.5 text-[13px] text-muted-foreground';
const SYSTEMES = [
  ['linux', 'Linux', 'Le meilleur choix, si la machine reste toujours allumée. Un vieil ordinateur convient.'],
  ['mac', 'Mac', 'Pas encore. Un Mac s’endort, et macOS se méfie d’un programme non signé.'],
  ['windows', 'Windows', 'Pas encore. Un PC s’éteint le soir, et Windows se méfie d’un programme non signé.'],
  ['tele', 'Télé', 'Pas encore. Il faut une app à part, et la veille de la télé peut la couper.'],
] as const;

/** Marche aussi en HTTP : sans accès au presse-papiers, le texte est sélectionné puis copié à l'ancienne. false : il reste sélectionné, à copier à la main. */
export async function copier(texte: string, zone: HTMLElement | null): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(texte);
    return true;
  } catch {
    /* page sans HTTPS, ou refus du navigateur */
  }
  if (!zone) return false;
  getSelection()?.selectAllChildren(zone);
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  }
}
/** Par défaut, le même chemin que l'interface : https si elle est en https. */
const lireAdresse = () => {
  const ici = `${location.protocol}//${location.hostname}:3481`;
  try {
    return localStorage.getItem(CLE_ADRESSE) || ici;
  } catch {
    return ici;
  }
};

/** Le tutoriel : #/agent */
export function PageAgent({ etat, lieu, agir, aller, relire, choisirLieu }: PageProps) {
  const [sys, setSys] = useState<string>('linux'),
    [adresse, setAdresse] = useState(lireAdresse),
    [code, setCode] = useState<{ lieu: string; valeur: string; fin: number; avant: string[] } | null>(null);
  const [t, setT] = useState(() => Date.now()),
    [copie, setCopie] = useState<'' | 'oui' | 'main'>(''),
    [envoi, setEnvoi] = useState(false),
    [refuse, setRefuse] = useState(false),
    zone = useRef<HTMLElement>(null);
  const ici = code?.lieu === lieu.id ? code : null,
    connecte = ici && etat.agents.find((a) => a.lieu === lieu.id && !ici.avant.includes(a.id));
  const attend = !!ici && !connecte,
    reste = ici ? Math.max(0, ici.fin - t) : 0,
    a = adresse.trim().replace(/\/+$/, ''),
    hote = /^https?:\/\/([a-z0-9.-]+)(:\d{1,5})?$/i.exec(a)?.[1] ?? '',
    parTailscale = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|\.ts\.net$/i.test(hote),
    // En http://, la commande elle-même pourrait être remplacée en chemin : seulement là où le trafic est déjà protégé.
    bonne = !!hote && (/^https/i.test(a) || parTailscale || /^(localhost|127\.[\d.]+)$/i.test(hote));
  useEffect(() => {
    if (!attend) return;
    const h = setInterval(() => setT(Date.now()), 1000),
      r = setInterval(relire, 3000);
    return () => {
      clearInterval(h);
      clearInterval(r);
    };
  }, [attend, relire]);
  const { porte } = etat; // null : le collecteur n'a encore rien dit
  const empeche =
    porte && !porte.ouverte
      ? 'La porte des agents est fermée sur ce serveur. Le guide explique comment l’ouvrir.'
      : porte && !porte.programme
        ? 'Cette version de Vigie ne contient pas l’agent.'
        : '';
  const demanderCode = async () => {
    setEnvoi(true);
    setCopie('');
    const valeur = await agir('inviterAgent', { lieu: lieu.id });
    setEnvoi(false);
    setRefuse(!valeur);
    setT(Date.now());
    if (valeur) setCode({ lieu: lieu.id, valeur, fin: Date.now() + DUREE_CODE, avant: etat.agents.map((x) => x.id) });
  };
  const commande = `${parTailscale ? 'tailscale status >/dev/null && ' : ''}curl -fsS ${a}/agent.sh | sudo sh -s -- ${a} ${ici?.valeur ?? ''}`,
    linux = sys === 'linux';
  return (
    <main className="page etroit">
      <div className="tete">
        <div>
          <a className="petit doux" href="#/reglages/agents">
            Retour aux réglages
          </a>
          <h1>Installer un agent</h1>
          <p className="doux">
            Un petit programme qui observe la maison de l’intérieur. Compte cinq minutes, au téléphone avec la famille
            si besoin.
          </p>
        </div>
      </div>

      <section className="bloc marge grid gap-3.5">
        <h2>1. Où l’installer ?</h2>
        <label className={ETIQ}>
          Lieu
          <NativeSelect className="w-full" value={lieu.id} onChange={(e) => choisirLieu(e.target.value)}>
            {etat.lieux.map((l) => (
              <NativeSelectOption key={l.id} value={l.id}>
                {l.nom}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </label>
        <ToggleGroup
          aria-label="Système de la machine"
          value={[sys]}
          onValueChange={(v) => {
            if (v[0]) setSys(v[0] as string);
          }}
          className="w-full rounded-[13px] border bg-muted p-[3px]"
          spacing={0.5}
        >
          {SYSTEMES.map(([id, n]) => (
            <ToggleGroupItem key={id} value={id} className="flex-1 max-sm:px-1 max-sm:text-[13px]">
              {n}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <p className="petit doux" role="status">
          {SYSTEMES.find(([id]) => id === sys)![2]}
        </p>
        {linux && (
          <div className="avis">
            <Radar size={18} strokeWidth={1.75} className="mt-0.5 shrink-0" aria-hidden />
            <div className="grid gap-1.5">
              <p>
                <b className="font-semibold">Avant de commencer.</b> La machine doit être branchée dans cette maison, et
                pouvoir joindre Vigie. Si Vigie est installée ailleurs, il faut un VPN entre les deux, par exemple
                Tailscale. Le guide montre les deux cas, dans « Installer un agent ».
              </p>
              <p>
                Prends une machine qui n’est à personne. Sur l’ordinateur d’un proche, le journal dirait quand il
                l’allume et quand il l’éteint.
              </p>
            </div>
          </div>
        )}
      </section>

      {linux && (
        <>
          <section className="bloc marge grid gap-3.5">
            <h2>2. Copier une seule commande</h2>
            <label className={ETIQ}>
              Adresse de la porte de Vigie
              <Input
                value={adresse}
                onChange={(e) => {
                  setAdresse(e.target.value);
                  setCopie('');
                  try {
                    localStorage.setItem(CLE_ADRESSE, e.target.value.trim());
                  } catch {
                    /* navigation privée */
                  }
                }}
                className="font-mono"
                inputMode="url"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                maxLength={200}
                aria-invalid={!bonne}
              />
              <span className={bonne ? '' : 'act-al'}>
                {bonne
                  ? 'L’adresse de Vigie, vue depuis cette machine. Avec http://, l’agent accepte seulement la machine de Vigie elle-même (http://127.0.0.1:3481) ou Tailscale. Ailleurs, il faut https://, pour que personne ne lise sa clé.'
                  : 'Écris-la comme https://mon-serveur:3481, sans rien après. Avec http://, seulement http://127.0.0.1:3481 ou une adresse Tailscale : ailleurs, quelqu’un pourrait remplacer la commande en chemin.'}
              </span>
            </label>
            {ici && !connecte && reste > 0 && bonne && (
              <>
                <p>
                  Sur la machine, ouvre le Terminal, colle cette ligne, puis appuie sur Entrée. Elle demande le mot de
                  passe de la machine.
                </p>
                <code ref={zone} className="mono block rounded-[11px] bg-(--creux) p-3.5 wrap-anywhere select-all">
                  {commande}
                </code>
                <div className="flex flex-wrap items-center gap-3">
                  <Button onClick={async () => setCopie((await copier(commande, zone.current)) ? 'oui' : 'main')}>
                    {copie === 'oui' ? <CircleCheck /> : <Copy />}
                    {copie === 'oui' ? 'Copié' : 'Copier'}
                  </Button>
                  <Button variant="outline" disabled={envoi} onClick={demanderCode}>
                    Nouveau code
                  </Button>
                </div>
                {copie === 'main' && (
                  <p className="petit" role="status">
                    La ligne est sélectionnée. Copie-la avec Ctrl C, ou Cmd C sur Mac.
                  </p>
                )}
                <p className="petit doux">
                  Ce code marche une seule fois. Il reste{' '}
                  <span className="mono" role="timer">
                    {Math.floor(reste / 60_000)} min {String(Math.floor(reste / 1000) % 60).padStart(2, '0')} s
                  </span>
                  .
                </p>
              </>
            )}
            {ici && !connecte && reste === 0 && <p role="status">Ce code a expiré. Demande-en un nouveau.</p>}
            {!(ici && !connecte && reste > 0) && (
              <Button className="justify-self-start" disabled={envoi || !bonne || !!empeche} onClick={demanderCode}>
                {envoi
                  ? 'Un instant…'
                  : connecte
                    ? 'Installer un autre agent'
                    : ici
                      ? 'Nouveau code'
                      : 'Créer la commande'}
              </Button>
            )}
            {(empeche || refuse) && (
              <p className="petit act-al" role="alert">
                {empeche || 'Vigie n’a pas donné de code. Réessaie dans un instant.'}
              </p>
            )}
          </section>
          <section className="bloc marge grid gap-3">
            <h2>3. Attendre le signe</h2>
            <div role="status" aria-live="polite">
              {connecte ? (
                <p className="flex items-center gap-2.5 font-semibold">
                  <CircleCheck size={20} strokeWidth={1.75} className="shrink-0" aria-hidden />
                  <span className="min-w-0 wrap-anywhere">Agent connecté : {connecte.nom}. C’est fini.</span>
                </p>
              ) : attend ? (
                <p>En attente de l’agent. Tu peux laisser cette page ouverte.</p>
              ) : (
                <p className="doux">Crée d’abord la commande. Cette page dira quand l’agent répond.</p>
              )}
            </div>
            {connecte && (
              <>
                <p className="doux">Les appareils arrivent sur la carte en une minute ou deux.</p>
                <div className="flex flex-wrap gap-2.5">
                  <Button onClick={() => aller('carte')}>Voir la carte</Button>
                  <Button variant="outline" onClick={() => aller('reglages', 'agents')}>
                    Régler le honeypot
                  </Button>
                </div>
              </>
            )}
          </section>
        </>
      )}

      <details className="bloc px-5! py-1!">
        <summary>
          <h2>Le retirer plus tard</h2>
          <ChevronRight size={18} className="chev" aria-hidden />
        </summary>
        <p className="pb-4!">
          Dans Réglages, Agents, choisis « Révoquer » : il ne peut plus rien envoyer. Pour l’effacer de la machine, dans
          son Terminal : <code className="mono">sudo vigie-agent retirer</code>
        </p>
      </details>
    </main>
  );
}

/** Le Linux de la machine : est-il à jour, et se met-il à jour seul ? */
export function EtatLinux({ l, t }: { l: EtatComplet['agents'][number]['linux']; t: number }) {
  if (!l) return <small>L’état de son Linux arrive dans les minutes qui suivent l’installation.</small>;
  const n = l.attente ?? 0,
    vieux = l.listes !== null && t - l.listes > 14 * 864e5;
  return (
    <>
      <small>
        {l.nom}
        {l.attente === null
          ? '. Vigie ne sait pas lire ses mises à jour.'
          : n === 0
            ? `, ${vieux ? 'rien en attente d’après une vieille liste' : 'à jour'}.`
            : `, ${n} mise${n > 1 ? 's' : ''} à jour en attente${l.securite ? `, dont ${l.securite} de sécurité` : ''}.`}
      </small>
      {l.auto !== null && (
        <small className={l.auto ? '' : 'act-al'}>
          {l.auto ? (
            'Les mises à jour de sécurité se font seules.'
          ) : (
            <>
              Les mises à jour de sécurité ne se font pas seules. Dans son Terminal :{' '}
              <code className="mono">sudo apt install unattended-upgrades</code>
            </>
          )}
        </small>
      )}
      {l.redemarrage && (
        <small className="act-al">
          Un redémarrage est nécessaire pour finir. Choisis un moment où personne ne s’en sert.
        </small>
      )}
    </>
  );
}
type Agent = EtatComplet['agents'][number];
function MajAgent({ a, agir, demander }: { a: Agent } & Pick<PageProps, 'agir' | 'demander'>) {
  if (!a.maj) return null;
  if (a.maj === 'manuelle')
    return (
      <p className="petit px-4 pb-3">
        La version {a.servie} est prête. Celle-ci est trop ancienne pour se mettre à jour seule : relance la commande
        d’installation dans son Terminal, sans le code de la fin.
      </p>
    );
  if (a.maj === 'encours')
    return (
      <p className="petit px-4 pb-3" role="status">
        Mise à jour acceptée. L’agent la vérifie et l’installe
        {a.vu && a.muet ? ' dès que sa machine se rallume' : ', compte quelques minutes'}.
      </p>
    );
  return (
    <div className="rang flex-wrap">
      <span className="corps">
        Mise à jour prête
        <small>
          De la version {a.version} à la {a.servie}.
        </small>
        {a.echec && <small className="act-al">Dernier essai raté : {a.echec}</small>}
      </span>
      <Button
        onClick={() =>
          demander({
            titre: `Mettre à jour « ${a.nom} » ?`,
            detail: `L’agent vérifie la signature de la version ${a.servie}, puis l’installe. Si elle ne marche pas, l’ancienne revient toute seule. La machine ne redémarre pas.`,
            bouton: 'Mettre à jour',
            motDePasse: (motDePasse) =>
              agir('majAgent', { id: a.id, motDePasse }, { texte: 'C’est accepté. L’agent s’en occupe.' }),
          })
        }
      >
        Mettre à jour
      </Button>
    </div>
  );
}

/** La sous-page « Agents » des réglages : la liste, le honeypot, révoquer, installer. */
export function ReglagesAgents({ etat, agir, aller, demander, choisirLieu }: PageProps) {
  const lieux = etat.lieux.filter((l) => etat.agents.some((a) => a.lieu === l.id)),
    sans = etat.lieux.filter((l) => !lieux.includes(l));
  const basculer = (id: string, nom: string, actif: boolean) => {
    const faire = () => {
      agir(
        'honeypot',
        { id, actif },
        { texte: actif ? 'Honeypot activé. L’agent l’ouvre à son prochain relevé.' : 'Honeypot arrêté.' },
      );
    };
    if (!actif) {
      faire();
      return;
    }
    demander({
      titre: `Activer le honeypot sur « ${nom} » ?`,
      detail:
        'L’agent ouvre de faux services sur cette machine, visibles dans la maison seulement. Ne l’active pas sur l’ordinateur d’un proche : on n’ouvre pas de faux services chez quelqu’un.',
      bouton: 'Activer',
      faire,
    });
  };
  return (
    <>
      {!lieux.length && (
        <p className="doux">
          Aucun agent pour le moment. Installé dans une maison, il voit les appareils de plus près et peut repérer un
          intrus.
        </p>
      )}
      {lieux.map((l) => (
        <section key={l.id} className="grid gap-2.5">
          <h2>{l.nom}</h2>
          {etat.agents
            .filter((a) => a.lieu === l.id)
            .map((a) => {
              const silence = etat.maintenant - (a.vu ?? a.cree),
                muet = silence > 180_000;
              return (
                <div key={a.id} className="bloc">
                  <div className="rang">
                    <Radar size={18} strokeWidth={1.75} className="shrink-0" aria-hidden />
                    <span className="corps">
                      {a.nom}
                      <small className={muet ? 'act-al' : ''}>
                        {muet
                          ? `Muet depuis ${duree(silence)}.`
                          : silence < 60_000
                            ? 'En marche, vu à l’instant.'
                            : `En marche, vu il y a ${duree(silence)}.`}
                      </small>
                      {!muet && a.ecoute && a.ecoute !== 'ok' && (
                        <small className="act-al">
                          Il n’entend pas le réseau : {a.ecoute}. Il ne peut pas repérer un intrus.
                        </small>
                      )}
                      <small>{[a.systeme, a.version && `version ${a.version}`].filter(Boolean).join(', ')}</small>
                      <EtatLinux l={a.linux} t={etat.maintenant} />
                    </span>
                    <Button
                      variant="outline"
                      aria-label={`Révoquer ${a.nom}`}
                      onClick={() =>
                        demander({
                          titre: `Révoquer « ${a.nom} » ?`,
                          detail:
                            'Il ne pourra plus rien envoyer, tout de suite. Pour l’effacer de la machine, tape ensuite : sudo vigie-agent retirer',
                          bouton: 'Révoquer',
                          faire: () => {
                            agir('revoquerAgent', { id: a.id }, { texte: `« ${a.nom} » est révoqué.` });
                          },
                        })
                      }
                    >
                      Révoquer
                    </Button>
                  </div>
                  <MajAgent a={a} agir={agir} demander={demander} />
                  <div className="border-t border-(--trait) px-4 py-1.5">
                    <Reglage
                      titre="Honeypot"
                      detail="De faux services : accès SSH et Telnet, site et flux de caméra, partage de fichiers, serveur FTP. Y toucher n’est pas normal. À laisser arrêté sur l’ordinateur d’un proche."
                      actif={!!a.honeypot}
                      onChange={(v) => basculer(a.id, a.nom, v)}
                    />
                    {!!a.honeypot && !muet && a.pieges && a.pieges.length < 6 && (
                      <p className={`text-sm ${a.pieges.length ? 'doux' : 'act-al'}`}>
                        {a.pieges.length
                          ? `Ports ouverts : ${a.pieges.join(', ')}. Les autres sont déjà pris par cette machine.`
                          : 'Aucun faux service n’est ouvert : relance l’agent, ou regarde ses messages sur la machine.'}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          <Autorises
            apps={etat.appareils.filter((a) => a.lieu === l.id && a.type !== 'internet')}
            modifier={(id, autorise, texte) => agir('modifier', { id, patch: { autorise } }, { texte })}
          />
        </section>
      ))}
      {sans.length > 0 && (
        <section className="grid gap-2.5">
          <h2>Sans agent</h2>
          <div className="bloc">
            {sans.map((l) => (
              <div key={l.id} className="rang">
                <span className="corps">
                  {l.nom}
                  <small>
                    {l.acces === 'agent'
                      ? 'Vigie attend son premier agent.'
                      : 'Vigie la joint directement. Aucun agent n’y est relié.'}
                  </small>
                </span>
              </div>
            ))}
          </div>
          {sans.some((l) => l.acces === 'relais') && (
            <p className="doux petit">
              Une machine qui sert de relais VPN, par exemple avec Tailscale, n’est pas un agent. Elle laisse passer les
              questions de Vigie, mais elle n’écoute pas la maison pour elle.
            </p>
          )}
        </section>
      )}
      <Button
        className="justify-self-start self-start"
        onClick={() => {
          if (lieux.length === 0 && etat.lieux.length === 1) choisirLieu(etat.lieux[0].id);
          aller('agent');
        }}
      >
        <Plus />
        Installer un agent
      </Button>
    </>
  );
}
function Autorises({
  apps,
  modifier,
}: {
  apps: EtatComplet['appareils'];
  modifier: (id: string, autorise: boolean, texte: string) => void;
}) {
  const [choix, setChoix] = useState(''),
    oui = apps.filter((a) => a.autorise),
    non = apps.filter((a) => !a.autorise);
  return (
    <details className="bloc">
      <summary className="px-4">
        <span>Appareils autorisés</span>
        <span className="doux ml-auto">{oui.length || 'Aucun'}</span>
        <ChevronRight size={18} className="chev ml-0!" aria-hidden />
      </summary>
      <p className="petit doux px-4! pb-3!">
        Ils peuvent toucher le honeypot sans alerte, par exemple ton ordinateur quand tu fais des essais. Vigie le note
        quand même.
      </p>
      {oui.map((a) => (
        <div key={a.id} className="rang">
          <span className="corps">{a.nom}</span>
          <Button
            variant="outline"
            aria-label={`Ne plus autoriser ${a.nom}`}
            onClick={() => modifier(a.id, false, `« ${a.nom} » n’est plus autorisé.`)}
          >
            Retirer
          </Button>
        </div>
      ))}
      {non.length > 0 && (
        <div className="rang">
          <NativeSelect
            className="min-w-0 flex-1"
            aria-label="Appareil à autoriser"
            value={choix}
            onChange={(e) => setChoix(e.target.value)}
          >
            <NativeSelectOption value="">Choisir un appareil</NativeSelectOption>
            {non.map((a) => (
              <NativeSelectOption key={a.id} value={a.id}>
                {a.nom}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <Button
            variant="outline"
            disabled={!non.some((a) => a.id === choix)}
            onClick={() => {
              modifier(choix, true, `« ${non.find((a) => a.id === choix)!.nom} » est autorisé.`);
              setChoix('');
            }}
          >
            Autoriser
          </Button>
        </div>
      )}
    </details>
  );
}

const LIGNES: [string, string][] = [
  ['origine', 'Adresse d’origine'],
  ['adresse MAC', 'Adresse MAC'],
  ['adresse habituelle de', 'Adresse habituelle de'],
  ['service', 'Service imité'],
  ['port', 'Port'],
  ['tentatives', 'Tentatives'],
  ['identifiants essayés', 'Identifiants essayés'],
  ['programme', 'Programme utilisé'],
  ['demandes', 'Ce qu’il a demandé'],
];
/** Ce qui est propre à un contact avec le honeypot. L'en-tête et le suivi viennent de la page de l'alerte. */
export function Honeypot({ e, etat, nom, agir, aller, montrer }: PageProps & { e: Evenement }) {
  const a = etat.appareils.find((x) => x.id === e.appareil),
    qui = a ? `« ${a.nom} »` : 'Un appareil inconnu';
  const d = Object.fromEntries(
    e.brut.split('\n').map((l) => {
      const i = l.indexOf(' : ');
      return [l.slice(0, i), nommer(l.slice(i + 3), nom)];
    }),
  ) as Record<string, string | undefined>;
  const etapes = [
    <span key="1" className="corps">
      Demande à la famille si quelqu’un a branché un objet ce jour-là, ou fait un essai.
    </span>,
    <span key="2" className="corps">
      Si personne ne le connaît, fais changer le mot de passe du Wi-Fi.
    </span>,
    <span key="3" className="corps">
      {a?.autorise
        ? 'Il est dans les appareils autorisés : ses prochains contacts seront notés sans alerte.'
        : a
          ? 'Si tu le connais et que c’est normal, ajoute-le aux appareils autorisés.'
          : 'Si tu le connais, attends qu’il arrive sur la carte. Tu pourras l’autoriser dans Réglages, Agents.'}
    </span>,
  ];
  return (
    <>
      <section className={`avis${e.vif ? ' al' : ''} px-5! py-4.5!`}>
        {e.vif ? (
          <ShieldAlert size={20} strokeWidth={1.75} className="mt-0.5 shrink-0" aria-hidden />
        ) : (
          <ShieldCheck size={20} strokeWidth={1.75} className="mt-0.5 shrink-0" aria-hidden />
        )}
        <div className="grid min-w-0 gap-1.5 wrap-anywhere">
          <h2>
            {qui} a essayé d’entrer par un faux {d.service ?? 'service'}
          </h2>
          <p className="text-foreground">
            Rien n’a été ouvert.{' '}
            {e.vif
              ? 'Ce service ne sert à personne : y toucher n’est pas normal, mais ça peut être une erreur.'
              : 'C’est noté sans alerte.'}
          </p>
        </div>
      </section>
      <section className="grid gap-2.5">
        <h2>{estOuverte(e) ? 'À faire maintenant' : 'Ce qu’il fallait vérifier'}</h2>
        <ol className="bloc">
          {etapes.map((x, i) => (
            <li key={i} className="rang max-sm:flex-wrap">
              <b className="w-4.5" aria-hidden>
                {i + 1}
              </b>
              {x}
              {i === 2 && a && !a.autorise && (
                <Button
                  variant="outline"
                  onClick={() =>
                    agir(
                      'modifier',
                      { id: a.id, patch: { autorise: true } },
                      {
                        texte: `« ${a.nom} » est autorisé.`,
                        annuler: () => {
                          agir('modifier', { id: a.id, patch: { autorise: false } }, { texte: 'Annulé.' });
                        },
                      },
                    )
                  }
                >
                  Autoriser
                </Button>
              )}
            </li>
          ))}
        </ol>
      </section>
      <section className="grid gap-2.5">
        <h2>Ce qui s’est passé</h2>
        <div className="bloc marge">
          <dl className="lire">
            <dt>Appareil</dt>
            <dd>{a?.nom ?? 'Inconnu'}</dd>
            {LIGNES.flatMap(([k, n]) =>
              d[k]
                ? [
                    <dt key={k}>{n}</dt>,
                    <dd
                      key={`${k}v`}
                      className={
                        ['origine', 'adresse MAC', 'port', 'identifiants essayés', 'programme', 'demandes'].includes(
                          k,
                        ) && d[k] !== 'aucun'
                          ? 'mono'
                          : ''
                      }
                    >
                      {d[k]}
                    </dd>,
                  ]
                : [],
            )}
            <dt>Mot de passe</dt>
            <dd>Masqué, toujours</dd>
          </dl>
        </div>
        <div className="flex flex-wrap gap-2.5">
          {a && (
            <Button variant="outline" onClick={() => montrer(a.id)}>
              Voir sur la carte
            </Button>
          )}
          {a && (
            <Button variant="outline" onClick={() => aller('analyse', a.id)}>
              Analyser cet appareil
            </Button>
          )}
        </div>
      </section>
      {a && estPersonnel(a) && (
        <p className="doux petit">
          Appareil personnel : Vigie ne garde jamais ses heures de présence. Un contact avec le honeypot est la seule
          exception, car il peut signaler un piratage.
        </p>
      )}
      <p className="doux petit">
        Le honeypot n’est jamais ouvert sur Internet. Il repère quelqu’un qui est déjà dans la maison.
      </p>
    </>
  );
}
