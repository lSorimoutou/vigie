import {
  AirVent,
  Cctv,
  CircleCheck,
  CircleQuestionMark,
  CircleX,
  Globe,
  Laptop,
  Lightbulb,
  Link2Off,
  type LucideIcon,
  Moon,
  Printer,
  Router,
  Server,
  Smartphone,
  Speaker,
  Tablet,
  Tv,
  Waypoints,
  Wifi,
} from 'lucide-react';
import type { Etat, TypeId } from '@/lib/regles';

export const ICO_TYPE: Record<TypeId, LucideIcon> = {
  internet: Globe,
  box: Router,
  repeteur: Wifi,
  pont: Waypoints,
  tele: Tv,
  camera: Cctv,
  lampe: Lightbulb,
  clim: AirVent,
  enceinte: Speaker,
  imprimante: Printer,
  ordi: Laptop,
  tel: Smartphone,
  tablette: Tablet,
  serveur: Server,
  inconnu: CircleQuestionMark,
};
export const ICO_ETAT: Record<Etat, LucideIcon> = {
  ligne: CircleCheck,
  silencieux: Moon,
  panne: CircleX,
  touche: Link2Off,
};

/** Un phare vu de face : un point, deux faisceaux. */
export const Logo = ({ t = 24 }: { t?: number }) => (
  <svg
    width={t}
    height={t}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="3" fill="currentColor" stroke="none" />
    <path d="M6.5 6.5a7.8 7.8 0 0 0 0 11M17.5 6.5a7.8 7.8 0 0 1 0 11" />
  </svg>
);
