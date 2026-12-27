'use client';
// Les formulaires, partagés par la carte et les réglages.
import { useState } from 'react';
import type { EtatComplet } from '@/lib/etat';
import { Reglage } from './fiche';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { NativeSelect, NativeSelectOption } from './ui/native-select';

const ETIQ = 'grid gap-1.5 text-[13px] text-muted-foreground';
export function FormMotDePasse({ onValider }: { onValider: (d: Record<string, unknown>) => Promise<unknown> }) {
  const [envoi, setEnvoi] = useState(false);
  return (
    <form
      className="grid gap-3.5"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = Object.fromEntries(new FormData(e.currentTarget));
        setEnvoi(true);
        await onValider(f);
        setEnvoi(false);
      }}
    >
      <label className={ETIQ}>
        Mot de passe actuel
        <Input name="motDePasse" type="password" required maxLength={200} autoComplete="current-password" />
      </label>
      <label className={ETIQ}>
        Nouveau mot de passe, 12 signes au moins
        <Input name="nouveau" type="password" required minLength={12} maxLength={200} autoComplete="new-password" />
      </label>
      <Button type="submit" className="justify-self-start" disabled={envoi}>
        Changer
      </Button>
      <p className="doux petit">Tu te reconnectes ensuite avec le nouveau, sur chaque appareil.</p>
    </form>
  );
}
export function FormMail({
  c,
  onValider,
  onArreter,
}: {
  c: EtatComplet['courriel'];
  onValider: (d: Record<string, unknown>) => Promise<unknown>;
  onArreter: () => void;
}) {
  const [envoi, setEnvoi] = useState(false);
  return (
    <form
      className="grid gap-3.5"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = Object.fromEntries(new FormData(e.currentTarget));
        setEnvoi(true);
        await onValider({ ...f, fuseau: Intl.DateTimeFormat().resolvedOptions().timeZone });
        setEnvoi(false);
      }}
    >
      {c?.erreur && <p className="text-sm act-al">{c.erreur}</p>}
      <label className={ETIQ}>
        Adresse d’envoi
        <Input
          name="utilisateur"
          type="email"
          required
          maxLength={200}
          defaultValue={c?.utilisateur}
          autoComplete="off"
        />
      </label>
      <label className={ETIQ}>
        Mot de passe d’envoi
        <Input
          name="motDePasse"
          type="password"
          required={!c}
          maxLength={200}
          autoComplete="new-password"
          placeholder={c ? 'Inchangé' : ''}
        />
        <span>Avec Gmail : un mot de passe d’application, pas celui de ton compte.</span>
      </label>
      <label className={ETIQ}>
        Envoyer les alertes à
        <Input
          name="vers"
          type="email"
          maxLength={200}
          defaultValue={c?.vers}
          placeholder="La même adresse"
          autoComplete="off"
        />
      </label>
      <div className="grid grid-cols-[1fr_96px] gap-2">
        <label className={ETIQ}>
          Serveur d’envoi
          <Input
            name="serveur"
            required
            maxLength={200}
            defaultValue={c?.serveur ?? 'smtp.gmail.com'}
            className="font-mono"
          />
        </label>
        <label className={ETIQ}>
          Port
          <NativeSelect name="port" className="w-full" defaultValue={c?.port ?? 465}>
            <NativeSelectOption value={465}>465</NativeSelectOption>
            <NativeSelectOption value={587}>587</NativeSelectOption>
          </NativeSelect>
        </label>
      </div>
      <Button type="submit" disabled={envoi}>
        {envoi ? 'Envoi de l’essai…' : c ? 'Envoyer un essai et enregistrer' : 'Envoyer un essai et activer'}
      </Button>
      {c && (
        <Button type="button" variant="ghost" onClick={onArreter}>
          Arrêter les alertes
        </Button>
      )}
    </form>
  );
}

export function FormLieu({
  nom,
  bouton,
  onValider,
}: {
  nom?: string;
  bouton: string;
  onValider: (d: { nom: string; plage: string; acces: string; site: string; prevenue: boolean }) => void;
}) {
  const [prevenue, setPrevenue] = useState(false),
    [acces, setAcces] = useState('relais'),
    nouveau = nom === undefined;
  return (
    <form
      className="grid gap-3.5"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        onValider({
          nom: String(f.get('nom')),
          plage: String(f.get('plage')),
          acces,
          site: String(f.get('site') ?? ''),
          prevenue,
        });
      }}
    >
      <label className="grid gap-1.5 text-[13px] text-muted-foreground">
        Nom du lieu
        <Input name="nom" required maxLength={60} defaultValue={nom} placeholder="Maison de…" />
      </label>
      {nouveau && (
        <>
          <label className="grid gap-1.5 text-[13px] text-muted-foreground">
            Adresses du réseau
            <Input name="plage" required defaultValue="192.168.1.0/24" className="font-mono" />
          </label>
          <label className={ETIQ}>
            Comment Vigie voit la maison
            <NativeSelect className="w-full" value={acces} onChange={(e) => setAcces(e.target.value)}>
              <NativeSelectOption value="relais">Directement</NativeSelectOption>
              <NativeSelectOption value="agent">Par un agent installé sur place</NativeSelectOption>
            </NativeSelect>
            <span>
              {acces === 'relais'
                ? 'Vigie est installée dans cette maison, ou la joint par un VPN comme Tailscale ou WireGuard.'
                : 'Vigie est ailleurs. Un petit programme observe la maison et l’appelle.'}
            </span>
          </label>
          {acces === 'relais' && (
            <details className="text-[13px] text-muted-foreground">
              <summary>Une autre maison a déjà ces adresses</summary>
              <label className={ETIQ}>
                Numéro de site 4via6
                <Input name="site" type="number" min={0} max={65535} className="font-mono" />
                <span>
                  Avec Tailscale seulement : le même que dans la route 4via6 annoncée par le relais. Le guide explique
                  comment faire.
                </span>
              </label>
            </details>
          )}
          <Reglage
            titre="Les habitants sont prévenus"
            detail="À faire avant de surveiller un lieu."
            actif={prevenue}
            onChange={setPrevenue}
          />
        </>
      )}
      <Button type="submit" disabled={nouveau && !prevenue}>
        {bouton}
      </Button>
    </form>
  );
}
