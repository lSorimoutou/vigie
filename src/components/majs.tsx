'use client';
import { Check, ChevronRight, Clock, Radar } from 'lucide-react';
// Réglages, Mises à jour : la machine de l'agent, puis les objets que la famille met à jour elle-même.
import { useRef, useState } from 'react';
import { aVerifier, etapes, messageFamille, noterVerifiee, suivi, verifiee } from '@/lib/majs';
import { copier, EtatLinux } from './agents';
import type { PageProps } from './pages';
import { Button } from './ui/button';
import { NativeSelect, NativeSelectOption } from './ui/native-select';

const date = new Intl.DateTimeFormat('fr', { dateStyle: 'long', timeZone: 'UTC' });
type App = PageProps['etat']['appareils'][number];

function Objet({ a, t, agir }: { a: App; t: number; agir: PageProps['agir'] }) {
  const [copie, setCopie] = useState<'' | 'oui' | 'main'>(''),
    zone = useRef<HTMLParagraphElement>(null),
    v = verifiee(a),
    faire = aVerifier(a, t);
  const verifier = () =>
    agir(
      'modifier',
      { id: a.id, patch: { champs: noterVerifiee(a.champs, new Intl.DateTimeFormat('sv').format(new Date())) } },
      {
        texte: `« ${a.nom} » est vérifié. Rappel dans six mois.`,
        annuler: () => {
          agir('modifier', { id: a.id, patch: { champs: a.champs } }, { texte: 'Annulé.' });
        },
      },
    );
  return (
    <details>
      <summary className="px-4 py-2.5">
        {faire ? (
          <Clock size={18} strokeWidth={1.75} className="flex-none" aria-hidden />
        ) : (
          <Check size={18} strokeWidth={1.75} className="flex-none" aria-hidden />
        )}
        <span className="corps">
          {a.nom}
          <small>
            {!v
              ? 'Pas encore vérifié.'
              : `${faire ? 'À revérifier, la dernière fois c’était' : 'Vérifié'} le ${date.format(Date.parse(v))}.`}
          </small>
        </span>
        <ChevronRight size={18} className="chev" aria-hidden />
      </summary>
      <div className="grid gap-3.5 px-4 pb-4">
        <ol className="grid list-decimal gap-1.5 pt-1 pl-7">
          {etapes(a.type)!.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ol>
        {copie === 'main' && (
          <p className="petit" role="status">
            Le message est sélectionné : copie-le à la main.
          </p>
        )}
        <p
          ref={zone}
          className={copie === 'main' ? 'petit whitespace-pre-wrap select-all' : 'sr-only'}
          aria-hidden={copie !== 'main'}
        >
          {messageFamille(a)}
        </p>
        <div className="flex flex-wrap gap-2.5">
          <Button onClick={verifier}>C’est vérifié</Button>
          <Button
            variant="outline"
            onClick={async () => setCopie((await copier(messageFamille(a), zone.current)) ? 'oui' : 'main')}
          >
            {copie === 'oui' ? 'Message copié' : 'Copier le message pour la famille'}
          </Button>
        </div>
      </div>
    </details>
  );
}

export function Majs({ etat, lieu, choisirLieu, agir }: PageProps) {
  const objets = etat.appareils.filter((a) => a.lieu === lieu.id && suivi(a)),
    t = etat.maintenant,
    faire = objets.filter((a) => aVerifier(a, t)),
    faits = objets.filter((a) => !aVerifier(a, t));
  const agents = etat.agents.filter((a) => a.lieu === lieu.id);
  return (
    <>
      {etat.lieux.length > 1 && (
        <NativeSelect
          className="w-full"
          aria-label="Lieu"
          value={lieu.id}
          onChange={(e) => choisirLieu(e.target.value)}
        >
          {etat.lieux.map((l) => (
            <NativeSelectOption key={l.id} value={l.id}>
              {l.nom}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      )}
      <p className="doux">
        Un objet à jour est plus dur à pirater. Vigie ne peut pas le faire à ta place : elle te le rappelle, et prépare
        le message à envoyer.
      </p>
      {agents.length > 0 && (
        <section className="grid gap-2.5">
          <h2>Machine de l’agent</h2>
          <div className="bloc">
            {agents.map((a) => (
              <div key={a.id} className="rang">
                <Radar size={18} strokeWidth={1.75} className="flex-none" aria-hidden />
                <span className="corps">
                  {a.nom}
                  <EtatLinux l={a.linux} t={t} />
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
      {faire.length > 0 && (
        <section className="grid gap-2.5">
          <h2>À vérifier</h2>
          <div className="bloc">
            {faire.map((a) => (
              <Objet key={a.id} a={a} t={t} agir={agir} />
            ))}
          </div>
        </section>
      )}
      {faits.length > 0 && (
        <section className="grid gap-2.5">
          <h2>Vérifiés</h2>
          <div className="bloc">
            {faits.map((a) => (
              <Objet key={a.id} a={a} t={t} agir={agir} />
            ))}
          </div>
        </section>
      )}
      {!objets.length && (
        <p className="bloc marge">
          Aucun objet à suivre pour l’instant. Un objet arrive ici une fois reconnu sur la carte.
        </p>
      )}
      <p className="doux petit">
        Les téléphones, tablettes et ordinateurs n’y sont pas : c’est l’affaire de leur propriétaire.
      </p>
    </>
  );
}
