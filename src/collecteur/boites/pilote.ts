// Ce qu'un pilote de box doit savoir faire. Une nouvelle box : un fichier ici, une ligne dans PILOTES (../box.ts), une ligne dans src/lib/boites.ts.
// Que des lectures : aucun pilote ne change un réglage de la box.
import type { Branche, Prise, Secu } from '../../lib/box.ts';
import type { Releve } from '../../lib/volume.ts';

/** Une erreur à montrer telle quelle. `definitive` : on oublie le mot de passe, insister bloquerait le compte de la box. */
export class ErreurBox extends Error {
  definitive: boolean;
  constructor(m: string, definitive = false) {
    super(m);
    this.definitive = definitive;
  }
}
export const REFUS = 'La box a refusé le mot de passe. Vigie n’insiste pas : redonne-le pour reprendre.';
export const AUTRE = 'Ce qui répond à cette adresse n’est pas la box attendue.';
export const CERTIFICAT =
  'Ce qui répond à l’adresse de la box n’a plus le même certificat. Rien n’a été envoyé. Une box remplacée ou réinitialisée suffit : redonne alors le mot de passe. Sinon, quelqu’un se fait peut-être passer pour elle.';
export const MUETTE = 'La box ne répond pas. Nouvel essai dans une heure.';
export const SANS_VOLUME = 'La box répond, mais ne donne pas le volume par appareil. Nouvel essai dans une heure.';

/** Un appareil connu de la box. `prise` : par où il la rejoint. */
export type Hote = { mac: string; ips: unknown[]; actif: boolean; nom: string; prise: Prise | null };
export type SessionBox = {
  hotes(): Promise<Hote[]>;
  /** Depuis combien de secondes la box est allumée. */
  allumage(): Promise<number | null>;
  /** Une question refusée laisse un vide, et n'arrête pas les autres. */
  secu(t: number): Promise<Secu>;
  branche(): Promise<Pick<Branche, 'inviteOuvert' | 'tel' | 'usb'>>;
  /** Prépare le comptage, puis rend de quoi lire un appareil, entre deux instants en secondes. ErreurBox si la box ne compte pas. */
  volume(t: number): Promise<(mac: string, debut: number, fin: number) => Promise<Releve[]>>;
  fermer(): Promise<unknown>;
};
export type Pilote = {
  /** Où frapper, la connexion chiffrée d'abord. `hote` : prêt pour une adresse web. */
  adresses(hote: string): string[];
  /** `retenir` : l'empreinte du certificat, à garder avant que le mot de passe parte. */
  ouvrir(
    adresses: string[],
    motDePasse: string,
    reglage: { empreinte?: string; clair?: boolean },
    retenir: (empreinte: string) => void,
  ): Promise<SessionBox>;
};
