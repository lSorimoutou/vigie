'use client';
import {
  Check,
  CircleQuestionMark,
  LoaderCircle,
  RotateCw,
  ScanSearch,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react';
import { useEffect } from 'react';
import type { LectureAnalyse, Service } from '@/lib/analyse';
import { notionsDesPorts } from '@/lib/notions';
import { estPersonnel } from '@/lib/regles';
import { Comprendre } from './comprendre';
import { type PageProps, Retour, useLire } from './pages';
import { Button } from './ui/button';

const jourSeul = new Intl.DateTimeFormat('fr', { day: 'numeric', month: 'long', timeZone: 'UTC' }); // un appareil personnel : midi UTC, donc la date et rien d'autre
const jour = new Intl.DateTimeFormat('fr', { day: 'numeric', month: 'long' }),
  heure = new Intl.DateTimeFormat('fr', { hour: '2-digit', minute: '2-digit' });
const port = (s: Service) => (s.protocole === 'udp' ? `${s.port} (UDP)` : `${s.port}`);

function Tete({ titre, children, action }: { titre: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="tete">
      <div>
        <Retour />
        <h1>{titre}</h1>
        {children}
      </div>
      {action}
    </div>
  );
}
const Annonce = ({ s }: { s: Service }) =>
  s.indice && s.indice !== 'TLS' ? (
    <small className="doux block text-[13px]">
      Il annonce : <span className="mono break-words">{s.indice}</span>
    </small>
  ) : null;
const Neuf = ({ s }: { s: Service }) => (s.nouveau ? <span className="puce nf">Nouveau</span> : null);

function Point({ s }: { s: Service }) {
  return (
    <section className="bloc marge grid gap-3.5" style={{ borderColor: 'var(--alerte)' }}>
      <div className="flex flex-wrap items-center gap-2.5">
        <h3 className="min-w-50 flex-1 text-[17px]! text-foreground!">{s.nom}</h3>
        <Neuf s={s} />
        <span className="puce al">
          <TriangleAlert size={14} aria-hidden />À revoir
        </span>
      </div>
      <p>{s.texte}</p>
      {s.faire && (
        <p>
          <b className="font-semibold">À faire :</b> {s.faire}
        </p>
      )}
      <div>
        <p className="doux petit">Port {port(s)}</p>
        <Annonce s={s} />
      </div>
    </section>
  );
}
function Liste({ titre, liste, Ico }: { titre: string; liste: Service[]; Ico: typeof Check }) {
  return !liste.length ? null : (
    <section className="grid gap-2.5">
      <h2>{titre}</h2>
      <ul className="bloc">
        {liste.map((s) => (
          <li key={`${s.protocole}/${s.port}`} className="rang">
            <Ico size={18} className="shrink-0" aria-hidden />
            <span className="corps">
              {s.nom}
              <small>{s.texte}</small>
              <Annonce s={s} />
            </span>
            <Neuf s={s} />
            <span className="mono doux">
              <span className="sr-only">Port </span>
              {port(s)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function PageAnalyse({ etat, id, muette, agir, montrer, relire }: PageProps) {
  const a = etat.appareils.find((x) => x.id === id),
    lieu = etat.lieux.find((l) => l.id === a?.lieu); // l'adresse peut mener à un autre lieu que celui affiché
  const tache = lieu?.taches.find((t) => t.genre === 'analyse' && t.appareil === id);
  const { d, relire: lire } = useLire<LectureAnalyse>('analyse', { appareil: id }, tache ? 2500 : 10_000);
  const attend = !!tache;
  useEffect(() => {
    if (!attend) {
      lire();
      return;
    }
    const i = setInterval(() => {
      if (!document.hidden) relire();
    }, 2500);
    return () => clearInterval(i);
  }, [attend, lire, relire]);

  if (!a || !lieu || a.type === 'internet')
    return (
      <main className="page">
        <Tete titre="Rien à analyser ici">
          <p className="doux">Cet appareil a été retiré, ou le lien n’est plus bon.</p>
        </Tete>
      </main>
    );
  const fiche = (
      <Button variant="outline" onClick={() => montrer(a.id)}>
        Ouvrir sa fiche
      </Button>
    ),
    perso = estPersonnel(a);
  if (perso && !a.analysable)
    return (
      <main className="page">
        <Tete titre={`${a.nom} : analyse protégée`} action={fiche} />
        <p className="avis">
          <ShieldCheck size={18} className="shrink-0" aria-hidden />
          <span>
            C’est un appareil personnel. Vigie ne l’analyse pas sans accord. Demande d’abord à la personne, puis active
            « Autoriser l’analyse » dans sa fiche.
          </span>
        </p>
      </main>
    );

  // La lecture et l'état général n'arrivent pas ensemble : tant que l'un des deux dit « en cours », on attend.
  const enCours = attend || !!d?.enCours,
    r = d?.derniere?.resultat,
    tri = (x: Service['risque']) => r?.services.filter((s) => s.risque === x) ?? [];
  const revoir = tri('revoir'),
    inconnus = tri('inconnu'),
    normaux = tri('normal'),
    n = revoir.length;
  const titre = !d
    ? d === null
      ? 'résultat illisible'
      : 'lecture…'
    : r
      ? n
        ? n > 1
          ? `${n} points à revoir`
          : 'un point à revoir'
        : !r.services.length
          ? 'aucune réponse'
          : inconnus.length
            ? 'rien à revoir, mais un doute'
            : 'rien à revoir'
      : enCours
        ? 'analyse en cours'
        : d.echec
          ? 'analyse interrompue'
          : 'jamais analysé';
  const quand = (t: number) =>
    perso
      ? `le ${jourSeul.format(t)}`
      : `${jour.format(t) === jour.format(etat.maintenant) ? 'aujourd’hui' : `le ${jour.format(t)}`} à ${heure.format(t)}`;
  const sansAgent =
    lieu.acces === 'agent' && !etat.agents.some((g) => g.lieu === lieu.id && g.vu && etat.maintenant - g.vu < 180_000);
  const bloque = muette ? 'La surveillance est arrêtée' : sansAgent ? 'L’agent de cette maison ne répond pas' : '';
  return (
    <main className="page">
      <Tete
        titre={`${a.nom} : ${titre}`}
        action={
          a.ip ? (
            <Button
              variant={r ? 'outline' : 'default'}
              disabled={enCours || d === undefined}
              onClick={() => agir('analyser', { lieu: a.lieu, id: a.id })}
            >
              {enCours ? <LoaderCircle className="animate-spin" /> : r || d?.echec ? <RotateCw /> : <ScanSearch />}
              {enCours ? 'En cours…' : r || d?.echec ? 'Relancer' : 'Analyser'}
            </Button>
          ) : (
            fiche
          )
        }
      >
        <p className="doux petit">
          {d?.derniere && (
            <>
              Dernière analyse {quand(d.derniere.fini)}, en{' '}
              {Math.max(1, Math.round(d.derniere.resultat.dureeMs / 1000))} s.
              {d.precedente
                ? r!.services.length
                  ? ` Comparée à celle d’avant, ${quand(d.precedente)}.`
                  : ` Il avait répondu ${quand(d.precedente)}.`
                : ''}{' '}
            </>
          )}
          {a.ip && <span className="mono">{a.ip}</span>}
        </p>
      </Tete>
      <div role="status" className="grid gap-3 empty:hidden">
        {enCours && (
          <p className="avis">
            <LoaderCircle size={18} className="shrink-0 animate-spin" aria-hidden />
            <span>
              {bloque
                ? `${bloque}. L’analyse commencera à son retour.`
                : lieu.taches.some((t) => t.genre === 'scan' && t.etat === 'encours')
                  ? 'Un scan du réseau est en cours. L’analyse part juste après, dans une dizaine de minutes au plus.'
                  : `Analyse en cours. Elle dure environ une minute.${r ? ' En attendant, voici le résultat précédent.' : ''} Tu peux quitter cette page.`}
            </span>
          </p>
        )}
        {!enCours && d?.echec && (
          <p className="avis al">
            <TriangleAlert size={18} className="shrink-0" aria-hidden />
            <span>
              Le dernier essai, {quand(d.echec.fini)}, n’a pas abouti. {d.echec.erreur}
            </span>
          </p>
        )}
        {d === null && (
          <p className="avis al">
            <TriangleAlert size={18} className="shrink-0" aria-hidden />
            <span>Vigie n’a pas pu lire l’analyse. Nouvel essai dans quelques secondes.</span>
          </p>
        )}
        {!a.ip && (
          <p className="avis">
            <TriangleAlert size={18} className="shrink-0" aria-hidden />
            <span>Sans adresse IP, Vigie ne peut pas l’analyser. Ajoute-la dans sa fiche.</span>
          </p>
        )}
        {!enCours && a.ip && !lieu.joignable && (
          <p className="avis">
            <TriangleAlert size={18} className="shrink-0" aria-hidden />
            <span>Cette maison est injoignable en ce moment. Attends son retour pour lancer une analyse.</span>
          </p>
        )}
      </div>

      {!r && !enCours && d && !d.echec && (
        <p>Vigie va regarder quels services répondent sur cet appareil, puis expliquer chacun simplement.</p>
      )}
      {r && !r.services.length && (
        <section className="bloc marge grid gap-2.5">
          <h2>Vigie ne peut rien conclure</h2>
          <p>
            Aucun service n’a répondu. L’appareil est peut-être éteint, endormi ou bien protégé. Relance l’analyse quand
            il est en marche.
          </p>
        </section>
      )}
      {n > 0 && (
        <div className="grid gap-3.5">
          <h2 className="sr-only">À revoir</h2>
          {revoir.map((s) => (
            <Point key={`${s.protocole}/${s.port}`} s={s} />
          ))}
        </div>
      )}
      <Liste titre="Vigie ne sait pas" liste={inconnus} Ico={CircleQuestionMark} />
      <Liste
        titre={n || inconnus.length ? 'Le reste est normal' : 'Tout ce qui répond est normal'}
        liste={normaux}
        Ico={Check}
      />
      {r && a.type === 'inconnu' && (
        <p className="doux petit">
          Vigie ne sait pas encore ce qu’est cet appareil. Choisis son type dans sa fiche, puis relance : les conseils
          en dépendent.
        </p>
      )}
      {r && r.services.length > 0 && (
        <p className="doux petit">
          Seuls les ports les plus courants sont essayés. Un service se reconnaît à son numéro de port et à ce qu’il
          annonce : c’est un bon indice, pas une certitude.
        </p>
      )}
      {r && r.services.length > 0 && <Comprendre notions={notionsDesPorts()} />}
      <p className="avis">
        <ShieldCheck size={18} className="shrink-0" aria-hidden />
        <span>
          Vigie regarde quels services répondent. Elle n’essaie jamais de mot de passe et n’exploite aucune faille.
        </span>
      </p>
    </main>
  );
}
