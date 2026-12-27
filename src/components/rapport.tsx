'use client';
import { Check, Clock, Download, Mail } from 'lucide-react';
import { useState } from 'react';
import type { AFaire, Rapport } from '@/lib/rapport';
import { PERIODES, type Periode } from '@/lib/regles';
import { type PageProps, Retour, useLire } from './pages';
import { Button } from './ui/button';
import { ToggleGroup, ToggleGroupItem } from './ui/toggle-group';

/** « vigie-maison-des-tilleuls-2026-12-25.html » */
function telecharger(html: string, lieu: string) {
  const nom =
    lieu
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 40)
      .replace(/^-|-$/g, '') || 'lieu';
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' })),
    a = document.createElement('a');
  a.href = url;
  a.download = `vigie-${nom}-${new Intl.DateTimeFormat('sv', { dateStyle: 'short' }).format(new Date())}.html`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000); // Safari lit le fichier après le clic
}
const Partie = ({ titre, children }: { titre: string; children: React.ReactNode }) => (
  <section className="grid gap-2.5">
    <h2>{titre}</h2>
    {children}
  </section>
);

export function PageRapport({ lieu, etat, agir, aller, montrer }: PageProps) {
  const [periode, setPeriode] = useState<Periode>('mois'),
    [envoi, setEnvoi] = useState(false),
    c = etat.courriel;
  const { d } = useLire<{ rapport: Rapport; html: string }>('rapport', { lieu: lieu.id, periode }, 60_000),
    r = d?.rapport;
  const voir = (f: AFaire) => (f.page === 'carte' && f.id ? montrer(f.id) : aller(f.page, f.id));
  const envoyer = async () => {
    if (!c) {
      aller('reglages', 'alertes');
      return;
    }
    setEnvoi(true);
    await agir('envoyerRapport', { lieu: lieu.id, periode }, { texte: `Le rapport est parti vers ${c.vers}.` });
    setEnvoi(false);
  };
  return (
    <main className="page">
      <div className="tete">
        <div>
          <Retour />
          <h1>{r ? r.resume : d === null ? 'Rapport indisponible' : 'Rapport'}</h1>
          <p className="doux petit">{r ? `Bilan de « ${r.lieu} », ${r.date}.` : lieu.nom}</p>
        </div>
        {d && !d.rapport.vide && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={envoi} onClick={envoyer}>
              <Mail />
              {envoi ? 'Envoi…' : 'Recevoir par e-mail'}
            </Button>
            <Button variant="outline" onClick={() => telecharger(d.html, d.rapport.lieu)}>
              <Download />
              Télécharger
            </Button>
          </div>
        )}
      </div>
      <ToggleGroup
        aria-label="Période du rapport"
        value={[periode]}
        onValueChange={(v) => {
          if (v[0]) setPeriode(v[0] as Periode);
        }}
        className="w-fit rounded-[13px] border bg-muted p-[3px]"
      >
        {Object.entries(PERIODES).map(([id, p]) => (
          <ToggleGroupItem key={id} value={id}>
            {p.choix}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {d === undefined && (
        <p className="doux" role="status">
          Préparation du rapport…
        </p>
      )}
      {d === null && (
        <p className="avis" role="status">
          Vigie n’a pas pu préparer le rapport. Nouvel essai dans une minute.
        </p>
      )}
      {r?.vide && (
        <div className="bloc marge">
          <p>Vigie n’a encore rien vu de cette maison. Le rapport se remplira après le premier inventaire.</p>
        </div>
      )}
      {r && !r.vide && (
        <>
          <Partie titre="À faire, dans l’ordre">
            {r.aFaire.length ? (
              <ol className="bloc">
                {r.aFaire.map((f, i) => (
                  <li key={i} className="rang items-start!">
                    <b className="w-6 shrink-0 text-xl leading-tight" aria-hidden>
                      {i + 1}
                    </b>
                    <span className="corps">
                      {f.titre}
                      <small>{f.detail}</small>
                    </span>
                    <Button variant="outline" aria-label={`Voir : ${f.titre}`} onClick={() => voir(f)}>
                      Voir
                    </Button>
                  </li>
                ))}
              </ol>
            ) : (
              <div className="bloc marge">
                <p>Rien à faire pour l’instant.</p>
              </div>
            )}
          </Partie>
          <Partie titre={`État sur ${r.periode}`}>
            <div className="bloc marge">
              <dl className="grid grid-cols-3 gap-3">
                {r.chiffres.map((x) => (
                  <div key={x.nom} className="flex flex-col-reverse justify-end">
                    <dt className="doux petit">{x.nom}</dt>
                    <dd className="text-[26px] leading-tight font-semibold tracking-tight">{x.n}</dd>
                  </div>
                ))}
              </dl>
            </div>
            {r.importants.length ? (
              <div className="bloc defile">
                <table className="tab">
                  <thead>
                    <tr>
                      <th scope="col">Appareil important</th>
                      <th scope="col">En ce moment</th>
                      <th scope="col">Pannes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.importants.map((a, i) => (
                      <tr key={i}>
                        <th scope="row">{a.nom}</th>
                        <td>{a.etat}</td>
                        <td>{a.pannes}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="bloc marge">
                <p>Aucun appareil n’est marqué « Important ». Le réglage est dans la fiche de chaque appareil.</p>
              </div>
            )}
          </Partie>
          <Partie titre="Vitesse">
            <div className="bloc marge grid gap-2">
              {r.vitesse.map((x) => (
                <p key={x}>{x}</p>
              ))}
            </div>
          </Partie>
          <Partie titre="Mises à jour automatiques">
            {r.majAuto.length ? (
              <ul className="bloc">
                {r.majAuto.map((x, i) => (
                  <li key={i} className="rang">
                    {x.fait ? (
                      <Check size={18} className="shrink-0" aria-hidden />
                    ) : (
                      <Clock size={18} className="shrink-0" aria-hidden />
                    )}
                    <span className="corps">
                      {x.noms}
                      <small>{x.detail}</small>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="bloc marge">
                <p>Aucun objet à suivre pour l’instant.</p>
              </div>
            )}
          </Partie>
          <Partie titre="Ce que ce rapport ne sait pas">
            <ul className="bloc marge grid gap-2">
              {r.limites.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </Partie>
          <p className="doux petit">Les appareils personnels ne figurent pas dans les rapports.</p>
        </>
      )}
    </main>
  );
}
