'use client';
import {
  ChevronRight,
  CircleCheck,
  CircleDashed,
  CircleQuestionMark,
  LoaderCircle,
  ShieldCheck,
  TriangleAlert,
  UserRound,
} from 'lucide-react';
// L'audit : d'abord le bilan d'un coup d'œil, puis les gestes, le plus utile en premier.
import { useEffect } from 'react';
import type { Constat, LectureAudit } from '@/lib/audit';
import { notionsDuConstat } from '@/lib/notions';
import { Comprendre } from './comprendre';
import { type PageProps, useLire } from './pages';
import { Button } from './ui/button';

const quand = new Intl.DateTimeFormat('fr', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }),
  jour = new Intl.DateTimeFormat('fr', { day: 'numeric', month: 'long', year: 'numeric' });
const PAR = {
  sonde: 'Vérifié par la sonde sur le réseau.',
  vigie: 'Déduit de ce que Vigie sait déjà de la maison.',
  box: 'Seule la box peut le dire, une fois reliée.',
  toi: 'La sonde ne peut pas le voir : il faudrait essayer un mot de passe ou ouvrir les réglages de la box.',
};
const pluriel = (n: number, un: string, des: string) => `${n} ${n > 1 ? des : un}`;
type Repondre = (c: Constat, oui: boolean | null) => void;

function Ligne({ c, page, repondre, ouverte }: { c: Constat; page: PageProps; repondre: Repondre; ouverte?: boolean }) {
  const rouge = c.verdict === 'mauvais',
    valide = c.verdict === 'bon',
    question = c.par === 'toi' && c.verdict === 'inconnu';
  const Ico = rouge
    ? TriangleAlert
    : question
      ? UserRound
      : c.verdict === 'inconnu'
        ? CircleQuestionMark
        : c.verdict === 'partiel'
          ? CircleDashed
          : CircleCheck;
  return (
    <div className={question ? 'au-q' : undefined}>
      <details open={ouverte}>
        <summary className="px-4 py-3">
          <Ico
            size={valide ? 22 : 18}
            strokeWidth={valide ? 2.25 : 1.75}
            className={`flex-none${rouge ? ' act-al' : valide ? ' au-coche' : ''}`}
            aria-hidden
          />
          <span className="corps">
            {rouge ? c.souci : c.enonce}
            {!question && (
              <small>
                {valide && <b className="au-valide">Validé. </b>}
                {c.detail}
              </small>
            )}
          </span>
          <ChevronRight size={18} className="chev" aria-hidden />
        </summary>
        <div className="au-plus">
          {c.preuves.length > 0 && (
            <ul className="au-preuves">
              {c.preuves.map((p) => (
                <li key={`${p.id}${p.texte}`}>
                  <button
                    type="button"
                    onClick={() => (c.par === 'sonde' ? page.aller('analyse', p.id) : page.montrer(p.id))}
                  >
                    <span className="corps">
                      {page.nom(p.id)}
                      <small>{p.texte}</small>
                    </span>
                    <ChevronRight size={16} aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p>{c.pourquoi}</p>
          <p>
            <b className="font-semibold">{rouge ? 'À faire.' : 'Le bon geste.'}</b> {c.faire}
          </p>
          <Comprendre notions={notionsDuConstat(c.id)} />
          {c.reponse && (
            <p className="doux petit flex flex-wrap items-center gap-x-3">
              Répondu le {jour.format(c.reponse.t)}.
              <Button variant="outline" onClick={() => repondre(c, null)}>
                Changer ma réponse
              </Button>
            </p>
          )}
          <div className="doux petit">
            <p>{PAR[c.par]} D’après :</p>
            <ul>
              {c.sources.map((x) => (
                <li key={x.nom}>
                  <a className="au-source" href={x.url} target="_blank" rel="noreferrer">
                    {x.nom}
                    <span className="sr-only"> (nouvel onglet)</span>
                  </a>{' '}
                  {x.titre}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </details>
      {question && (
        <div className="au-oui" role="group" aria-label={c.enonce}>
          <Button variant="outline" onClick={() => repondre(c, true)}>
            Oui
          </Button>
          <Button variant="outline" onClick={() => repondre(c, false)}>
            Pas encore
          </Button>
        </div>
      )}
    </div>
  );
}

export function PageAudit(props: PageProps) {
  const { lieu, agir, muette } = props,
    { d, relire } = useLire<LectureAudit>('audit', { lieu: lieu.id }, 5000);
  const actif = lieu.taches.length; // l'état général arrive à part : dès qu'il change, on relit
  useEffect(() => {
    relire();
  }, [actif, relire]);
  const repondre: Repondre = async (c, oui) => {
    const envoyer = async (v: boolean | null) => {
      if (
        (await agir(
          'repondreAudit',
          { lieu: lieu.id, question: c.id, oui: v },
          v === null || v !== oui
            ? undefined
            : {
                texte: v ? 'Validé.' : 'Noté. Le geste à faire est en haut.',
                annuler: () => {
                  envoyer(c.reponse?.oui ?? null);
                },
              },
        )) !== false
      )
        relire();
    };
    envoyer(oui);
  };
  const l = (f: (c: Constat) => boolean) => d?.constats.filter(f) ?? [];
  const groupes = [
    { id: 'corriger', titre: 'À corriger', court: 'à corriger', liste: l((c) => c.verdict === 'mauvais') },
    {
      id: 'repondre',
      titre: 'À toi de répondre',
      court: 'questions',
      note: 'La sonde ne voit pas ces réglages. Vigie te les redemandera dans six mois.',
      liste: l((c) => c.verdict === 'inconnu' && c.par === 'toi'),
    },
    {
      id: 'inconnu',
      titre: 'Pas encore vérifié',
      court: 'à vérifier',
      liste: l((c) => c.verdict === 'inconnu' && c.par !== 'toi'),
    },
    {
      id: 'partiel',
      titre: 'Bon, mais vérifié en partie',
      court: 'en partie',
      note: 'Rien de mauvais trouvé, mais une partie n’a pas répondu.',
      liste: l((c) => c.verdict === 'partiel'),
    },
    {
      id: 'bon',
      titre: 'Validé',
      court: 'validés',
      note: 'Fait, rien à changer. Vigie continue de vérifier.',
      liste: l((c) => c.verdict === 'bon'),
    },
  ].filter((g) => g.liste.length);
  const rouges = groupes.find((g) => g.id === 'corriger')?.liste.length ?? 0,
    valides = groupes.find((g) => g.id === 'bon')?.liste.length ?? 0;
  return (
    <main className="page">
      <div className="tete">
        <div>
          <h1>
            {!d
              ? 'Audit'
              : rouges
                ? `${pluriel(rouges, 'point', 'points')} à corriger`
                : d.dernier
                  ? 'Rien à corriger dans ce qui est vérifié'
                  : 'Audit de la maison'}
          </h1>
          {!!d && (
            <p>
              <b className={valides ? 'au-valide' : 'font-semibold'}>
                {pluriel(valides, 'constat validé', 'constats validés')}
              </b>{' '}
              sur {d.constats.length}
            </p>
          )}
          <p className="doux petit">
            {lieu.nom}
            {d
              ? d.dernier
                ? `. La sonde est passée le ${quand.format(d.dernier)}.`
                : '. La sonde n’est pas encore passée.'
              : ''}
          </p>
        </div>
        <Button
          disabled={!d || !!d.enCours || !lieu.joignable}
          onClick={async () => {
            if ((await agir('scanner', { lieu: lieu.id })) !== false) relire();
          }}
        >
          {d?.enCours ? <LoaderCircle className="animate-spin" /> : <ShieldCheck />}
          {d?.enCours ? 'En cours…' : 'Lancer l’audit'}
        </Button>
      </div>

      {d && (
        <nav className="au-bilan" aria-label="Bilan de l’audit">
          {groupes.map((g) => (
            <button
              key={g.id}
              type="button"
              className={`au-${g.id}`}
              style={{ flexGrow: g.liste.length }}
              onClick={() =>
                document.getElementById(`audit-${g.id}`)?.scrollIntoView({
                  behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
                })
              }
            >
              <i aria-hidden />
              <b>{g.liste.length}</b>
              <span>{g.liste.length > 1 ? g.court : g.court.replace(/s$/, '')}</span>
            </button>
          ))}
        </nav>
      )}

      <div role="status" className="grid gap-3 empty:hidden">
        {d === undefined && <p className="doux">Chargement…</p>}
        {d === null && <p className="avis">Vigie ne répond pas. Nouvel essai dans quelques secondes.</p>}
        {d?.enCours && (
          <p className="avis">
            <LoaderCircle size={18} className="shrink-0 animate-spin" aria-hidden />
            <span>
              {muette
                ? 'La surveillance est arrêtée. L’audit reprendra à son retour.'
                : d.enCours === 'analyses'
                  ? `La sonde vérifie chaque appareil, environ une minute chacun. Il en reste ${d.reste}.`
                  : 'La sonde parcourt le réseau. Une dizaine de minutes, puis une minute par appareil.'}{' '}
              Les constats se mettent à jour au fur et à mesure.
            </span>
          </p>
        )}
        {d?.echec && !d.enCours && (
          <p className="avis al">
            <TriangleAlert size={18} className="shrink-0" aria-hidden />
            <span>Le dernier passage n’a pas abouti. {d.echec.erreur}</span>
          </p>
        )}
        {d && !d.enCours && !lieu.joignable && (
          <p className="avis">
            <TriangleAlert size={18} className="shrink-0" aria-hidden />
            <span>Cette maison est injoignable en ce moment. La sonde pourra passer à son retour.</span>
          </p>
        )}
      </div>

      {groupes.map((g) => (
        <section key={g.id} id={`audit-${g.id}`} className="grid gap-2.5">
          <div className="grid gap-0.5">
            <h2>{g.titre}</h2>
            {g.note && <p className="doux petit">{g.note}</p>}
          </div>
          <div className="bloc">
            {g.liste.map((c, i) => (
              <Ligne key={c.id} c={c} page={props} repondre={repondre} ouverte={g.id === 'corriger' && i === 0} />
            ))}
          </div>
        </section>
      ))}
      {d && (
        <p className="doux petit">
          Une aide pour ta maison, pas un certificat. Plusieurs de ces recommandations sont écrites pour des
          entreprises, et Vigie les adapte. Les appareils personnels sont laissés de côté, et aucun mot de passe n’est
          essayé.
        </p>
      )}
    </main>
  );
}
