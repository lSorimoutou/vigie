'use client';
import { ChevronLeft } from 'lucide-react';
// Les écrans autres que la carte. L'adresse porte la page : #/analyse/<id>, #/reglages/agents…
import { useCallback, useEffect, useRef, useState } from 'react';
import type { EtatComplet } from '@/lib/etat';
import { PageAgent } from './agents';
import { PageAlertes } from './alertes';
import { PageAnalyse } from './analyse';
import { PageAudit } from './audit';
import { PageConnexion } from './connexion';
import { PageJournaux } from './journal';
import { PageRapport } from './rapport';
import { PageReglages } from './reglages';
import { PageReseauJournal } from './reseau';
import { PageScan } from './scan';

export type Toast = { texte: string; annuler?: () => void; erreur?: boolean };
/** `motDePasse` : la fenêtre le redemande, et reste ouverte si `faire` rend false. */
export type Question =
  | { titre: string; detail: string; bouton: string; faire: () => void }
  | { titre: string; detail: string; bouton: string; motDePasse: (v: string) => Promise<unknown> };
export type PageProps = {
  etat: EtatComplet;
  lieu: EtatComplet['lieux'][number];
  /** Ce qui suit la page dans l'adresse : l'identifiant d'un appareil ou d'un événement, une sous-page. */
  id: string;
  version: string;
  muette: boolean;
  nom: (id: string | null) => string;
  /** Renvoie false en cas de refus : le message est déjà affiché. */
  agir: (action: string, d: Record<string, unknown>, message?: Toast) => Promise<string | null | false>;
  aller: (page: string, id?: string) => void;
  /** Montre un appareil sur la carte. */
  montrer: (id: string) => void;
  demander: (q: Question) => void; // une fenêtre de confirmation
  choisirLieu: (id: string) => void;
  relire: () => void;
};
const PAGES: Record<string, (p: PageProps) => React.ReactNode> = {
  alertes: PageAlertes,
  analyse: PageAnalyse,
  connexion: PageConnexion,
  scan: PageScan,
  audit: PageAudit,
  rapport: PageRapport,
  journaux: (p) => (/^reseau(:|$)/.test(p.id) ? <PageReseauJournal key={p.id} {...p} /> : <PageJournaux {...p} />),
  reglages: PageReglages,
  agent: PageAgent,
};
export const Retour = () => (
  <a className="petit doux -ml-1.5 flex min-h-11 w-fit items-center gap-0.5 no-underline" href="#/">
    <ChevronLeft size={18} aria-hidden />
    Carte
  </a>
);
export const estPage = (p: string) => Object.hasOwn(PAGES, p);
export function Page({ page, ...p }: PageProps & { page: string }) {
  const P = PAGES[page];
  return <P {...p} />;
}

export function useAdresse() {
  const [h, setH] = useState('');
  useEffect(() => {
    const f = () => setH(location.hash);
    f();
    addEventListener('hashchange', f);
    return () => removeEventListener('hashchange', f);
  }, []);
  const [page = '', id = ''] = h
    .replace(/^#\/?/, '')
    .split('/')
    .map((x) => {
      try {
        return decodeURIComponent(x);
      } catch {
        return '';
      }
    });
  const aller = useCallback((p: string, i?: string) => {
    location.hash = p === 'carte' ? '/' : `/${p}${i ? `/${encodeURIComponent(i)}` : ''}`;
  }, []);
  return { page: estPage(page) ? page : 'carte', id, aller };
}

/** Lit un écran sur le serveur, et le relit toutes les `ms` tant que la page est visible. undefined : pas encore lu. null : rien, ou une erreur. */
export function useLire<T>(quoi: string, params: Record<string, string>, ms = 10_000) {
  const [d, setD] = useState<T | null | undefined>(undefined),
    cle = new URLSearchParams({ quoi, ...params }).toString();
  const actuelle = useRef(cle);
  const relire = useCallback(async () => {
    const r = await fetch(`/api/lire?${cle}`).catch(() => null);
    if (r?.status === 401) {
      location.replace('/connexion');
      return;
    }
    const v = r?.ok ? ((await r.json().catch(() => null)) as T | null) : null;
    if (actuelle.current !== cle) return; // une réponse en retard, pour d'anciens filtres
    setD((avant) => (r?.ok ? v : (avant ?? null))); // une coupure garde ce qui était affiché
  }, [cle]);
  useEffect(() => {
    actuelle.current = cle;
    relire();
    const i = setInterval(() => {
      if (!document.hidden) relire();
    }, ms);
    return () => clearInterval(i);
  }, [relire, cle, ms]);
  return { d, relire };
}
