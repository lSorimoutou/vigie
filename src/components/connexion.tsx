'use client';
import { CircleX, Gauge, Info, LoaderCircle } from 'lucide-react';
import type { EtatConnexion, Mesure } from '@/lib/connexion';
import { type PageProps, Retour, useLire } from './pages';
import { Button } from './ui/button';

const quand = new Intl.DateTimeFormat('fr', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

const Chiffre = ({ nom, valeur, habitude }: { nom: string; valeur: string; habitude: string | null | undefined }) => (
  <div className="grid content-start gap-0.5 p-5">
    <h2 className="text-[13px]! text-muted-foreground">{nom}</h2>
    <p className="text-[34px] leading-[1.15] font-semibold tracking-tight">{valeur}</p>
    <p className="petit doux">{habitude ? `D’habitude : ${habitude}` : 'Habitude pas encore connue'}</p>
  </div>
);
/** Le même chiffre n'a pas le même sens selon l'endroit d'où il est pris. */
function Explication({ m }: { m: Mesure }) {
  return (
    <p className="avis">
      <Info size={18} className="mt-0.5 shrink-0" aria-hidden />
      <span>
        {m.debit === null ? (
          `${m.source === 'agent' ? 'L’agent n’a pas pu mesurer le débit.' : 'La box sert trop peu de données pour mesurer le débit honnêtement.'} La latence et les pertes restent justes.`
        ) : m.source === 'agent' ? (
          <>
            Ce débit a été mesuré dans la maison, par l’agent. C’est celui de <b>la connexion de la maison</b>, pas
            celui de ton accès à distance.
          </>
        ) : (
          <>
            Ce débit, approché, est mesuré entre Vigie et la box. C’est celui de <b>ton accès à la maison</b>, pas celui
            de la fibre. Avec un agent sur place, Vigie mesure le vrai débit.
          </>
        )}
      </span>
    </p>
  );
}

export function PageConnexion({ lieu, agir, muette }: PageProps) {
  const { d, relire } = useLire<EtatConnexion>('connexion', { lieu: lieu.id }, 3000);
  const m = d?.derniere,
    h = d?.habitude,
    melange = !!m && d.historique.some((x) => x.source !== m.source);
  const injoignable = lieu.acces === 'relais' && !lieu.joignable;
  return (
    <main className="page">
      <div className="tete">
        <div>
          <Retour />
          <h1>
            {d ? (d.enCours && !m ? 'Test en cours' : d.titre) : d === null ? 'Mesures indisponibles' : 'Connexion'}
          </h1>
          <p className="doux petit">
            {lieu.nom}
            {m ? `, ${quand.format(m.t)}` : ''}
          </p>
        </div>
        <Button
          disabled={!d || !!d.enCours || injoignable}
          onClick={async () => {
            if ((await agir('tester', { lieu: lieu.id })) !== false) relire();
          }}
        >
          {d?.enCours ? <LoaderCircle className="animate-spin" /> : <Gauge />}
          {d?.enCours ? 'Test en cours' : 'Tester maintenant'}
        </Button>
      </div>

      <div role="status" className="grid gap-3 empty:hidden">
        {d === undefined && <p className="doux">Chargement…</p>}
        {d === null && <p className="avis">Vigie ne répond pas. Nouvel essai dans quelques secondes.</p>}
        {d?.enCours && (
          <p className="avis">
            <span>
              {muette
                ? 'La surveillance est arrêtée. Le test partira quand elle reprendra.'
                : d.enCours === 'attente'
                  ? lieu.taches.some((t) => t.genre !== 'connexion' && t.etat === 'encours')
                    ? 'Un scan ou une analyse est en cours. Le test part juste après, dans une dizaine de minutes au plus.'
                    : 'Le test part dans quelques secondes.'
                  : 'Mesure en cours. Il faut environ 20 secondes.'}
              {m && ' En attendant, voici la mesure précédente.'}
            </span>
          </p>
        )}
        {d && injoignable && (
          <p className="avis">
            <span>
              La maison est injoignable en ce moment, sans doute parce que le relais, la box ou le serveur de Vigie
              n’est plus relié. Le test sera possible dès qu’elle répondra.
            </span>
          </p>
        )}
        {d?.echec && !d.enCours && (
          <p className="avis al">
            <CircleX size={18} className="mt-0.5 shrink-0" aria-hidden />
            <span>
              <b>Le dernier test a échoué</b>, {quand.format(d.echec.t)}. {d.echec.erreur}
              {m && ' Les chiffres ci-dessous sont ceux d’avant.'}
            </span>
          </p>
        )}
      </div>

      {d && !m && !d.enCours && !d.echec && (
        <div className="bloc marge">
          <p>
            Lance un premier test pour connaître la latence, les pertes et le débit. Après quelques tests, Vigie dira si
            la connexion est comme d’habitude.
          </p>
        </div>
      )}
      {d && m && (
        <>
          <section
            className="bloc grid grid-cols-[repeat(auto-fit,minmax(min(200px,100%),1fr))]"
            aria-label="Dernière mesure"
          >
            <Chiffre nom="Latence" valeur={`${m.latence} ms`} habitude={h && `${h.latence} ms`} />
            <Chiffre nom="Pertes" valeur={`${m.pertes} %`} habitude={h && `${h.pertes} %`} />
            <Chiffre
              nom={m.source === 'agent' ? 'Débit de la maison' : 'Débit de ton accès'}
              valeur={m.debitTexte}
              habitude={h?.debitTexte}
            />
          </section>
          <Explication m={m} />
          <section className="grid gap-2.5">
            <h2>Mesures précédentes</h2>
            {d.historique.length ? (
              <div className="bloc defile">
                <table className="tab">
                  <thead>
                    <tr>
                      <th scope="col">Quand</th>
                      <th scope="col">Latence</th>
                      <th scope="col">Pertes</th>
                      <th scope="col">Débit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.historique.map((x) => (
                      <tr key={x.t}>
                        <th scope="row">
                          {quand.format(x.t)}
                          {melange && (
                            <small className="doux block font-normal">
                              {x.source === 'agent' ? 'Dans la maison' : 'Par le VPN'}
                            </small>
                          )}
                        </th>
                        <td>{x.latence} ms</td>
                        <td>{x.pertes} %</td>
                        <td>{x.debitTexte}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="bloc marge">
                <p className="doux">C’est la première mesure. Les suivantes s’ajouteront ici.</p>
              </div>
            )}
          </section>
        </>
      )}
    </main>
  );
}
