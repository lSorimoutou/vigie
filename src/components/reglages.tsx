'use client';
import {
  BellRing,
  ChevronLeft,
  ChevronRight,
  DoorOpen,
  Download,
  ExternalLink,
  FileText,
  History,
  type LucideIcon,
  Mail,
  MapPin,
  Plus,
  Radar,
  Router,
  ShieldCheck,
  Trash2,
  UserRound,
} from 'lucide-react';
// Les réglages : une liste de menus courts, une sous-page chacun. #/reglages/<sous-page>, #/reglages/lieu:<id>, #/reglages/piece:<nom>.
import { type ReactNode, useState } from 'react';
import { DEPOT } from '@/lib/boites';
import { exemple } from '@/lib/lettre';
import { aVerifier } from '@/lib/majs';
import { type Appareil, duree } from '@/lib/regles';
import { ReglagesAgents } from './agents';
import { Reglage } from './fiche';
import { FormLieu, FormMail, FormMotDePasse } from './formulaires';
import { etatBox, PageBox } from './livebox';
import { Majs } from './majs';
import type { PageProps } from './pages';
import { NouvelleRegle, PageRegles, UneRegle } from './regles';
import { PageSecurite } from './securite';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { NativeSelect, NativeSelectOption } from './ui/native-select';

const pluriel = (n: number, un: string) => `${n} ${un}${n > 1 ? 's' : ''}`;
const memeNom = (a: string, b: string) => a.localeCompare(b, 'fr', { sensitivity: 'base' }) === 0;
const deLieu = (p: PageProps) => p.etat.appareils.filter((a) => a.lieu === p.lieu.id && a.type !== 'internet');
/** Une pièce n'existe que par les appareils qui la portent. */
const piecesDe = (apps: Appareil[]) =>
  [...new Set(apps.map((a) => a.piece).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'));

function Lien({
  vers,
  I,
  nom,
  detail,
  note,
}: {
  vers: string;
  I?: LucideIcon;
  nom: string;
  detail?: string;
  note?: string;
}) {
  return (
    <a className="rang" href={`#/reglages/${encodeURIComponent(vers)}`}>
      {I && <I size={18} strokeWidth={1.75} className="flex-none" aria-hidden />}
      <span className="corps">
        {nom}
        {detail && <small>{detail}</small>}
      </span>
      {note && <span className="doux flex-none">{note}</span>}
      <ChevronRight size={18} className="flex-none text-muted-foreground" aria-hidden />
    </a>
  );
}
const Info = ({ nom, detail, valeur, mono }: { nom: string; detail?: string; valeur?: string; mono?: boolean }) => (
  <div className="rang">
    <span className="corps">
      {nom}
      {detail && <small>{detail}</small>}
    </span>
    {valeur && <span className={`doux text-right${mono ? ' mono' : ''}`}>{valeur}</span>}
  </div>
);

const ilYaDe = (maintenant: number) => (t: number) =>
  maintenant - t < 60_000 ? 'à l’instant' : `il y a ${duree(maintenant - t)}`;
const etatLieu = (l: PageProps['lieu']) =>
  l.joignable ? (l.vuA || l.inventorie ? 'En ligne' : 'En attente') : 'Injoignable';
const ACCES = { relais: 'Directement', agent: 'Par un agent installé sur place' };

function Lieux({ etat }: PageProps) {
  return (
    <>
      <div className="bloc">
        {etat.lieux.map((l) => (
          <Lien
            key={l.id}
            vers={`lieu:${l.id}`}
            nom={l.nom}
            detail={`${l.plage}. ${ACCES[l.acces]}.`}
            note={etatLieu(l)}
          />
        ))}
      </div>
      <p className="doux petit">
        Pour ajouter un lieu, touche le nom du lieu en haut de l’écran, puis « Ajouter un lieu ».
      </p>
    </>
  );
}
function UnLieu({ l, etat, agir, aller, demander }: PageProps & { l: PageProps['lieu'] }) {
  const ilYa = ilYaDe(etat.maintenant),
    agents = etat.agents.filter((a) => a.lieu === l.id).length;
  return (
    <>
      <div className="bloc marge">
        <FormLieu
          key={l.nom}
          nom={l.nom}
          bouton="Enregistrer le nom"
          onValider={({ nom }) => agir('modifierLieu', { id: l.id, nom }, { texte: 'Le nom est enregistré.' })}
        />
      </div>
      <section className="grid gap-2.5">
        <h2>Accès</h2>
        <div className="bloc">
          <Info
            nom="État"
            detail={l.vuA ? `Dernière réponse ${ilYa(l.vuA)}` : 'Aucune réponse pour le moment'}
            valeur={etatLieu(l)}
          />
          <Info nom="Comment Vigie voit la maison" valeur={ACCES[l.acces]} />
          <Info nom="Adresses du réseau" valeur={l.plage} mono />
          {l.acces === 'relais' && (
            <Info
              nom="Numéro de site 4via6"
              detail="Utile quand deux maisons ont les mêmes adresses."
              valeur={l.site === null ? 'Aucun' : String(l.site)}
              mono={l.site !== null}
            />
          )}
          {(agents > 0 || l.acces === 'agent') && <Lien vers="agents" nom="Agents" note={String(agents)} />}
        </div>
        <p className="doux petit">L’accès se choisit à l’ajout du lieu.</p>
      </section>
      <div className="bloc">
        <Lien
          vers={`box:${l.id}`}
          I={Router}
          nom="La box"
          detail="Ouvertures vers Internet, Wi-Fi, volume par objet."
          note={etatBox(l)}
        />
      </div>
      <div className="grid justify-items-start gap-1.5">
        <Button
          variant="ghost"
          className="-ml-3 act-al"
          onClick={() =>
            demander({
              titre: `Retirer « ${l.nom} » ?`,
              detail:
                'Ses appareils, son journal, ses mesures, ses agents et le mot de passe de la box seront effacés. C’est définitif.',
              bouton: 'Retirer ce lieu',
              faire: () => {
                aller('reglages', 'lieux');
                agir('retirerLieu', { id: l.id }, { texte: `« ${l.nom} » est retiré.` });
              },
            })
          }
        >
          <Trash2 />
          Retirer ce lieu
        </Button>
        <p className="doux petit">Retirer un lieu efface aussi toutes ses données.</p>
      </div>
    </>
  );
}

function Pieces(p: PageProps) {
  const apps = deLieu(p),
    sans = apps.filter((a) => !a.piece).length,
    pieces = piecesDe(apps);
  return (
    <>
      {p.etat.lieux.length > 1 ? (
        <NativeSelect
          className="w-full"
          aria-label="Lieu"
          value={p.lieu.id}
          onChange={(e) => p.choisirLieu(e.target.value)}
        >
          {p.etat.lieux.map((l) => (
            <NativeSelectOption key={l.id} value={l.id}>
              {l.nom}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      ) : (
        <p className="doux">{p.lieu.nom}</p>
      )}
      {pieces.length > 0 ? (
        <div className="bloc">
          {pieces.map((n) => (
            <Lien
              key={n}
              vers={`piece:${n}`}
              nom={n}
              note={pluriel(apps.filter((a) => a.piece === n).length, 'appareil')}
            />
          ))}
        </div>
      ) : (
        <p className="bloc marge">
          Aucune pièce pour le moment. Une pièce sert à ranger les appareils sur la carte, dans la vue « Pièce ».
        </p>
      )}
      {pieces.length > 0 && sans > 0 && <p className="doux petit">{pluriel(sans, 'appareil')} sans pièce.</p>}
      {apps.length > 0 && (
        <Button variant="outline" className="self-start" onClick={() => p.aller('reglages', 'piece:')}>
          <Plus />
          Nouvelle pièce
        </Button>
      )}
    </>
  );
}
/** Le nom de la pièce et ses appareils. Tout s'écrit dans les fiches : renommer la pièce change celle de chacun. */
function UnePiece(p: PageProps & { piece: string }) {
  const { piece, agir, aller } = p,
    apps = deLieu(p),
    [nom, setNom] = useState(piece),
    [choix, setChoix] = useState(() => new Set(apps.filter((a) => piece && a.piece === piece).map((a) => a.id))),
    [envoi, setEnvoi] = useState(false);
  const pareille = piecesDe(apps).find((x) => x !== piece && memeNom(x, nom.trim())),
    vide = choix.size === 0;
  const enregistrer = async () => {
    const cible = pareille ?? nom.trim(),
      changes = apps
        .map((a) => ({ a, vers: choix.has(a.id) ? cible : piece && a.piece === piece ? '' : a.piece }))
        .filter(({ a, vers }) => a.piece !== vers);
    setEnvoi(true);
    for (const [i, { a, vers }] of changes.entries()) {
      const fini = i === changes.length - 1;
      if (
        (await agir(
          'modifier',
          { id: a.id, patch: { piece: vers } },
          fini ? { texte: vide ? `« ${piece} » est retirée.` : `« ${cible} » est enregistrée.` } : undefined,
        )) === false
      ) {
        setEnvoi(false);
        return;
      }
    }
    aller('reglages', 'pieces');
  };
  return (
    <form
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        enregistrer();
      }}
    >
      <label className="grid gap-1.5 text-[13px] text-muted-foreground">
        Nom de la pièce
        <Input
          required
          maxLength={40}
          value={nom}
          onChange={(e) => setNom(e.target.value)}
          placeholder="Salon, étage, dehors…"
        />
      </label>
      {pareille && (
        <p className="avis" role="status">
          « {pareille} » existe déjà. Les appareils choisis y seront rangés.
        </p>
      )}
      <fieldset className="grid min-w-0 gap-2.5">
        <legend className="mb-2.5 text-[17px] font-semibold tracking-tight">
          {piece ? 'Appareils de cette pièce' : 'Quels appareils y ranger ?'}
        </legend>
        <div className="bloc">
          {apps.map((a) => (
            <label key={a.id} className="rang cursor-pointer">
              <span className="corps">
                {a.nom}
                {a.piece && a.piece !== piece && <small>Aujourd’hui dans « {a.piece} »</small>}
              </span>
              <input
                type="checkbox"
                className="size-5 flex-none accent-primary"
                checked={choix.has(a.id)}
                onChange={(e) =>
                  setChoix((c) => {
                    const n = new Set(c);
                    if (e.target.checked) n.add(a.id);
                    else n.delete(a.id);
                    return n;
                  })
                }
              />
            </label>
          ))}
        </div>
      </fieldset>
      <p className="doux petit">Une pièce sans appareil disparaît.</p>
      <Button type="submit" className="justify-self-start" disabled={envoi || !nom.trim() || (vide && !piece)}>
        {envoi ? 'Enregistrement…' : vide && piece ? 'Retirer cette pièce' : piece ? 'Enregistrer' : 'Créer la pièce'}
      </Button>
    </form>
  );
}

const EXEMPLE = exemple();
function PageAlertes({ etat, agir, demander }: PageProps) {
  const c = etat.courriel;
  return (
    <>
      <p className="doux">
        {c
          ? 'Vigie t’écrit quand quelque chose demande ton attention. Les alertes proches partent ensemble.'
          : 'Vigie peut t’écrire quand quelque chose demande ton attention. Donne d’abord un compte d’envoi : un essai part tout de suite.'}
      </p>
      <div className="bloc marge py-1!">
        <details open={!c || !!c.erreur}>
          <summary>
            <span className="min-w-0 flex-1 wrap-anywhere">
              Compte d’envoi{c && <small className="block text-[13px] text-muted-foreground">Vers {c.vers}</small>}
            </span>
            <ChevronRight size={18} className="chev flex-none text-muted-foreground" aria-hidden />
          </summary>
          <div className="pt-2 pb-4">
            <FormMail
              c={c}
              onValider={(d) => agir('reglerCourriel', d, { texte: 'L’essai est parti. Les alertes sont actives.' })}
              onArreter={() =>
                demander({
                  titre: 'Arrêter les alertes ?',
                  detail:
                    'Le mot de passe d’envoi est effacé de Vigie, et ce qui attend ne partira pas. Tes choix d’alertes restent.',
                  bouton: 'Arrêter',
                  faire: () => {
                    agir('arreterCourriel', {}, { texte: 'Les alertes sont arrêtées.' });
                  },
                })
              }
            />
          </div>
        </details>
      </div>
      <div className="bloc">
        <Lien
          vers="regles"
          I={BellRing}
          nom="Règles"
          detail="Ce qui déclenche un e-mail, et à quel niveau."
          note={`${etat.regles.filter((r) => r.actif && r.mail).length} avec e-mail`}
        />
      </div>
      <div className="bloc marge py-1!">
        <details>
          <summary>
            Voir un exemple d’e-mail
            <ChevronRight size={18} className="chev text-muted-foreground" aria-hidden />
          </summary>
          {/* Le vrai modèle, sans script. `allow-same-origin` : sinon la CSP lui refuse son dessin. */}
          <iframe
            title="Exemple d’e-mail, avec une maison inventée"
            sandbox="allow-same-origin"
            srcDoc={EXEMPLE}
            className="exemple-mail"
          />
        </details>
      </div>
      <p className="doux petit">
        Un e-mail de Vigie ne contient jamais d’adresse MAC ni de résultat d’analyse. Aucun ne part quand un proche
        arrive ou s’en va.
      </p>
    </>
  );
}

/** Coupés au départ. Rien ne part au moment où on active : le premier attend son heure. */
function PageRapports({ etat, agir, aller }: PageProps) {
  const c = etat.courriel,
    r = c?.rapports,
    [envoi, setEnvoi] = useState(false),
    choisir = (choix: Record<string, unknown>) => {
      agir('reglerRapports', { choix });
    };
  const voir = (
    <Button variant="outline" onClick={() => aller('rapport')}>
      <FileText />
      Voir le rapport
    </Button>
  );
  if (!c || !r)
    return (
      <>
        <p className="doux">
          Vigie peut t’envoyer l’état de la maison chaque jour, et un rapport complet deux fois par an. Donne d’abord un
          compte d’envoi.
        </p>
        <div className="bloc">
          <Lien vers="alertes" I={Mail} nom="Choisir le compte d’envoi" />
        </div>
        <div>{voir}</div>
      </>
    );
  return (
    <>
      <p className="doux">
        L’état de la maison, envoyé à {c.vers}. Les alertes ont leur propre page : elles partent tout de suite.
      </p>
      <div className="bloc divide-y divide-border px-4">
        <Reglage
          titre="Résumé du jour"
          detail="L’état de la maison, et ce qu’il reste à faire."
          actif={r.jour}
          onChange={(v) => choisir({ jour: v })}
        />
        <Reglage
          titre="Rapport semestriel"
          detail="Le 1er janvier et le 1er juillet : six mois de pannes, de vitesse et de mises à jour."
          actif={r.semestre}
          onChange={(v) => choisir({ semestre: v })}
        />
      </div>
      {(r.jour || r.semestre) && (
        <label className="bloc marge flex items-center justify-between gap-4">
          <span>Heure d’envoi</span>
          <NativeSelect value={r.heure} onChange={(e) => choisir({ heure: Number(e.target.value) })}>
            {Array.from({ length: 24 }, (_, h) => (
              <NativeSelectOption key={h} value={h}>
                {h} h
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          disabled={envoi}
          onClick={async () => {
            setEnvoi(true);
            await agir('envoyerRapport', { periode: 'jour' }, { texte: `Le résumé est parti vers ${c.vers}.` });
            setEnvoi(false);
          }}
        >
          <Mail />
          {envoi ? 'Envoi…' : 'Recevoir un résumé maintenant'}
        </Button>
        {voir}
      </div>
      <p className="doux petit">
        Le résumé part aussi quand tout va bien. S’il n’arrive pas un matin, Vigie est peut-être arrêtée. Aucun appareil
        personnel n’y figure, et le détail des analyses reste dans Vigie.
      </p>
    </>
  );
}

const Historique = () => (
  <>
    <div className="bloc">
      <Info nom="Journal" detail="Pannes, retours, honeypot, actions." valeur="Un an" />
      <Info nom="Latence" detail="Une moyenne par heure." valeur="Un an" />
      <Info nom="Volume par objet" detail="Un total par jour." valeur="Un an" />
      <Info
        nom="Analyses et tests de connexion"
        detail="Pour un appareil personnel, le dernier résultat seulement, sans l’heure."
        valeur="Un an"
      />
    </div>
    <p className="avis">
      <ShieldCheck size={18} strokeWidth={1.75} className="mt-0.5 flex-none" aria-hidden />
      <span>
        Les heures de présence et le volume des appareils personnels ne sont jamais enregistrés. Ce réglage ne se change
        pas.
      </span>
    </p>
    <p className="doux petit">
      Le nettoyage est automatique. Retirer un appareil efface aussi son journal et ses mesures. Retirer un lieu efface
      tout.
    </p>
  </>
);

function Compte({ version, etat, agir }: PageProps) {
  const [sort, setSort] = useState(false),
    [rate, setRate] = useState(false);
  return (
    <>
      <div className="bloc">
        <Info nom="Version" valeur={version} />
        <a className="rang" href={DEPOT} target="_blank" rel="noreferrer">
          <span className="corps">
            Code source
            <small>Vigie est un logiciel libre, sous licence AGPL-3.0.</small>
          </span>
          <ExternalLink size={16} className="doux" aria-hidden />
        </a>
        {etat.courriel && <Info nom="Adresse des alertes" valeur={etat.courriel.vers} />}
        {etat.motDePasse === 'serveur' && (
          <Info nom="Mot de passe" detail="Il est donné par le serveur. Il ne se change pas ici." />
        )}
      </div>
      {etat.motDePasse === 'choisi' && (
        <section className="grid gap-3.5">
          <h2>Changer le mot de passe</h2>
          <FormMotDePasse
            onValider={async (d) => {
              if ((await agir('changerMotDePasse', d)) !== false) location.replace('/connexion');
            }}
          />
        </section>
      )}
      {rate && (
        <p className="avis al" role="alert">
          Vigie ne répond pas. Tu es toujours connecté.
        </p>
      )}
      <Button
        variant="outline"
        className="self-start"
        disabled={sort}
        onClick={async () => {
          setSort(true);
          const r = await fetch('/api/connexion', { method: 'DELETE' }).catch(() => null);
          if (r?.ok) location.replace('/connexion');
          else {
            setSort(false);
            setRate(true);
          }
        }}
      >
        Se déconnecter
      </Button>
    </>
  );
}

const SOUS: Record<string, [string, (p: PageProps) => ReactNode]> = {
  lieux: ['Lieux', Lieux],
  pieces: ['Pièces', Pieces],
  agents: ['Agents', ReglagesAgents],
  majs: ['Mises à jour', Majs],
  regles: ['Règles', PageRegles],
  alertes: ['Alertes', PageAlertes],
  rapports: ['Rapports', PageRapports],
  historique: ['Historique', Historique],
  securite: ['Sécurité', PageSecurite],
  compte: ['Compte', Compte],
};
function Sous({
  titre,
  retour,
  nomRetour,
  aller,
  children,
}: {
  titre: string;
  retour?: string;
  nomRetour?: string;
  aller: PageProps['aller'];
  children: ReactNode;
}) {
  return (
    <main className="page etroit gap-5!">
      <Button variant="ghost" className="-ml-3 self-start" onClick={() => aller('reglages', retour)}>
        <ChevronLeft />
        {nomRetour ?? (retour ? SOUS[retour][0] : 'Réglages')}
      </Button>
      <h1 className="-mt-3! wrap-anywhere">{titre}</h1>
      {children}
    </main>
  );
}

export function PageReglages(p: PageProps) {
  const { id, etat, aller } = p,
    apps = deLieu(p),
    pieces = piecesDe(apps),
    c = etat.courriel,
    majs = apps.filter((a) => aVerifier(a, etat.maintenant)).length;
  const b = id.startsWith('box:') ? etat.lieux.find((x) => `box:${x.id}` === id) : undefined;
  if (b)
    return (
      <Sous titre="La box" retour={`lieu:${b.id}`} nomRetour={b.nom} aller={aller}>
        <PageBox {...p} l={b} />
      </Sous>
    );
  const l = id.startsWith('lieu:') ? etat.lieux.find((x) => `lieu:${x.id}` === id) : undefined,
    piece = id.startsWith('piece:') ? id.slice(6) : null;
  if (l)
    return (
      <Sous titre={l.nom} retour="lieux" aller={aller}>
        <UnLieu {...p} l={l} />
      </Sous>
    );
  if (piece === '' || (piece && pieces.includes(piece)))
    return (
      <Sous titre={piece || 'Nouvelle pièce'} retour="pieces" aller={aller}>
        <UnePiece {...p} piece={piece} />
      </Sous>
    );
  if (id === 'regle:')
    return (
      <Sous titre="Nouvelle règle" retour="regles" aller={aller}>
        <NouvelleRegle {...p} />
      </Sous>
    );
  const r = etat.regles.find((x) => `regle:${x.id}` === id);
  if (r)
    return (
      <Sous titre={r.nom} retour="regles" aller={aller}>
        <UneRegle {...p} r={r} />
      </Sous>
    );
  const sous = piece ? 'pieces' : id.startsWith('regle:') ? 'regles' : id; // une pièce qui vient d'être renommée n'existe plus : on revient à la liste
  if (Object.hasOwn(SOUS, sous)) {
    const [titre, Contenu] = SOUS[sous];
    return (
      <Sous titre={titre} aller={aller}>
        <Contenu {...p} />
      </Sous>
    );
  }
  return (
    <main className="page etroit gap-5!">
      <h1>Réglages</h1>
      <nav className="contents" aria-label="Réglages">
        <div className="bloc">
          <Lien vers="lieux" I={MapPin} nom="Lieux" note={String(etat.lieux.length)} />
          <Lien vers="pieces" I={DoorOpen} nom="Pièces" note={pieces.length ? String(pieces.length) : undefined} />
          <Lien
            vers="agents"
            I={Radar}
            nom="Agents"
            note={etat.agents.length ? String(etat.agents.length) : undefined}
          />
          <Lien vers="majs" I={Download} nom="Mises à jour" note={majs ? `${majs} à vérifier` : undefined} />
        </div>
        <div className="bloc">
          <Lien vers="regles" I={BellRing} nom="Règles" note={`${etat.regles.filter((x) => x.actif).length} actives`} />
          <Lien vers="alertes" I={Mail} nom="Alertes" note={!c ? 'À activer' : c.erreur ? 'En erreur' : 'Par e-mail'} />
          <Lien
            vers="rapports"
            I={FileText}
            nom="Rapports"
            note={c?.rapports.jour ? 'Chaque jour' : c?.rapports.semestre ? 'Deux fois par an' : 'Arrêtés'}
          />
          <Lien vers="historique" I={History} nom="Historique" note="Un an" />
        </div>
        <div className="bloc">
          <Lien vers="securite" I={ShieldCheck} nom="Sécurité" detail="Jusqu’où irait un intrus." />
          <Lien vers="compte" I={UserRound} nom="Compte" note={p.version} />
        </div>
      </nav>
    </main>
  );
}
