// Maison inventée pour essayer l'interface : DATA_DIR=./data/demo node scripts/demo.ts [panne|injoignable|arret]
// Aucun paquet ne sort. Aucune donnée réelle.

import { chercher, confirmer, mesurer, type Sonde } from '../src/collecteur/index.ts';
import { recevoir } from '../src/collecteur/reception.ts';
import { terminerTache } from '../src/collecteur/taches.ts';
import { inviter, lier, reglerHoneypot } from '../src/lib/agents.ts';
import {
  appareils,
  base,
  creerLieu,
  ecrireReglage,
  inserer,
  latences24h,
  lieux,
  modifierAppareil,
  noterLatence,
} from '../src/lib/base.ts';
import { type Branche, noterSecu, type Secu } from '../src/lib/box.ts';
import { comptable, mesurable } from '../src/lib/regles.ts';
import { demander, type Genre, prendre } from '../src/lib/taches.ts';
import { lireLivebox, noterVolume, reglerLivebox } from '../src/lib/volume.ts';

const reseau: Record<string, { nom?: string; ports?: number[] }> = {
  '10.99.0.1': { ports: [80] },
  '10.99.0.7': { nom: 'repeteur' },
  '10.99.0.12': { nom: 'tele-salon', ports: [8009] },
  '10.99.0.15': { ports: [55443] },
  '10.99.0.18': { ports: [631] },
  '10.99.0.21': { nom: 'cam-portail', ports: [554] },
  '10.99.0.24': { ports: [6444] },
  '10.99.0.41': { nom: 'macbook-air' },
  '10.99.0.52': { nom: 'iphone-a', ports: [62078] },
};
const sonde: Sonde = {
  joindre: async (ip) => ({ repond: ip in reseau, latence: ip in reseau ? 140 + Number(ip.split('.')[3]) : null }),
  ping: async (ip) => ({ repond: ip in reseau, latence: 150 }),
  qualite: async () => null,
  port: async () => ({ repond: false, latence: null }),
  portsOuverts: async (ip) => reseau[ip]?.ports ?? [],
  nomDonneParLaBox: async (_, ip) => reseau[ip]?.nom ?? '',
};
const db = base(),
  l = () => lieux(db).find((x) => x.acces === 'relais')!,
  par = (ip: string) => appareils(db, l().id).find((a) => a.ip === ip)!;
if (!l()) {
  creerLieu(db, 'Maison des Tilleuls', '10.99.0.0/24');
  await mesurer(db, l(), sonde);
  await chercher(db, l(), true, sonde);
  const rep = par('10.99.0.7').id,
    nommer = (ip: string, p: Record<string, unknown>) => modifierAppareil(db, par(ip).id, p);
  nommer('10.99.0.1', { nom: 'Box du salon', piece: 'Salon' });
  nommer('10.99.0.7', {
    nom: 'Répéteur de l’étage',
    type: 'repeteur',
    piece: 'Étage',
    important: true,
    nouveau: false,
  });
  nommer('10.99.0.21', { nom: 'Caméra du portail', piece: 'Dehors', parent: rep, important: true });
  nommer('10.99.0.24', { nom: 'Clim de la chambre', piece: 'Étage', parent: rep });
  nommer('10.99.0.12', { nom: 'Télé du salon', piece: 'Salon' });
  nommer('10.99.0.15', { nom: 'Enceinte de la cuisine', piece: 'Cuisine' });
  nommer('10.99.0.18', { nom: 'Imprimante', piece: 'Bureau' });
  inserer(db, { lieu: l().id, nom: 'Lampe de la terrasse', type: 'lampe', parent: par('10.99.0.1').id, manuel: true });
  reseau['10.99.0.63'] = { nom: 'appareil-7f3c' };
  await chercher(db, l(), false, sonde);
  await confirmer(db, l(), sonde);
}
// Une journée de latence : calme, avec une heure lente.
if (!Object.values(latences24h(db)).some((p) => p.slice(0, 23).some(Boolean)))
  for (const a of appareils(db).filter((x) => x.ip && mesurable(x)))
    for (let k = 23; k > 0; k--)
      noterLatence(
        db,
        a.id,
        k === 7 ? 312 : 140 + Math.round(Number(a.ip.split('.')[3]) / 2 + 6 * Math.sin(k * 2.3)),
        Date.now() - k * 36e5,
      );
// Une semaine de volumes, avec un seul jour inhabituel : hier, la caméra a envoyé 3,8 Go. Le mot de passe est inventé, et la démo n'a pas de collecteur pour s'en servir.
if (!db.prepare('SELECT 1 FROM volume').get()) {
  const fuseau = Intl.DateTimeFormat().resolvedOptions().timeZone,
    midi = new Date().setHours(12, 0, 0, 0),
    Mo = 1e6;
  process.env.VIGIE_CLE ??= 'cle-de-demonstration-sans-valeur-0';
  reglerLivebox(db, l().id, 'demo', fuseau);
  const secu: Secu = {
    t: Date.now() - 12 * 6e4,
    logiciel: 'DEMO-1.0',
    modele: 'Livebox de démonstration',
    parefeu: 'Medium',
    ipv6: [],
    dmz: [],
    wifi: [{ mode: 'WPA2-Personal', wps: true }],
    ports: [{ ip: '10.99.0.21', dehors: '8554', dedans: '554', proto: 'TCP', objet: true, nom: 'camera' }],
  };
  db.prepare("UPDATE lieu SET livebox = json_set(livebox, '$.empreinte', 'demo')").run();
  // Deux lectures : la première sert de repère, puis le décodeur de la télé ouvre un port. Une alerte, avec un nom de règle connu.
  const lb = lireLivebox(db, l().id)!;
  noterSecu(db, l().id, lb, { ...secu, t: secu.t - 36e5 });
  secu.ports!.push({
    ip: '10.99.0.12',
    dehors: '20443',
    dedans: '8443',
    proto: 'TCP',
    objet: true,
    nom: 'STB Remote PVR rule',
  });
  noterSecu(db, l().id, lb, secu);
  const radio = { camera: '2,4 GHz', lampe: '2,4 GHz', clim: '2,4 GHz', tele: '', serveur: '' } as Record<
    string,
    string
  >;
  const branche: Branche = {
    t: Date.now() - 12 * 6e4,
    inviteOuvert: true,
    invites: [{ nom: 'Téléphone d’un invité', detail: 'Connecté' }],
    tel: [
      { nom: 'Prise téléphone 1', detail: 'Sur la box' },
      { nom: 'Combiné du salon', detail: 'Sans fil' },
    ],
    usb: [],
    de: Object.fromEntries(
      appareils(db)
        .filter((a) => a.ip && a.type !== 'box')
        .map((a) => [
          a.id,
          ['tele', 'serveur', 'repeteur'].includes(a.type)
            ? { ou: 'cable', detail: '' }
            : { ou: 'wifi', detail: radio[a.type] ?? '5 GHz' },
        ]),
    ),
  };
  db.prepare("UPDATE lieu SET livebox = json_set(livebox, '$.branche', json(?)) WHERE livebox <> '{}'").run(
    JSON.stringify(branche),
  );
  db.prepare("UPDATE lieu SET livebox = json_set(livebox, '$.luA', ?)").run(Date.now() - 12 * 6e4);
  const parJour: Record<string, [number, number]> = {
    camera: [300, 20],
    tele: [180, 6400],
    enceinte: [40, 500],
    clim: [12, 10],
    imprimante: [6, 30],
  };
  for (const a of appareils(db).filter((x) => x.ip && comptable(x) && parJour[x.type]))
    for (let k = 7; k >= 0; k--) {
      const t = k ? midi - k * 864e5 : Date.now(),
        [e, r] = parJour[a.type],
        f = k ? 1 + 0.12 * Math.sin(k * 2.3 + a.nom.length) : 0.6;
      if (k === 7) noterVolume(db, a, [], fuseau, t - 6e4);
      noterVolume(
        db,
        a,
        [
          {
            t: Math.floor(t / 1000),
            envoye: a.type === 'camera' && k === 1 ? 3800 * Mo : e * f * Mo,
            recu: r * f * Mo,
          },
        ],
        fuseau,
        t,
      );
    }
}
// Deux analyses et une série de tests de connexion. Les résultats passent par les vraies règles, seule la mesure est inventée.
if (!db.prepare('SELECT 1 FROM tache').get()) {
  const faire = (genre: Genre, appareil: string | null, brut: unknown, ilYa: number) => {
    demander(db, l().id, appareil, genre);
    const t = prendre(db, l().id)!;
    terminerTache(db, t, brut);
    db.prepare('UPDATE tache SET t = ?, fini = ? WHERE id = ?').run(Date.now() - ilYa, Date.now() - ilYa, t.id);
    db.prepare('UPDATE evenement SET t = ? WHERE t > ? AND (titre = ? OR appareil = ?)').run(
      Date.now() - ilYa,
      Date.now() - 5000,
      'Test de connexion',
      appareil,
    );
  };
  const tcp = (port: number, indice?: string) => ({ port, protocole: 'tcp', ...(indice && { indice }) }),
    cam = par('10.99.0.21').id,
    calme = [tcp(80, 'HTTP/1.1 200 OK · CamWeb'), tcp(554)],
    H = 36e5;
  faire('analyse', cam, { ouverts: calme, dureeMs: 41_000 }, 200 * H);
  faire('analyse', cam, { ouverts: [...calme, tcp(23, 'login:')], dureeMs: 38_000 }, 2 * H);
  faire(
    'analyse',
    par('10.99.0.12').id,
    { ouverts: [tcp(8008, 'HTTP/1.1 404 Not Found'), tcp(8009), tcp(8443, 'TLS'), tcp(9080)], dureeMs: 36_000 },
    26 * H,
  );
  faire('audit', null, { upnp: 'Essai/1.0 UPnP/1.1', cameras: [{ id: cam, port: 554, code: 401 }] }, 2 * H);
  for (const [k, latence, debit] of [
    [170, 151, 17.6e6],
    [120, 148, 18.4e6],
    [73, 155, 16.9e6],
    [26, 149, 18.1e6],
    [3, 153, 6.2e6],
  ])
    faire('connexion', null, { source: 'vpn', latence, pertes: k === 73 ? 2 : 0, debit }, k * H);
}
// Une deuxième maison aux mêmes adresses, vue par un agent. Un appareil inconnu y touche le honeypot, puis fouille le réseau.
const T = Date.now(),
  MIN = 60_000;
if (!lieux(db).some((x) => x.acces === 'agent')) {
  const id = creerLieu(db, 'Appartement du port', '10.99.0.0/24', 'agent'),
    t0 = T - 12 * MIN;
  const { id: agent, cle } = lier(
    db,
    { code: inviter(db, id, t0), nom: 'vieux-portable', systeme: 'linux-amd64', version: '0.8.3' },
    t0,
  )!;
  reglerHoneypot(db, agent, true);
  const vu = (n: number, nom: string, ports: number[] = []) => ({
    ip: `10.99.0.${n}`,
    mac: `02:00:00:00:01:${String(n).padStart(2, '0')}`,
    nom,
    latence: 2 + (n % 5),
    ports,
  });
  const calme = [
    vu(1, 'box', [80]),
    vu(20, 'tv-salon', [8009]),
    vu(30, 'imprimante', [631]),
    vu(52, 'iphone-b', [62078]),
  ];
  for (let k = 11; k >= 0; k--) {
    const t = T - k * MIN,
      h = (essais: number, identifiant: string) => ({
        t: t - 20_000,
        ip: '10.99.0.77',
        service: 'ssh',
        port: 22,
        identifiant,
        essais,
        secondes: 9,
      }),
      mac = (n: number) => `02:00:00:00:01:${String(n).padStart(2, '0')}`;
    recevoir(
      db,
      cle,
      {
        version: '0.8.3',
        t,
        ecoute: 'ok',
        pieges: [21, 22, 23, 80, 445, 554],
        complet: true,
        internet: true,
        systeme: {
          nom: 'Debian GNU/Linux 12 (bookworm)',
          auto: k > 5,
          attente: 4,
          securite: 1,
          redemarrage: false,
          listes: t - 5 * 36e5,
        },
        box: { ms: 2, pertes: 0 },
        appareils: k < 8 ? [...calme, vu(77, 'esp-4c11')] : calme,
        ...(k === 4 && {
          honeypot: [h(3, 'admin'), h(2, 'root')],
          alertes: [{ genre: 'balayage', t: t - 40_000, ip: '10.99.0.77', mac: mac(77), adresses: 212, secondes: 40 }],
        }),
        ...(k === 3 && {
          alertes: [
            { genre: 'ports', t: t - 30_000, ip: '10.99.0.77', mac: mac(77), ports: 100, secondes: 6, nmap: true },
          ],
          honeypot: [
            {
              ...h(4, ''),
              service: 'http',
              port: 80,
              client: 'Mozilla/5.0 (compatible; Nmap Scripting Engine)',
              demandes: ['GET /', 'GET /login.cgi', 'OPTIONS /'],
            },
          ],
        }),
        annonces: [
          {
            mac: mac(20),
            par: ['mdns', 'ssdp'],
            nom: 'tv-salon',
            systeme: 'Linux UPnP/1.0',
            services: ['googlecast', 'androidtvremote2', 'mediarenderer'],
          },
          { mac: mac(30), par: ['dhcp', 'mdns'], nom: 'imprimante', services: ['ipp', 'printer', 'uscan', 'http'] },
        ],
        journal: [
          [20, 'mdns', 'annonce', 'googlecast', 6],
          [20, 'mdns', 'annonce', 'androidtvremote2', 6],
          [20, 'ssdp', 'annonce', 'mediarenderer', 9],
          [30, 'mdns', 'annonce', 'ipp', 2],
          [1, 'arp', 'cherche', '10.99.0.20', 3],
          [1, 'ssdp', 'annonce', 'internetgatewaydevice', 4],
          ...(k === 9
            ? [
                [30, 'dhcp', 'demande', 'imprimante', 1],
                [20, 'llmnr', 'cherche', 'wpad', 2],
                [20, 'arp', 'cherche', '10.99.0.30', 1],
              ]
            : []),
          ...(k === 7
            ? [
                [77, 'dhcp', 'demande', 'esp-4c11 (udhcp 1.24)', 2],
                [77, 'arp', 'annonce', '10.99.0.77', 1],
              ]
            : []),
          ...(k === 4 ? [[77, 'arp', 'cherche', '', 240, 212]] : []),
          ...(k === 3 ? [[77, 'tcp', 'frappe', '', 104, 100]] : []),
        ].map(([n, proto, sens, quoi, fois, nombre]) => ({
          mac: mac(n as number),
          ip: `10.99.0.${n}`,
          proto,
          sens,
          quoi,
          fois,
          nombre,
          debut: t - 40_000,
          fin: t - 5000,
        })),
      },
      t,
    );
  }
  db.prepare("UPDATE appareil SET nom = 'Box' WHERE lieu = ? AND type = 'box'").run(id);
}
db.prepare('UPDATE agent SET vu = ?').run(Date.now());
ecrireReglage(db, 'porte', JSON.stringify({ ouverte: true, programme: true, version: '0.8.1' })); // pour montrer le tutoriel : la démo n'écoute sur aucun port
const mode = process.argv[2];
if (mode === 'panne') for (const ip of ['10.99.0.7', '10.99.0.21', '10.99.0.24', '10.99.0.52']) delete reseau[ip];
if (mode === 'injoignable') for (const ip of Object.keys(reseau)) delete reseau[ip];
for (let i = 0; i < 4; i++) await mesurer(db, l(), sonde);
ecrireReglage(db, 'collecteur_vu', String(Date.now() + (mode === 'arret' ? -3 * 36e5 : 86_400_000))); // la démo n'a pas de collecteur : pas d'alerte « arrêtée » pendant un jour
console.log(`Démo prête (${mode ?? 'calme'}).`);
