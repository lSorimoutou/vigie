// Construit l'agent et signe sa liste de fichiers : node agent/signer.mjs
// Pour le mainteneur, sous macOS, jamais sur le serveur. La clé secrète vit dans le Trousseau : elle n'est ni affichée, ni écrite dans un fichier, ni passée en argument.
// Sans Mac, ou pour ta propre version de l'agent : CLE_SIGNATURE=/chemin/cle.pem node agent/signer.mjs. Voir CONTRIBUTING.md.
// La première fois, elle est créée. Ensuite, le Trousseau demande ton accord à chaque signature : « Autoriser », jamais « Toujours autoriser ».

import { execFileSync, spawnSync } from 'node:child_process';
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

process.chdir(import.meta.dirname);
const SERVICE = 'vigie-signature-agents',
  PUBLIQUE = 'cle-publique',
  TROUSSEAU = process.env.TROUSSEAU ? [process.env.TROUSSEAU] : []; // un autre trousseau, pour essayer
const arret = (m) => {
  console.error(m);
  process.exit(1);
};
const security = (args, input) => spawnSync('/usr/bin/security', args, { input, encoding: 'utf8' });
const enClair = (cle) => createPublicKey(cle).export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64');

const fichier = process.env.CLE_SIGNATURE;
const rangee = !fichier && security(['find-generic-password', '-s', SERVICE, ...TROUSSEAU]).status === 0;
let cle;
if (fichier) {
  cle = createPrivateKey(readFileSync(fichier));
  if (cle.asymmetricKeyType !== 'ed25519') arret('Il faut une clé Ed25519 : openssl genpkey -algorithm ed25519.');
  if (!existsSync(PUBLIQUE))
    writeFileSync(
      PUBLIQUE,
      `# La clé qui signe l’agent. La moitié secrète reste chez celui qui publie.\n${enClair(cle)}\n`,
    );
} else if (!existsSync(PUBLIQUE)) {
  if (rangee)
    arret(`Le Trousseau contient déjà « ${SERVICE} », mais agent/${PUBLIQUE} manque. Remets ce fichier avec Git.`);
  cle = generateKeyPairSync('ed25519').privateKey;
  const secret = cle.export({ type: 'pkcs8', format: 'der' }).toString('base64');
  // -T "" : aucun programme n'a la clé sans demander, pas même celui-ci.
  const r = security(
    ['-i'],
    `add-generic-password -a vigie -s ${SERVICE} -l "Vigie, signature des agents" -T "" -w "${secret}" ${TROUSSEAU.map((t) => `"${t}"`)}\n`,
  );
  if (r.status !== 0 || security(['find-generic-password', '-s', SERVICE, ...TROUSSEAU]).status !== 0)
    arret('Le Trousseau n’a pas gardé la clé. Rien n’est créé.');
  writeFileSync(
    PUBLIQUE,
    `# La clé qui signe l’agent. La moitié secrète est dans le Trousseau du Mac qui publie Vigie, jamais ici.\n${enClair(cle)}\n`,
  );
  console.log(
    `Clé créée et rangée dans le Trousseau, sous le nom « ${SERVICE} ». Fais-en une copie de secours : voir CONTRIBUTING.md.`,
  );
} else {
  if (!rangee)
    arret(`La clé « ${SERVICE} » n’est pas dans ce Trousseau. Remets ta copie de secours : voir CONTRIBUTING.md.`);
  console.log('Le Trousseau va demander ton accord. Choisis « Autoriser ».');
  const r = security(['find-generic-password', '-s', SERVICE, '-w', ...TROUSSEAU]);
  if (r.status !== 0) arret('Pas d’accord du Trousseau : rien n’est signé.');
  try {
    cle = createPrivateKey({ key: Buffer.from(r.stdout.trim(), 'base64'), type: 'pkcs8', format: 'der' });
  } catch {
    arret('La clé du Trousseau est illisible.');
  }
}
if (!readFileSync(PUBLIQUE, 'utf8').split('\n').includes(enClair(cle)))
  arret(`Ce n’est pas la clé de agent/${PUBLIQUE} : les agents refuseraient cette signature.`);

// La même image de Go que le Dockerfile : le serveur reconstruira les mêmes fichiers, à l'octet près.
const image = /^FROM .*?(golang:\S+)/m.exec(readFileSync('../Dockerfile', 'utf8'))[1];
const source = execFileSync('tar', ['--no-xattrs', '--no-mac-metadata', '--exclude', 'dist', '-cf', '-', '.'], {
  maxBuffer: 1e8,
});
const manifeste = execFileSync(
  'docker',
  [
    'run',
    '--rm',
    '-i',
    image,
    'sh',
    '-c',
    'mkdir /a && cd /a && tar x && sh construire.sh sans-signature >&2 && cat dist/MANIFESTE',
  ],
  { input: source, stdio: ['pipe', 'pipe', 'inherit'] },
);
writeFileSync('MANIFESTE.sig', `${sign(null, manifeste, cle).toString('base64')}\n`);
console.log(
  `Signé : ${manifeste.toString().split('\n')[0]}. Committe agent/${PUBLIQUE} et agent/MANIFESTE.sig avec le reste.`,
);
