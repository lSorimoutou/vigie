'use client';
import { ChevronRight, Search, SlidersHorizontal, X } from 'lucide-react';
import { useState } from 'react';
import { estAlerte } from '@/lib/alertes';
import {
  type AppareilCalcule,
  derriere,
  type Evenement,
  estPersonnel,
  filtrer,
  nommer,
  TYPES_EVENEMENT,
} from '@/lib/regles';
import { Reglage } from './fiche';
import { ChoixNiveau, Niveau, nomFiltre } from './regles';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { NativeSelect, NativeSelectOption } from './ui/native-select';

const jour = new Intl.DateTimeFormat('fr', { weekday: 'long', day: 'numeric', month: 'long' }),
  heure = new Intl.DateTimeFormat('fr', { hour: '2-digit', minute: '2-digit' });
const nomJour = (t: number) => {
  const j = new Date(t).toDateString();
  return j === new Date().toDateString()
    ? 'Aujourd’hui'
    : j === new Date(Date.now() - 864e5).toDateString()
      ? 'Hier'
      : jour.format(t);
};

export function Journaux({
  evts,
  apps,
  choisi,
  onChoisir,
  onTout,
  onAlerte,
}: {
  evts: Evenement[];
  apps: AppareilCalcule[];
  choisi: AppareilCalcule | undefined;
  onChoisir: (id: string | null) => void;
  onTout: () => void;
  onAlerte: (id: number) => void;
}) {
  const [q, setQ] = useState(''),
    [type, setType] = useState(''),
    [grav, setGrav] = useState(''),
    [filtres, setFiltres] = useState(false),
    [suite, setSuite] = useState(false),
    [ouvert, setOuvert] = useState(0);
  const parId = new Map(apps.map((a) => [a.id, a])),
    nom = (id: string) => parId.get(id)?.nom ?? 'Appareil retiré';
  const apres = choisi ? derriere(apps, choisi.id) : [],
    avecSuite = suite && apres.length > 0;
  const base = filtrer(evts, { ids: choisi && [choisi.id, ...(avecSuite ? apres.map((a) => a.id) : [])] }, nom),
    vus = filtrer(base, { type, grav, q }, nom);
  const jours = Map.groupBy(vus, (e) => nomJour(e.t));
  const pastille = (texte: string, oter: () => void, forte = false) => (
    <button
      key={texte}
      type="button"
      className={`pastille${forte ? ' forte' : ''}`}
      onClick={oter}
      aria-label={`Enlever le filtre ${texte}`}
    >
      <span>{texte}</span>
      <X size={15} aria-hidden />
    </button>
  );
  return (
    <div className="jx">
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Search size={18} className="pointer-events-none absolute left-3 top-3 text-muted-foreground" aria-hidden />
          <Input
            type="search"
            aria-label="Chercher dans les journaux"
            placeholder="Chercher"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="pl-10"
          />
        </div>
        <Button
          variant="outline"
          size="icon"
          onClick={() => setFiltres(!filtres)}
          aria-expanded={filtres}
          aria-label="Plus de filtres"
        >
          <SlidersHorizontal />
        </Button>
      </div>
      {filtres && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <NativeSelect className="w-full" aria-label="Type" value={type} onChange={(e) => setType(e.target.value)}>
              <NativeSelectOption value="">Tout type</NativeSelectOption>
              {TYPES_EVENEMENT.map((t) => (
                <NativeSelectOption key={t}>{t}</NativeSelectOption>
              ))}
            </NativeSelect>
            <ChoixNiveau valeur={grav} onChange={setGrav} tous="Tout niveau" />
          </div>
          {apres.length > 0 && (
            <Reglage titre="Montrer aussi les appareils derrière" actif={suite} onChange={setSuite} />
          )}
        </>
      )}
      {(choisi || type || grav) && (
        <div className="flex flex-wrap gap-1.5">
          {choisi && pastille(choisi.nom, () => onChoisir(null), true)}
          {avecSuite && pastille('Appareils derrière', () => setSuite(false))}
          {type && pastille(type, () => setType(''))}
          {grav && pastille(nomFiltre(grav), () => setGrav(''))}
        </div>
      )}
      {choisi && estPersonnel(choisi) && (
        <p className="avis">
          Appareil personnel : Vigie garde seulement la date de sa première apparition, et les alertes de sécurité.
          Jamais ses connexions, ses départs ni son volume.
        </p>
      )}
      <p className="doux petit" role="status">
        {vus.length
          ? `${vus.length} événement${vus.length > 1 ? 's' : ''}`
          : base.length
            ? 'Rien ne correspond à ces filtres.'
            : choisi
              ? `Aucun événement pour « ${choisi.nom} ».`
              : 'Aucun événement pour le moment.'}
      </p>
      {!vus.length && base.length > 0 && (
        <Button
          variant="outline"
          className="justify-self-start"
          onClick={() => {
            setQ('');
            setType('');
            setGrav('');
          }}
        >
          Enlever les autres filtres
        </Button>
      )}
      {[...jours].map(([j, liste]) => (
        <div key={j}>
          <h3 className="first-letter:uppercase">{j}</h3>
          <ul>
            {liste.map((e) => {
              const a = e.appareil ? parId.get(e.appareil) : undefined,
                [avant, fin = ''] = a ? e.titre.split(`{${a.id}}`) : [nommer(e.titre, nom)],
                deplie = ouvert === e.id;
              return (
                <li key={e.id} className="jl">
                  <span className="mono doux jl-h">{a && estPersonnel(a) ? '' : heure.format(e.t)}</span>
                  <div className="jl-corps">
                    {avant}
                    {a && (
                      <button
                        type="button"
                        className="jl-nom"
                        onClick={() => onChoisir(a.id)}
                        title="Montrer sur la carte"
                      >
                        {a.nom}
                      </button>
                    )}
                    {fin} {e.niveau > 0 && <Niveau n={e.niveau} />}
                    {deplie && <pre className="mono">{nommer(e.brut, nom)}</pre>}
                    {deplie && (estAlerte(e) || e.type === 'Honeypot') && (
                      <Button variant="outline" size="sm" onClick={() => onAlerte(e.id)}>
                        {estAlerte(e) ? 'Suivre l’alerte' : 'Voir l’événement'}
                      </Button>
                    )}
                  </div>
                  <button
                    type="button"
                    className={`jl-chev grid min-h-11 place-items-center${deplie ? ' ouvert' : ''}`}
                    onClick={() => setOuvert(deplie ? 0 : e.id)}
                    aria-expanded={deplie}
                    aria-label={`Détail : ${nommer(e.titre, nom)}`}
                  >
                    <ChevronRight size={18} className="ic" aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      <Button variant="ghost" className="justify-self-start" onClick={onTout}>
        Ouvrir tous les lieux
        <ChevronRight />
      </Button>
    </div>
  );
}
