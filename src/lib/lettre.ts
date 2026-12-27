// L'apparence des e-mails. Des tableaux et des styles en ligne : c'est ce que toutes les messageries savent lire.
// Aucun lien, aucun script, rien à charger d'Internet : les dessins sont joints au message. Les noms viennent du réseau, donc d'inconnus : tout passe par `e()`.

import type { Rapport } from './rapport.ts';
import { PERIODES, type Periode } from './regles.ts';

export type Ton = 'alerte' | 'retour' | 'neuf' | 'note';
export type Carte = {
  ton: Ton;
  niveau: string;
  regle: string;
  titre: string;
  lieu: string;
  quand: string;
  faits: string[];
  /** Ce que cette panne change, puis ce qui s'arrête avec l'appareil. `reste` : ceux qu'on ne cite pas. */
  effet: string;
  suite: { nom: string; effet: string }[];
  reste: number;
  conseil: { mot: string; texte: string } | null;
  fin: string;
  /** Le chemin d'Internet jusqu'à l'appareil. Le dernier point est celui dont on parle. */
  fil: string[];
  image: Dessin | null;
};
/** Les dessins, dans public/courriel, et leur largeur pour 180 de haut (le fichier est deux fois plus grand). */
const DESSINS = { panne: 325, securite: 223, retour: 334, neuf: 231 };
export type Dessin = keyof typeof DESSINS;

/** Dernier filet : un nom donné par le réseau peut contenir une adresse. */
export const sansAdresse = (t: string) =>
  t.replace(/\b[0-9a-f]{2}([:-][0-9a-f]{2}){5}\b|\b\d{1,3}(\.\d{1,3}){3}\b/gi, '(adresse masquée)');
const HTML: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const e = (t: string) => sansAdresse(t).replace(/[&<>"']/g, (c) => HTML[c]);
const grand = (t: string) => t && t[0].toUpperCase() + t.slice(1),
  petit = (t: string) => t && t[0].toLowerCase() + t.slice(1);

const rang = (c: Carte) => (c.niveau ? `Niveau ${petit(c.niveau)}` : ''),
  parRegle = (c: Carte) => (c.regle ? `Règle « ${c.regle} », à changer dans Réglages, « Règles ».` : '');
export const enTexte = (c: Carte) =>
  [
    c.titre,
    [rang(c), c.lieu, c.quand].filter(Boolean).join(', '),
    ...c.faits,
    ...(c.effet ? [c.effet] : []),
    ...(c.suite.length
      ? ['', 'Ce qui s’arrête avec lui :', ...c.suite.map((x) => `- ${x.nom} : ${petit(x.effet)}`)]
      : []),
    ...(c.reste ? [`- et ${c.reste} de plus`] : []),
    ...(c.conseil ? ['', `${c.conseil.mot} : ${c.conseil.texte}`] : []),
    ...(c.fin ? ['', c.fin] : []),
    ...(c.regle ? ['', parRegle(c)] : []),
  ].join('\n');

// Clair en ligne, sombre dans <style> : une messagerie qui l'ignore garde le clair, ou l'inverse elle-même.
const CLAIR = { fond: '#e9e9e7', carte: '#fbfbfa', encre: '#232322', encre2: '#5b5b57', trait: '#d8d8d4' };
const TONS: Record<Ton, { fond: string; vif: string; fondN: string; vifN: string }> = {
  alerte: { fond: '#f6e3d8', vif: '#b1400f', fondN: '#43291c', vifN: '#f2935f' },
  retour: { fond: '#dcebdf', vif: '#24703f', fondN: '#1f3527', vifN: '#7fcb98' },
  neuf: { fond: '#dde8f2', vif: '#1d5a94', fondN: '#22364a', vifN: '#93bfe8' },
  note: { fond: '#efefed', vif: '#5b5b57', fondN: '#30302e', vifN: '#aaaaa5' },
};
const SOMBRE = `.fond{background:#1b1b1a!important}.carte{background:#272726!important}.encre{color:#ececea!important}.encre2{color:#aaaaa5!important}.trait{border-color:#3b3b39!important}.plein{background:#ececea!important;border-color:#ececea!important}
${Object.entries(TONS)
  .map(
    ([k, t]) =>
      `.f-${k}{background:${t.fondN}!important}.v-${k}{color:${t.vifN}!important}.b-${k}{border-color:${t.vifN}!important}.p-${k}{background:${t.vifN}!important}`,
  )
  .join('')}`;
const POLICE = "font-family:'Avenir Next','Segoe UI',Helvetica,Arial,sans-serif;",
  TABLE = 'role="presentation" cellpadding="0" cellspacing="0" border="0"';
const p = (classe: string, style: string, t: string) => `<p class="${classe}" style="margin:0;${style}">${t}</p>`;
const point = (ton: Ton, taille = 10) =>
  `<span class="p-${ton}" style="display:inline-block;width:${taille}px;height:${taille}px;border-radius:50%;background:${TONS[ton].vif}"></span>`;

/** Le fil : un point par étape. Coupé avant le dernier quand ça ne répond plus, en pointillé quand l'appareil est nouveau. */
function dessiner(fil: string[], ton: Ton): string {
  if (fil.length < 2) return '';
  const { vif } = TONS[ton],
    bout = fil.length - 1;
  const trait = (i: number) => {
    const der = i === bout - 1,
      style = `border-top:2px ${der && ton !== 'retour' ? 'dashed' : 'solid'} ${der ? vif : CLAIR.encre};font-size:0;line-height:0`,
      l = `<td style="padding:0 3px"><div class="${der ? `b-${ton}` : 'b-encre'}" style="${style}">&nbsp;</div></td>`;
    return der && ton === 'alerte'
      ? `${l}<td class="v-${ton}" width="12" align="center" style="width:12px;color:${vif};font-size:20px;line-height:16px;font-weight:700">&times;</td>${l}`
      : l;
  };
  const rond = (i: number) =>
    i < bout
      ? `<div class="plein" style="width:10px;height:10px;border:2px solid ${CLAIR.encre};border-radius:50%;background:${CLAIR.encre}"></div>`
      : `<div class="b-${ton}${ton === 'alerte' ? '' : ` p-${ton}`}" style="width:10px;height:10px;border:2px solid ${vif};border-radius:50%${ton === 'alerte' ? '' : `;background:${vif}`}"></div>`;
  return `<table ${TABLE} width="100%" style="table-layout:fixed;margin-top:26px"><tr>${fil
    .map(
      (nom, i) => `<td valign="top" style="padding:0">
<table ${TABLE} width="100%"><tr><td width="14" height="20" style="width:14px;height:20px">${rond(i)}</td>${i < bout ? trait(i) : '<td></td>'}</tr></table>
${p(i === bout ? 'encre' : 'encre2', `padding:8px 8px 0 0;color:${i === bout ? CLAIR.encre : CLAIR.encre2};font-size:13px;line-height:1.35;overflow-wrap:anywhere${i === bout ? ';font-weight:600' : ''}`, e(nom))}</td>`,
    )
    .join('')}</tr></table>`;
}

function page(
  o: {
    ton: Ton;
    haut: string;
    titre: string;
    sous: string;
    fil: string[];
    image: Dessin | null;
    apercu: string;
    corps: string;
    pied?: string;
  },
  dossier: string,
): string {
  const { fond, vif } = TONS[o.ton],
    dessin =
      o.image &&
      `<img src="${dossier}${o.image}${dossier === 'cid:' ? '' : '.png'}" width="${DESSINS[o.image]}" height="180" alt="" style="display:block;margin:26px 0 0 auto;border:0;width:${DESSINS[o.image]}px;max-width:100%;height:auto">`;
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><meta name="format-detection" content="telephone=no,date=no,address=no,email=no"><title>${e(o.titre)}</title>
<style>:root{color-scheme:light dark}.b-encre{border-color:${CLAIR.encre}}@media(max-width:480px){.marge{padding-left:22px!important;padding-right:22px!important}.titre{font-size:27px!important}}
@media(prefers-color-scheme:dark){.b-encre{border-color:#ececea!important}${SOMBRE}}</style></head>
<body class="fond" style="margin:0;padding:0;background:${CLAIR.fond};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden">${e(o.apercu)}${'&#8199;&#847; '.repeat(40)}</div>
<table ${TABLE} width="100%" class="fond" bgcolor="${CLAIR.fond}" style="background:${CLAIR.fond};${POLICE}"><tr><td align="center" style="padding:28px 12px 36px">
<table ${TABLE} width="100%" style="max-width:560px;table-layout:fixed;text-align:left">
<tr><td class="encre" style="padding:0 6px 16px;color:${CLAIR.encre};font-size:17px;line-height:1;font-weight:700;letter-spacing:-.01em">(<span class="v-alerte" style="color:${TONS.alerte.vif}">&#8226;</span>)&nbsp; Vigie</td></tr>
<tr><td class="f-${o.ton} marge" bgcolor="${fond}" style="padding:28px 34px ${dessin ? 0 : 30}px;background:${fond};border-radius:20px 20px 0 0">
${p(`v-${o.ton}`, `color:${vif};font-size:14px;line-height:1.4;font-weight:600`, e(o.haut))}
<h1 class="encre titre" style="margin:6px 0 0;color:${CLAIR.encre};font-size:32px;line-height:1.14;font-weight:600;letter-spacing:-.025em;overflow-wrap:anywhere">${e(o.titre)}</h1>
${p('encre2', `padding-top:10px;color:${CLAIR.encre2};font-size:15px;line-height:1.5`, e(o.sous))}${dessiner(o.fil, o.ton)}${dessin ?? ''}</td></tr>
<tr><td class="carte marge" bgcolor="${CLAIR.carte}" style="padding:26px 34px 30px;background:${CLAIR.carte};border-radius:0 0 20px 20px">${o.corps}</td></tr>
<tr><td class="encre2" style="padding:20px 10px 0;color:${CLAIR.encre2};font-size:13px;line-height:1.55">${e(o.pied ?? 'Le détail est dans le journal de Vigie.')}<br>Vigie n’envoie jamais de lien. Un e-mail à son nom qui en contient un ne vient pas d’elle.</td></tr>
</table></td></tr></table></body></html>`;
}

const ligne = (t: string) => p('encre', `color:${CLAIR.encre};font-size:16px;line-height:1.55`, t),
  note = (t: string) => p('encre2', `padding-top:3px;color:${CLAIR.encre2};font-size:14px;line-height:1.5`, t);
const conseil = (c: Carte, colle: boolean) =>
  c.conseil
    ? `<table ${TABLE} width="100%" style="margin-top:${colle ? 0 : 24}px"><tr><td class="f-${c.ton}" bgcolor="${TONS[c.ton].fond}" style="padding:16px 18px;border-radius:14px;background:${TONS[c.ton].fond}">${p('encre', `color:${CLAIR.encre};font-size:15px;line-height:1.5;font-weight:600`, e(c.conseil.mot))}${ligne(e(grand(c.conseil.texte)))}</td></tr></table>`
    : '';
const rangs = (l: string[]) =>
  `<table ${TABLE} width="100%">${l.map((x, i) => `<tr><td class="trait" style="padding:14px 0;${i ? `border-top:1px solid ${CLAIR.trait}` : 'padding-top:0'}">${x}</td></tr>`).join('')}</table>`;
const RANG: Ton[] = ['alerte', 'neuf', 'note', 'retour'],
  MAX_RANGS = 30; // Gmail coupe un message au-delà de 100 Ko : la suite reste dans le texte et le journal

/** `dossier` : où sont les dessins. `cid:` pour ceux joints au message. */
export function enHtml(cartes: Carte[], dossier = 'cid:'): string {
  const [c] = cartes;
  if (cartes.length === 1) {
    const haut = [
      ...(c.effet ? [ligne(e(c.effet))] : []),
      ...c.faits.filter(Boolean).map((x) => (c.effet ? note(e(grand(x))) : ligne(e(grand(x))))),
    ].join('');
    const suite = c.suite.length
      ? `${p('encre', `padding:26px 0 12px;color:${CLAIR.encre};font-size:17px;line-height:1.3;font-weight:600`, 'Ce qui s’arrête avec lui')}${rangs([...c.suite.map((x) => ligne(`<b style="font-weight:600">${e(x.nom)}</b>`) + note(e(x.effet))), ...(c.reste ? [note(`et ${c.reste} de plus`)] : [])])}`
      : '';
    const corps = `${haut}${suite}${conseil(c, !haut && !suite)}${
      c.fin || c.regle
        ? `<div style="padding-top:22px">${[c.fin, parRegle(c)]
            .filter(Boolean)
            .map((x) => note(e(x)))
            .join('')}</div>`
        : ''
    }`;
    return page(
      {
        ...c,
        haut: [rang(c), c.lieu].filter(Boolean).join(', '),
        sous: grand(c.quand),
        apercu: [c.effet, `${c.lieu}, ${c.quand}`].filter(Boolean).join(' '),
        corps,
      },
      dossier,
    );
  }
  const lieux = [...new Set(cartes.map((x) => x.lieu))],
    reste = cartes.length - MAX_RANGS;
  const corps = rangs([
    ...cartes.slice(0, MAX_RANGS).map(
      (
        x,
      ) => `<table ${TABLE} width="100%"><tr><td width="22" valign="top" style="width:22px;padding-top:4px;line-height:14px">${point(x.ton)}</td><td>
${ligne(`<b style="font-weight:600">${e(x.titre)}</b>`)}${note(e([rang(x), lieux.length > 1 && x.lieu, x.quand].filter(Boolean).join(', ')))}
${[...(x.effet ? [x.effet] : []), ...x.faits.filter(Boolean).map(grand), ...(x.suite.length ? [`S’arrêtent avec lui : ${x.suite.map((y) => y.nom).join(', ')}${x.reste ? `, et ${x.reste} de plus` : ''}.`] : []), ...(x.conseil ? [`${x.conseil.mot} : ${x.conseil.texte}`] : [])].map((t) => note(e(t))).join('')}</td></tr></table>`,
    ),
    ...(reste > 0 ? [note(`Et ${reste} de plus, dans le journal.`)] : []),
  ]);
  return page(
    {
      ton: RANG.find((t) => cartes.some((x) => x.ton === t))!,
      haut: lieux.join(', '),
      titre: `${cartes.length} alertes`,
      sous: 'Depuis le dernier message',
      fil: [],
      image: null,
      apercu: cartes
        .slice(0, 5)
        .map((x) => x.titre)
        .join('. '),
      corps,
    },
    dossier,
  );
}

const titre2 = (t: string) =>
    p('encre', `padding:26px 0 12px;color:${CLAIR.encre};font-size:17px;line-height:1.3;font-weight:600`, e(t)),
  gras = (t: string) => ligne(`<b style="font-weight:600">${e(t)}</b>`);
/** Une liste, coupée à `max` : un e-mail reste court, la suite est dans Vigie. */
const liste = <T>(l: T[], max: number, f: (x: T, i: number) => string) =>
  rangs([...l.slice(0, max).map(f), ...(l.length > max ? [note(`Et ${l.length - max} de plus, dans Vigie.`)] : [])]);
/** Un rapport par maison, dans un seul message. Le résumé du jour s'arrête à ce qui compte aujourd'hui. */
export function lettreRapport(l: Rapport[], periode: Periode, titre: string, dossier = 'cid:') {
  const jour = periode === 'jour',
    seul = l.length === 1,
    sous = `${jour ? 'Résumé' : 'Rapport'} du ${l[0].date}, sur ${PERIODES[periode].sur}`,
    pied = 'Le rapport complet est dans Vigie. Ces envois se règlent dans Réglages, « Rapports ».';
  const corps = l
    .map(
      (
        r,
        i,
      ) => `${seul ? '' : `<div style="padding-top:${i ? 36 : 0}px">${gras(r.lieu)}${note(e(r.resume))}<div style="height:18px"></div></div>`}<table ${TABLE} width="100%" style="table-layout:fixed"><tr>${r.chiffres.map((x) => `<td valign="top" style="padding-right:10px">${p('encre', `color:${CLAIR.encre};font-size:28px;line-height:1.1;font-weight:600;letter-spacing:-.02em`, String(x.n))}${note(e(x.nom))}</td>`).join('')}</tr></table>
${r.aFaire.length ? titre2('À faire, dans l’ordre') + liste(r.aFaire, jour ? 5 : 10, (x, j) => `<table ${TABLE} width="100%"><tr><td class="encre2" width="26" valign="top" style="width:26px;color:${CLAIR.encre2};font-size:16px;line-height:1.55;font-weight:600">${j + 1}</td><td>${gras(x.titre)}${note(e(x.detail))}</td></tr></table>`) : ''}
${
  jour
    ? ''
    : `${r.importants.length ? titre2('Appareils importants') + liste(r.importants, 20, (x) => gras(x.nom) + note(e(`${x.etat}. Pannes : ${petit(x.pannes)}.`))) : ''}
${titre2('Vitesse')}${r.vitesse.map((x) => note(e(x))).join('')}
${r.majAuto.length ? titre2('Mises à jour automatiques') + liste(r.majAuto, 10, (x) => gras(x.noms) + note(e(x.detail))) : ''}
${titre2('Ce que ce rapport ne sait pas')}${r.limites.map((x) => note(e(x))).join('')}`
}`,
    )
    .join('');
  const ton: Ton = l.some((r) => !r.calme) ? 'alerte' : l.some((r) => r.aFaire.length) ? 'note' : 'retour',
    nus = l.map((r) => r.lieu).join(', ');
  const texte = l
    .map((r) =>
      [
        ...(seul ? [] : [r.lieu, r.resume]),
        r.chiffres.map((x) => `${x.n} ${x.nom}`).join(', '),
        ...(r.aFaire.length
          ? ['', 'À faire, dans l’ordre :', ...r.aFaire.map((x, i) => `${i + 1}. ${x.titre}. ${x.detail}`)]
          : []),
        ...(jour
          ? []
          : [
              '',
              'Appareils importants :',
              ...r.importants.map((x) => `- ${x.nom} : ${petit(x.etat)}. Pannes : ${petit(x.pannes)}.`),
              '',
              'Vitesse :',
              ...r.vitesse.map((x) => `- ${x}`),
              '',
              'Mises à jour automatiques :',
              ...r.majAuto.map((x) => `- ${x.noms} : ${petit(x.detail)}`),
              '',
              'Ce que ce rapport ne sait pas :',
              ...r.limites.map((x) => `- ${x}`),
            ]),
      ].join('\n'),
    )
    .join('\n\n----\n\n');
  return {
    sujet: sansAdresse(
      jour ? titre.replace(/\.$/, '') : `Rapport sur ${PERIODES[periode].sur}, ${seul ? nus : 'toutes les maisons'}`,
    ),
    texte: sansAdresse(`${titre}\n${nus}. ${sous}.\n\n${texte}\n\n${pied}`),
    html: page(
      {
        ton,
        haut: nus,
        titre,
        sous,
        fil: [],
        image: ton === 'alerte' ? null : 'retour',
        apercu:
          l
            .flatMap((r) => r.aFaire.map((x) => x.titre))
            .slice(0, 4)
            .join('. ') || sous,
        corps,
        pied,
      },
      dossier,
    ),
  };
}

const MOTIFS: [Ton, string][] = [
  ['alerte', 'un appareil important tombe en panne, puis quand il revient'],
  ['neuf', 'un nouvel appareil arrive'],
  ['alerte', 'la connexion devient lente ou instable'],
  ['alerte', 'un objet envoie beaucoup plus que d’habitude'],
  ['alerte', 'quelqu’un touche le honeypot, ou lance un scan nmap'],
  ['alerte', 'un appareil fouille le réseau, ou prend la place de la box'],
  ['alerte', 'un agent ne donne plus de nouvelles'],
  ['note', 'une mise à jour échoue, ou des objets sont à vérifier'],
  ['alerte', 'un lieu est injoignable depuis 15 minutes, si tu l’as activé'],
];
const REGLE =
  'Chaque alerte vient d’une règle, à changer dans Réglages, « Règles ». Un e-mail ne contient jamais d’adresse MAC ni de résultat d’analyse.';
export const ESSAI = {
  sujet: 'Les alertes marchent',
  texte: `Ceci est un essai.\n\nTu recevras un e-mail quand :\n${MOTIFS.map(([, t]) => `- ${t}`).join('\n')}\n\n${REGLE}\n\nVigie n’envoie jamais de lien. Un e-mail à son nom qui en contient un ne vient pas d’elle.`,
  html: page(
    {
      ton: 'retour',
      haut: 'Essai',
      titre: 'Les alertes marchent',
      sous: 'Rien à faire. Vigie sait maintenant où t’écrire.',
      fil: ['La maison', 'Vigie', 'Ta boîte mail'],
      image: 'retour',
      apercu: 'Ceci est un essai. Rien à faire.',
      corps: `${p('encre', `padding-bottom:14px;color:${CLAIR.encre};font-size:17px;line-height:1.3;font-weight:600`, 'Tu recevras un e-mail quand')}${rangs(MOTIFS.map(([t, x]) => `<table ${TABLE}><tr><td width="22" valign="top" style="width:22px;padding-top:5px;line-height:14px">${point(t)}</td><td>${ligne(e(x))}</td></tr></table>`))}<div style="padding-top:14px">${note(REGLE)}</div>`,
    },
    'cid:',
  ),
};

/** L'exemple montré dans les réglages : le vrai modèle, avec une maison inventée. */
export const exemple = () =>
  enHtml(
    [
      {
        ton: 'alerte',
        niveau: 'Moyen',
        regle: 'Panne d’un appareil important',
        titre: 'Répéteur de l’étage est en panne',
        lieu: 'Maison des Tilleuls',
        quand: '25 décembre à 11:14',
        faits: ['3 absences de suite'],
        effet: 'Plus de Wi-Fi dans cette partie de la maison.',
        suite: [
          { nom: 'Caméra du portail', effet: 'Plus d’images ni d’alertes de la caméra.' },
          { nom: 'Clim de la chambre', effet: 'Plus de réglage à distance. La télécommande marche toujours.' },
        ],
        reste: 0,
        conseil: {
          mot: 'À essayer',
          texte: 'demande à quelqu’un de le débrancher dix secondes, puis de le rebrancher.',
        },
        fin: 'Un autre message partira à son retour.',
        fil: ['Internet', 'Box du salon', 'Répéteur de l’étage'],
        image: 'panne',
      },
    ],
    '/courriel/',
  );
