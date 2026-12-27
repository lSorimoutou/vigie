'use client';
// Réglages, « Sécurité » : jusqu'où irait un intrus, ce qui l'arrête, et ce qui reste fragile. Le détail et les vérifications sont dans docs/securite.md.
import { Check, ChevronRight, Lock, type LucideIcon, ShieldCheck, TriangleAlert, X } from 'lucide-react';
import type { ReactNode } from 'react';

/** Les deux sens entre le serveur et la maison. Le texte complet est dans la légende, pour qui ne voit pas le dessin. */
const Sens = () => (
  <svg
    className="sx-sens"
    viewBox="0 0 340 286"
    role="img"
    aria-label="Ton serveur peut appeler la maison. La maison ne peut pas appeler ton serveur : la règle du VPN refuse."
  >
    <g className="sx-zone">
      <rect x="1" y="1" width="338" height="66" rx="14" />
      <rect x="1" y="207" width="338" height="78" rx="14" />
    </g>
    <g className="sx-nom">
      <text x="18" y="29">
        Ton serveur
      </text>
      <text x="18" y="237">
        La maison
      </text>
    </g>
    <g className="sx-note">
      <text x="18" y="50">
        Vigie, et tes autres apps
      </text>
      <text x="18" y="258">
        Le relais, la box, les caméras, les téléphones
      </text>
      <text x="74" y="126">
        Vigie pose
      </text>
      <text x="74" y="144">
        ses questions
      </text>
      <text x="232" y="172">
        Un intrus appelle
      </text>
      <text x="232" y="190">
        le serveur
      </text>
    </g>
    <path className="sx-oui" d="M50 67v128m-7-8 7 9 7-9" />
    <path className="sx-non" d="M208 207v-58m-7 8 7-9 7 9" />
    <path className="sx-mur" d="M172 138h150" />
    <text className="sx-alerte" x="232" y="127">
      Refusé
    </text>
  </svg>
);

type Etape = [LucideIcon, string, string, string, boolean?];
const Etapes = ({ l }: { l: Etape[] }) => (
  <ol className="bloc marge etapes">
    {l.map(([I, titre, mot, detail, al]) => (
      <li key={titre}>
        <span className={`etape-ico${al ? ' al' : ''}`}>
          <I size={16} strokeWidth={2} aria-hidden />
        </span>
        <div>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
            {titre}
            <span className={`puce${al ? ' al' : ''}`}>{mot}</span>
          </p>
          <p className="doux petit">{detail}</p>
        </div>
      </li>
    ))}
  </ol>
);
const Pli = ({ titre, children }: { titre: string; children: ReactNode }) => (
  <details>
    <summary className="px-4 py-3">
      <span className="corps">{titre}</span>
      <ChevronRight size={18} className="chev" aria-hidden />
    </summary>
    <div className="grid gap-2 px-4 pb-4 text-[14px]">{children}</div>
  </details>
);

const INTRUS: Etape[] = [
  [
    TriangleAlert,
    'Il prend une caméra, puis le relais',
    'Possible',
    'Le relais est dans la maison, sur le même réseau que les objets. C’est le maillon le plus exposé.',
    true,
  ],
  [
    X,
    'Depuis le relais, il appelle ton serveur',
    'Refusé',
    'Le VPN décide qui peut appeler qui, si sa règle est bien écrite. Avec Tailscale, le relais porte une étiquette à laquelle aucune règle ne donne de droit.',
  ],
  [
    ShieldCheck,
    'Il attend Vigie, et lui répond de travers',
    'Freiné',
    'Vigie limite la taille et la durée de chaque réponse, vérifie chaque champ, et n’exécute jamais rien. Il peut lui mentir, pas la commander.',
  ],
  [
    ShieldCheck,
    'Il trouve quand même une faille dans Vigie',
    'Enfermé',
    'La partie qui parle à la maison tourne à part : aucun droit sur la machine, aucun fichier modifiable sauf sa base, et un réseau séparé de tes autres apps.',
  ],
];
const CHEMIN: Etape[] = [
  [
    Check,
    'De ton appareil à Vigie',
    'Chiffré par HTTPS ou un VPN',
    'Avec une adresse en http:// et sans VPN, rien ne chiffre. Ne rends jamais Vigie visible depuis Internet.',
  ],
  [
    Check,
    'Dans la base de Vigie',
    'Chiffré si VIGIE_CLE est donnée',
    'La clé vient du serveur, jamais de la base. Une copie de la base ne suffit pas.',
  ],
  [Lock, 'Du serveur au relais', 'Chiffré', 'Par le VPN. Sans relais, cette étape n’existe pas.'],
  [
    Check,
    'Dans la maison, jusqu’à la box',
    'Chiffré si la box le permet',
    'Vigie retient le certificat de la box. S’il change, elle n’envoie rien. Sans chiffrement, elle demande ton accord.',
  ],
];

export const PageSecurite = () => (
  <>
    <p className="doux">
      La question qui compte : quelqu’un qui entre dans la maison peut-il remonter jusqu’au serveur de Vigie ? Le dessin
      montre le cas où Vigie est ailleurs, et joint la maison par un VPN.
    </p>
    <p className="avis al">
      <TriangleAlert size={18} strokeWidth={1.75} className="mt-0.5 shrink-0" aria-hidden />
      <span>
        <b className="font-semibold">Vigie est installée dans la maison elle-même ?</b> Alors rien ne sépare un intrus
        de son serveur : il peut l’appeler. Le protègent son mot de passe, un système à jour, et le moins d’apps
        possible sur la même machine.
      </span>
    </p>
    <figure className="bloc marge grid justify-items-center gap-4">
      <Sens />
      <figcaption className="text-[14px]">
        Un seul sens est ouvert. Le relais transmet les questions de Vigie et rapporte les réponses. Il ne peut pas
        commencer une conversation avec ton serveur.
      </figcaption>
    </figure>
    <section className="grid gap-2.5">
      <h2>Si un intrus entre dans la maison</h2>
      <Etapes l={INTRUS} />
    </section>
    <section className="grid gap-2.5">
      <h2>Le mot de passe de la box, pas à pas</h2>
      <Etapes l={CHEMIN} />
    </section>
    <section className="grid gap-2.5">
      <h2>Ce qui reste fragile</h2>
      <div className="bloc">
        <Pli titre="L’autre sens : le serveur vers la maison">
          <p>
            Quelqu’un qui contrôle ton serveur peut joindre la maison, et lire les mots de passe que Vigie utilise.
            Protège d’abord le serveur : mises à jour, accès SSH par clé, peu d’apps ouvertes à Internet.
          </p>
        </Pli>
        <Pli titre="Un relais piraté peut mentir">
          <p>
            Il voit passer les questions, et peut inventer les réponses : « tout va bien », ou une fausse panne. Il ne
            gagne pas d’accès au serveur.
          </p>
        </Pli>
        <Pli titre="La toute première connexion à la box">
          <p>
            Vigie retient le certificat qu’elle voit ce jour-là. Si un intrus se fait déjà passer pour la box, elle
            retient le sien. Relie la box un jour où tout va bien.
          </p>
        </Pli>
        <Pli titre="Une règle de VPN trop large">
          <p>
            Tout repose sur elle. Une règle qui autorise tout le monde rouvrirait le chemin. Pour Tailscale, le guide
            donne un test à coller : il refuse une telle règle avant qu’elle s’applique.
          </p>
        </Pli>
      </div>
    </section>
    <section className="grid gap-2.5">
      <h2>Si tu as un doute</h2>
      <div className="bloc">
        <Pli titre="Le relais est volé, ou se comporte bizarrement">
          <p>
            Retire-le de ton VPN. Avec Tailscale : « Machines », puis retire-le. Vigie ne verra plus la maison, et lui
            ne verra plus rien.
          </p>
        </Pli>
        <Pli titre="Le mot de passe de la box a peut-être été lu">
          <p>Change-le dans la page de la box, puis relie-la de nouveau ici.</p>
        </Pli>
        <Pli titre="Une machine avec un agent est en cause">
          <p>
            Réglages, « Agents », puis « Révoquer ». Sa clé ne permet que d’envoyer des mesures de cette maison, jamais
            de lire Vigie.
          </p>
        </Pli>
      </div>
    </section>
    <p className="doux petit">
      Le détail, les limites et les vérifications à refaire sont dans le guide de sécurité, avec le code de Vigie
      (docs/securite.md).
    </p>
  </>
);
