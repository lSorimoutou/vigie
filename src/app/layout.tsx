import type { Metadata, Viewport } from 'next';
import { IBM_Plex_Mono, Schibsted_Grotesk } from 'next/font/google';
import './globals.css';

const texte = Schibsted_Grotesk({ variable: '--police', subsets: ['latin'] });
const mono = IBM_Plex_Mono({ variable: '--police-mono', subsets: ['latin'], weight: ['400', '500'] });

export const metadata: Metadata = {
  title: 'Vigie',
  description: 'Le réseau de la maison, d’un coup d’œil',
  appleWebApp: { capable: true, title: 'Vigie' },
  robots: { index: false },
};
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#e9e9e7' },
    { media: '(prefers-color-scheme: dark)', color: '#1b1b1a' },
  ],
};
export default function Racine({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr" className={`${texte.variable} ${mono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
