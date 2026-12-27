'use client';
import { ChevronRight, LoaderCircle, Radar, ShieldCheck, TriangleAlert } from 'lucide-react';
import { useEffect } from 'react';
import { duree } from '@/lib/regles';
import type { LectureScan, LigneScan } from '@/lib/scan';
import { type PageProps, Retour, useLire } from './pages';
import { Button } from './ui/button';

const quand = new Intl.DateTimeFormat('fr', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

function Ports({ l }: { l: LigneScan }) {
  if (!l.ports.length) return <span className="doux">{l.quand ? 'Aucun n’a répondu' : 'Pas encore analysé'}</span>;
  return (
    <ul className="grid gap-1">
      {l.ports.map((p) => (
        <li key={`${p.protocole}/${p.port}`} className={p.risque === 'revoir' ? 'act-al' : ''}>
          <span className="mono">
            {p.port}
            {p.protocole === 'udp' ? ' (UDP)' : ''}
          </span>{' '}
          {p.nom}
          {p.risque === 'revoir' ? ', à revoir' : ''}
        </li>
      ))}
    </ul>
  );
}

export function PageScan({ etat, lieu, agir, muette, nom }: PageProps) {
  const { d, relire } = useLire<LectureScan>('scan', { lieu: lieu.id }, 5000),
    agent = d?.derniere?.essayees === null;
  const actif = lieu.taches.some((t) => t.genre === 'scan'); // l'état général arrive à part : dès qu'il change, on relit
  useEffect(() => {
    relire();
  }, [actif, relire]);
  const injoignable = !lieu.joignable,
    sansAgent =
      lieu.acces === 'agent' &&
      !etat.agents.some((g) => g.lieu === lieu.id && g.vu && etat.maintenant - g.vu < 180_000);
  const total = d?.lignes.reduce((n, l) => n + l.ports.length, 0) ?? 0,
    rouges = d?.lignes.filter((l) => l.ports.some((p) => p.risque === 'revoir')).length ?? 0;
  const pluriel = (n: number, un: string, des: string) => `${n} ${n > 1 ? des : un}`;
  return (
    <main className="page">
      <div className="tete">
        <div>
          <Retour />
          <h1>
            {d
              ? d.enCours
                ? 'Scan en cours'
                : !total
                  ? 'Scan du réseau'
                  : `${pluriel(total, 'port ouvert', 'ports ouverts')}${rouges ? `, ${pluriel(rouges, 'appareil', 'appareils')} à revoir` : ', rien à revoir'}`
              : 'Scan du réseau'}
          </h1>
          <p className="doux petit">
            {lieu.nom}
            {d?.derniere
              ? `, dernier scan le ${quand.format(d.derniere.fini)}. Le suivant part seul, 24 heures après.`
              : '. Un scan part seul chaque jour.'}
          </p>
        </div>
        <Button
          disabled={!d || !!d.enCours || injoignable}
          onClick={async () => {
            if ((await agir('scanner', { lieu: lieu.id })) !== false) relire();
          }}
        >
          {d?.enCours ? <LoaderCircle className="animate-spin" /> : <Radar />}
          {d?.enCours ? 'En cours…' : 'Scanner maintenant'}
        </Button>
      </div>

      <div role="status" className="grid gap-3 empty:hidden">
        {d === undefined && <p className="doux">Chargement…</p>}
        {d === null && <p className="avis">Vigie ne répond pas. Nouvel essai dans quelques secondes.</p>}
        {d?.enCours && (
          <p className="avis">
            <LoaderCircle size={18} className="shrink-0 animate-spin" aria-hidden />
            <span>
              {muette
                ? 'La surveillance est arrêtée. Le scan reprendra à son retour.'
                : sansAgent
                  ? 'L’agent de cette maison ne répond pas. Le scan reprendra à son retour.'
                  : d.enCours === 'attente'
                    ? 'Le scan commence dans quelques secondes.'
                    : d.enCours === 'recherche'
                      ? 'Vigie essaie chaque adresse sans fiche, sans ping. Une dizaine de minutes.'
                      : `Chaque appareil est analysé à son tour, environ une minute chacun. Il en reste ${d.reste}.`}{' '}
              Tu peux quitter cette page.
            </span>
          </p>
        )}
        {d?.echec && !d.enCours && (
          <p className="avis al">
            <TriangleAlert size={18} className="shrink-0" aria-hidden />
            <span>
              Le dernier essai, le {quand.format(d.echec.fini)}, n’a pas abouti. {d.echec.erreur}
            </span>
          </p>
        )}
        {d && !d.enCours && injoignable && (
          <p className="avis">
            <TriangleAlert size={18} className="shrink-0" aria-hidden />
            <span>Cette maison est injoignable en ce moment. Le scan sera possible à son retour.</span>
          </p>
        )}
      </div>

      {d && (
        <section className="grid gap-2.5">
          <h2>Appareils et ports ouverts</h2>
          <div className="bloc defile">
            <table className="tab">
              <thead>
                <tr>
                  <th scope="col">Appareil</th>
                  <th scope="col">Ports ouverts</th>
                  <th scope="col">Vérifié</th>
                </tr>
              </thead>
              <tbody>
                {d.lignes.map((l) => (
                  <tr key={l.id}>
                    <th scope="row">
                      <a href={`#/analyse/${l.id}`} className="-my-2.5 inline-flex min-h-11 items-center gap-1">
                        {nom(l.id)}
                        <ChevronRight size={16} aria-hidden />
                      </a>
                      <small className="mono doux block font-normal">{l.ip}</small>
                    </th>
                    <td>
                      <Ports l={l} />
                    </td>
                    <td className="doux">{l.quand ? quand.format(l.quand) : 'Jamais'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {d?.derniere && !agent && !d.enCours && (
        <p className="doux petit">
          {d.derniere.essayees} adresses sans fiche essayées,{' '}
          {d.derniere.nouveaux
            ? pluriel(d.derniere.nouveaux, 'nouvel objet trouvé', 'nouveaux objets trouvés')
            : 'aucun nouvel objet'}
          . Recherche faite en {duree(d.derniere.dureeMs)}, avant les analyses.
        </p>
      )}
      {d && (
        <p className="avis">
          <ShieldCheck size={18} className="shrink-0" aria-hidden />
          <span>
            {d.proteges
              ? `${pluriel(d.proteges, 'appareil personnel est laissé', 'appareils personnels sont laissés')} de côté, faute d’accord. `
              : ''}
            Seuls une centaine de ports TCP courants sont essayés, pas les 65 535. Aucun mot de passe n’est essayé.
          </span>
        </p>
      )}
    </main>
  );
}
