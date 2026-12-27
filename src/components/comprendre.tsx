import { ChevronRight, ExternalLink } from 'lucide-react';
// « Comprendre les mots » : fermé au départ, pour ne pas noyer le geste à faire. Le même bloc dans l'audit, les alertes et l'analyse.
import type { Notion } from '@/lib/notions';

export function Comprendre({ notions }: { notions: Notion[] }) {
  if (!notions.length) return null;
  return (
    <details className="comprendre">
      <summary>
        <span className="corps">
          Comprendre les mots
          <small>{notions.map((n) => n.mot).join(' · ')}</small>
        </span>
        <ChevronRight size={18} className="chev" aria-hidden />
      </summary>
      <dl>
        {notions.map((n) => (
          <div key={n.mot}>
            <dt>{n.mot}</dt>
            <dd>
              <p>{n.clair.replace(/« | »| (?=[:;?!])/g, (x) => x.replace(' ', '\u00a0'))}</p>
              <ul>
                {n.liens.map((l) => (
                  <li key={l.url}>
                    <a className="au-source" href={l.url} target="_blank" rel="noreferrer">
                      {l.nom}
                      <ExternalLink size={13} className="ml-1 inline" aria-hidden />
                      <span className="sr-only">, {n.mot} (nouvel onglet)</span>
                    </a>
                  </li>
                ))}
              </ul>
            </dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
