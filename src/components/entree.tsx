'use client';
import { useState } from 'react';
import { Logo } from '@/components/icones';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

/** `premiere` : personne n'a encore choisi de mot de passe. */
export function Connexion({ premiere, minimum }: { premiere: boolean; minimum: number }) {
  const [erreur, setErreur] = useState(''),
    [attente, setAttente] = useState(false);
  async function entrer(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.currentTarget));
    if (premiere && d.motDePasse !== d.encore) return setErreur('Les deux mots de passe sont différents.');
    setAttente(true);
    setErreur('');
    const r = await fetch('/api/connexion', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ motDePasse: d.motDePasse, code: d.code }),
    }).catch(() => null);
    if (r?.ok) {
      location.replace('/');
      return;
    }
    setErreur((await r?.json().catch(() => null))?.erreur ?? 'Le serveur ne répond pas.');
    setAttente(false);
  }
  const champ = 'grid gap-1.5 text-[13px] text-muted-foreground';
  return (
    <main className="grid min-h-dvh place-items-center p-5">
      <form onSubmit={entrer} className="grid w-full max-w-80 gap-4">
        <div className="flex items-center gap-2.5 text-xl font-bold tracking-tight">
          <Logo />
          Vigie
        </div>
        {premiere && (
          <>
            <p className="text-sm">Bienvenue. Choisis le mot de passe qui ouvrira Vigie.</p>
            <label className={champ}>
              Code d’installation
              <Input
                name="code"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                autoFocus
                required
                maxLength={20}
                aria-describedby="aide-code"
              />
              <span id="aide-code">
                Il est dans les journaux du serveur : <code className="mono">docker compose logs web</code>
              </span>
            </label>
          </>
        )}
        <label className={champ}>
          {premiere ? `Nouveau mot de passe, ${minimum} signes au moins` : 'Mot de passe'}
          <Input
            name="motDePasse"
            type="password"
            autoComplete={premiere ? 'new-password' : 'current-password'}
            autoFocus={!premiere}
            required
            minLength={premiere ? minimum : undefined}
            maxLength={200}
            aria-invalid={!!erreur}
            aria-describedby="erreur"
          />
        </label>
        {premiere && (
          <label className={champ}>
            Le même, encore une fois
            <Input name="encore" type="password" autoComplete="new-password" required maxLength={200} />
          </label>
        )}
        <p id="erreur" role="alert" className="text-sm text-destructive empty:hidden">
          {erreur}
        </p>
        <Button type="submit" disabled={attente}>
          {premiere ? 'Choisir ce mot de passe' : 'Entrer'}
        </Button>
      </form>
    </main>
  );
}
