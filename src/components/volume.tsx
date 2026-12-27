'use client';
import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import type { EtatComplet } from '@/lib/etat';
import { type Appareil, comptable, estPersonnel, type JourVolume, taille } from '@/lib/regles';
import { Button } from './ui/button';
import { ToggleGroup, ToggleGroupItem } from './ui/toggle-group';

type Sens = 'envoye' | 'recu';
const long = new Intl.DateTimeFormat('fr', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const NOMS: Record<number, [string, string]> = { 5: ['Hier', 'Hier'], 6: ['Auj.', 'Aujourd’hui'] };
const chiffre = (v: number | null) => (v === null ? 'Aucun chiffre' : taille(v));

/** Un total par jour sur 7 jours. Le jour signalé s'ouvre de lui-même ; le tableau donne les mêmes chiffres sans la courbe. */
function Semaine({ jours }: { jours: JourVolume[] }) {
  const [sens, setSens] = useState<Sens>('envoye'),
    [choisi, setChoisi] = useState<number | null>(null);
  const alerte = (k: number) => sens === 'envoye' && jours[k].signale; // seul l'envoi est surveillé
  const nom = (k: number) => NOMS[k]?.[1] ?? long.format(Date.parse(jours[k].jour)),
    mot = sens === 'envoye' ? 'envoyés' : 'reçus';
  const i = choisi ?? (sens === 'envoye' && jours.some((j) => j.signale) ? jours.findLastIndex((j) => j.signale) : 6),
    v = jours[i][sens];
  const max = Math.max(1, ...jours.map((j) => j[sens] ?? 0)),
    habitude = (jours[i].habitude ?? jours[6].habitude)?.[sens];
  return (
    <>
      <div className="flex items-start justify-between gap-2">
        <p className="act-val" aria-live="polite">
          {chiffre(v)}
          <small>
            {v === null ? '' : `${mot} `}
            {i > 4 ? nom(i).toLowerCase() : `le ${nom(i)}`}
            {i === 6 && v !== null ? ', pour l’instant' : ''}
          </small>
        </p>
        <ToggleGroup
          aria-label="Sens du trafic"
          value={[sens]}
          onValueChange={(x) => {
            if (x[0]) {
              setSens(x[0] as Sens);
              setChoisi(null);
            }
          }}
          className="rounded-[13px] border bg-muted p-[3px]"
          spacing={0.5}
        >
          <ToggleGroupItem value="envoye">Envoyé</ToggleGroupItem>
          <ToggleGroupItem value="recu">Reçu</ToggleGroupItem>
        </ToggleGroup>
      </div>
      <p className={`petit ${alerte(i) ? 'act-al' : 'doux'}`}>
        {habitude === undefined
          ? 'L’habitude sera connue après 5 jours complets.'
          : alerte(i) && habitude > 0
            ? `${Math.round(v! / habitude)} fois plus que d’habitude (environ ${taille(habitude)} par jour).`
            : `${alerte(i) ? 'Inhabituel. ' : ''}D’habitude, environ ${taille(habitude)} par jour.`}
      </p>
      <div
        className="act-barres"
        role="group"
        aria-label={`Volume des 7 derniers jours, ${sens === 'envoye' ? 'envoyé' : 'reçu'}`}
      >
        {jours.map((j, k) => (
          <button
            key={j.jour}
            type="button"
            className={`act-col${alerte(k) ? ' al' : ''}${k === i ? ' ici' : ''}`}
            aria-pressed={k === i}
            onClick={() => setChoisi(k)}
            aria-label={`${nom(k)} : ${chiffre(j[sens])}${j[sens] === null ? '' : ` ${mot}`}${alerte(k) ? ', inhabituel' : ''}`}
          >
            <span className="act-piste">
              {j[sens] !== null && (
                <span className="act-barre" style={{ height: `${Math.max(3, (j[sens]! / max) * 100)}%` }} />
              )}
            </span>
            <span>{NOMS[k]?.[0] ?? Number(j.jour.slice(8))}</span>
          </button>
        ))}
      </div>
      <details>
        <summary className="text-sm">
          Voir les chiffres
          <ChevronRight size={18} className="chev" aria-hidden />
        </summary>
        <table className="act-tab">
          <thead>
            <tr>
              <th scope="col">Jour</th>
              <th scope="col">Envoyé</th>
              <th scope="col">Reçu</th>
            </tr>
          </thead>
          <tbody>
            {jours.map((j, k) => (
              <tr key={j.jour}>
                <th scope="row">{nom(k)}</th>
                <td>{chiffre(j.envoye)}</td>
                <td>{chiffre(j.recu)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      <p className="doux petit">
        Compté par la box, valeurs approximatives. Un total par jour, jamais les sites ni le contenu.
      </p>
    </>
  );
}

export type LiveboxEtat = EtatComplet['lieux'][number]['livebox'];
export function Volume({
  a,
  jours,
  livebox,
  relais,
  onRelier,
}: {
  a: Appareil;
  jours?: JourVolume[];
  livebox: LiveboxEtat;
  relais: boolean;
  onRelier: () => void;
}) {
  const coupee = !livebox || livebox.etat === 'arret';
  const non = estPersonnel(a)
    ? 'Appareil personnel : Vigie ne compte pas son volume.'
    : a.nouveau || a.type === 'inconnu'
      ? 'Dis d’abord ce que c’est. Vigie ne compte jamais un téléphone ni un ordinateur personnel.'
      : !comptable(a)
        ? 'Le volume est compté pour les objets connectés seulement.'
        : !relais
          ? 'Le volume se lit sur la box, que Vigie doit joindre directement. Ce lieu passe par un agent.'
          : '';
  const chiffres = !non && jours?.some((j) => j.envoye || j.recu);
  const note =
    non ||
    (coupee
      ? livebox?.erreur ||
        (chiffres
          ? 'Le comptage est arrêté.'
          : 'La box peut compter ce que cet objet envoie et reçoit. Il faut d’abord la relier.')
      : livebox.erreur
        ? livebox.erreur
        : !livebox.volume
          ? 'Le volume par objet est coupé dans les réglages de la box.'
          : chiffres
            ? ''
            : livebox.etat === 'essai'
              ? 'Essai de la box en cours.'
              : !a.ip
                ? 'Sans adresse IP, la box ne peut pas le retrouver.'
                : 'Pas encore de chiffres pour cet objet. La box est lue une fois par heure.');
  return (
    <section>
      <h2>Volume, 7 derniers jours</h2>
      {chiffres && <Semaine jours={jours!} />}
      {note && <p className={`petit ${!non && coupee && livebox?.erreur ? 'act-al' : 'doux'}`}>{note}</p>}
      {!non && coupee && (
        <Button variant="outline" onClick={onRelier}>
          Relier la box
        </Button>
      )}
    </section>
  );
}
