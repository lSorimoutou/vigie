# Participer

Merci. Une idée ou un défaut : ouvre une « issue », en français ou en anglais. Pour un gros changement, parlons-en avant.

## Modifier Vigie

Node 26 et Docker suffisent. `scripts/demo.ts` donne une maison inventée : n'essaie rien sur le réseau de quelqu'un d'autre.

```bash
npm ci
npm run format      # remet en forme et signale les erreurs courantes
npm run typecheck
npm test
```

- **Le plus simple qui marche.** Pas de nouvelle dépendance si quelques lignes suffisent.
- **Aucune vraie donnée** dans le code, les tests, la doc ou les captures : ni nom, ni adresse IP ou MAC d'une vraie maison. Les adresses d'exemple sont en `10.99.x.x` et `02:00:00:…`.
- **La vie privée d'abord.** Rien sur la présence des téléphones, tablettes et ordinateurs n'est enregistré.
- Une règle, un calcul ou une lecture du réseau vient avec son test.
- Les textes de l'interface sont en français simple.

En envoyant du code, tu acceptes qu'il soit publié sous la licence du projet, AGPL-3.0.

## Ajouter une box

Il faut pouvoir l'essayer sur une vraie box, la tienne. Trois endroits :

1. `src/collecteur/boites/<box>.ts` : le pilote, qui remplit `Pilote` et `SessionBox` de `pilote.ts`. `livebox.ts` sert d'exemple.
2. `src/collecteur/box.ts` : une ligne dans `PILOTES`.
3. `src/lib/boites.ts` : `lue: true`, et quel mot de passe donner.

Que des lectures : un pilote ne change jamais un réglage de la box. Les tests tournent sur une fausse box, comme dans `volume.test.ts`, avec des réponses inventées.

## Modifier l'agent

Ses tests se lancent sans rien installer :

```bash
docker run --rm -v "$PWD/agent:/agent" -w /agent golang:1.26.12-alpine3.25 sh -c 'gofmt -l . && go vet ./... && go test ./...'
```

Un agent installé n'accepte que des mises à jour signées, et l'image ne se construit pas si la signature ne couvre pas le code. Pour essayer sans signer :

```bash
docker build --build-arg SIGNATURE=sans-signature -t vigie:essai .
```

La CI fait de même. C'est le mainteneur qui signe avant de publier.

**Ta propre version de l'agent.** Il te faut ta clé. Garde-la hors du dépôt et hors du serveur.

```bash
openssl genpkey -algorithm ed25519 -out ~/vigie-agents.pem
rm agent/cle-publique
CLE_SIGNATURE=~/vigie-agents.pem node agent/signer.mjs
```

Un agent déjà installé garde l'ancienne clé : relance sa commande d'installation une fois pour passer à la tienne.

## Pour le mainteneur

### Publier une version

1. Mets la même version dans `package.json`, `CHANGELOG.md` et l'en-tête de `docs/guide.md` et `docs/securite.md`, et dans `compose.yml`.
2. Si `agent/` a changé : nouvelle version dans `agent/version`, puis `node agent/signer.mjs` sur le Mac qui a la clé.
3. Fusionne dans `main`, attends que la CI soit verte, puis pousse l'étiquette `vX.Y.Z`. GitHub construit et publie l'image.

### La clé de signature

Elle est dans le Trousseau du Mac qui publie Vigie, sous le nom `vigie-signature-agents`. Elle n'est ni dans le dépôt, ni sur le serveur.

**Fais-en une copie de secours, une fois.** Dans le Terminal de ce Mac, puis colle dans ton gestionnaire de mots de passe :

```bash
security find-generic-password -s vigie-signature-agents -w | tr -d '\n' | pbcopy
```

Le Trousseau demande ton accord : choisis « Autoriser », jamais « Toujours autoriser ». Ensuite, copie autre chose pour vider le presse-papiers.

Pour la remettre sur un autre Mac, cette commande la demande sans l'afficher :

```bash
security add-generic-password -a vigie -s vigie-signature-agents -T "" -w
```

Sans cette copie, un Mac perdu oblige à réinstaller chaque agent à la main. Si quelqu'un d'autre a pu lire la clé, il faut en créer une autre et réinstaller les agents.
