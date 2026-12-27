// Les box que Vigie sait lire, et celles qu'on peut demander. Le pilote d'une box est dans src/collecteur/boites/.
export const DEPOT = 'https://github.com/lSorimoutou/vigie';

/** `lue` : Vigie a un pilote. `aide` : quel mot de passe donner. */
type Boite = { id: string; nom: string; lue?: true; aide?: string };
export const BOITES: Boite[] = [
  {
    id: 'livebox',
    nom: 'Livebox (Orange, France)',
    lue: true,
    aide: 'Celui du compte « admin », pour ouvrir la page de réglages de la box. Pas celui de Vigie.',
  },
  { id: 'freebox', nom: 'Freebox (Free, France)' },
  { id: 'sfr', nom: 'Box SFR (France)' },
  { id: 'bbox', nom: 'Bbox (Bouygues Telecom, France)' },
  { id: 'salt', nom: 'Fiber Box (Salt, Suisse)' },
  { id: 'swisscom', nom: 'Internet-Box (Swisscom, Suisse)' },
  { id: 'sunrise', nom: 'Box Sunrise (Suisse)' },
  { id: 'fritz', nom: 'FRITZ!Box' },
  { id: 'autre', nom: 'Une autre box' },
];
export const boiteLue = (id: unknown) => BOITES.find((b) => b.id === id && b.lue);
/** Le formulaire de GitHub, avec le nom de la box déjà écrit. Rien d'autre ne part. */
export const demanderBoite = (b: Boite) =>
  `${DEPOT}/issues/new?${new URLSearchParams({ template: 'box.yml', ...(b.id !== 'autre' && { title: `Box : ${b.nom}`, box: b.nom }) })}`;
