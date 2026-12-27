# Sécurité de Vigie

Pour la version 0.13.1.

La question de départ : **quelqu'un entre dans la maison, prend le relais ou un agent. Peut-il remonter jusqu'au serveur privé ?**

Deux cas :

- **Vigie est dans la maison.** Rien ne sépare un intrus de son serveur : il peut l'appeler. Le protègent le mot de passe de Vigie, un système à jour, et le moins d'apps possible sur la même machine. En `http://`, le mot de passe circule en clair dans la maison : ouvre Vigie par un VPN ou un proxy en `https://`. Le proxy doit envoyer `X-Forwarded-Proto: https`, pour que la session ne parte jamais en clair.
- **Vigie est ailleurs et joint la maison par un VPN.** C'est le cas décrit dans la suite, avec Tailscale comme exemple.

Réponse courte, avec Tailscale : pas en ouvrant une connexion, tant que la règle Tailscale est bien écrite. Il lui faudrait piéger une réponse que Vigie lit, trouver une faille dedans, puis sortir du conteneur. Le résumé est aussi dans l'app : Réglages, « Sécurité ».

## Qui peut appeler qui

```mermaid
flowchart TB
  subgraph S[Ton serveur]
    W[Vigie, l'interface] --- B[(Base)] --- C[Vigie, le collecteur]
    A[Tes autres apps]
  end
  subgraph T[Tailscale]
    R{{Règles : qui peut appeler qui}}
  end
  subgraph M[La maison]
    L[Relais] --- X[Box, caméras, télés]
  end
  toi([Tes appareils]) -->|autorisé| W
  C -->|autorisé : poser une question| R --> L
  L --x|refusé, aucune règle| R
```

- Tailscale est **directionnel** : autoriser A vers B n'autorise pas B vers A.
- Le relais porte une étiquette (`tag:relais`). Une étiquette remplace le compte de la personne : il n'hérite d'aucun de tes droits.
- Le relais masque les appareils derrière lui : pour Tailscale, une caméra qui passerait par lui, c'est lui, avec les mêmes refus.
- Une réponse à une question de Vigie passe, une nouvelle conversation non.

## Jusqu'où irait un intrus

Les protections des étapes 4 et 5 viennent du fichier `compose.yml` fourni. Lancée autrement, l'image ne les a pas toutes.

```mermaid
flowchart TB
  E1[Étape 1 : Il prend une caméra, puis le relais] -->|possible| E2[Étape 2 : Il appelle le serveur]
  E2 -->|refusé par Tailscale| STOP1((Arrêté))
  E1 --> E3[Étape 3 : Il attend Vigie et répond de travers]
  E3 -->|réponse bornée et vérifiée| STOP2((Il peut mentir, pas commander))
  E3 -->|il lui faut une faille inconnue| E4[Étape 4 : Il contrôle le collecteur]
  E4 -->|conteneur sans droits, réseau à part| E5[Étape 5 : Il cherche la suite]
  E5 --> F1[Lire la base de Vigie et ses mots de passe]
  E5 --> F2[Joindre ce que le serveur peut joindre]
```

| Étape                   | Ce qui l'arrête                                                                                                                                | Ce qui reste                                                                                                                                                                  |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Prendre le relais    | Rien dans Vigie. Appareil à jour, rien d'inutile installé.                                                                                     | C'est le maillon le plus exposé.                                                                                                                                              |
| 2. Appeler le serveur   | La règle Tailscale.                                                                                                                            | Une règle trop large rouvre tout : voir le test plus bas.                                                                                                                     |
| 3. Piéger une réponse   | Taille et durée limitées, chaque champ vérifié, rien n'est exécuté, aucune redirection suivie, le texte reçu est nettoyé avant d'être affiché. | Il peut inventer une panne ou cacher la sienne. Une liste d'ouvertures absurde donne une seule alerte par lecture.                                                            |
| 4. Sortir du collecteur | Utilisateur ordinaire, disque en lecture seule, aucune capacité Linux, pas de nouveaux privilèges, aucun accès à Docker, aucun port ouvert.    | Une faille du noyau. Il a déjà la base : il peut donc aussi ouvrir l'interface.                                                                                               |
| 5. Aller plus loin      | Un réseau Docker à part : les autres apps ne sont pas joignables directement.                                                                  | Les ports publiés par le serveur lui-même (SSH, apps) restent joignables, protégés par leur propre mot de passe. Et le serveur peut joindre le reste de ton réseau Tailscale. |

## Le mot de passe de Vigie

- **À la première ouverture**, Vigie demande un code affiché dans les journaux du serveur. Sans lui, le premier appareil de la maison à ouvrir la page choisirait le mot de passe.
- Vigie garde une empreinte (scrypt), jamais le mot de passe. S'il est donné par `VIGIE_PASSWORD`, il est dans la configuration du serveur.
- Une erreur coûte une seconde, un essai à la fois. Un appareil qui s'est déjà connecté attend dans sa propre file : un inconnu qui insiste ne le bloque pas. Un nouvel appareil, lui, attend avec les inconnus : pendant une telle attaque, connecte-toi depuis un appareil connu.
- Une session dure 90 jours. Se déconnecter, ou changer de mot de passe, coupe toutes les sessions.
- Il n'y a qu'un compte, et pas de second facteur : n'expose pas Vigie à Internet.

## Ce que Vigie ne voit pas

- **Un intrus qui prend le nom d'un appareil connu et absent.** Sans agent, Vigie le reconnaît à son nom, et ne prévient pas. Avec un agent, l'adresse MAC des objets le trahit, pas celle des téléphones après un redémarrage.
- **Un faux serveur DHCP qui se présente avec l'adresse de la box.**
- **Une attaque en IPv6** : l'agent n'écoute que l'IPv4.
- **Un compte de la machine de l'agent** peut envoyer de faux contacts au honeypot, ou l'empêcher d'ouvrir.
- **Les agents derrière un même proxy** partagent leur limite d'essais : dix mauvais codes bloquent l'installation d'un agent pendant 15 minutes.

## Le mot de passe de la box

```mermaid
flowchart LR
  toi([Toi]) -->|HTTPS, Tailscale| W[Vigie]
  W -->|AES-256-GCM| B[(Base)]
  B --> C[Collecteur]
  C -->|Tailscale| L[Relais]
  L -->|HTTPS, certificat retenu| X[Box]
```

- **Dans la base**, il est chiffré avec une clé tirée de `VIGIE_CLE`, que le serveur donne au démarrage. Un mot de passe noté avant est chiffré au premier démarrage avec la clé. Sans clé, il reste en clair, et la page « La Livebox » le dit. Une copie ou une sauvegarde de la base seule ne le livre pas. Quelqu'un qui contrôle le serveur, si : Vigie doit pouvoir le relire seule. Celui des e-mails est protégé pareil.
- **Vers la box**, Vigie essaie d'abord une question sans mot de passe en HTTPS. Si la box répond, elle retient l'empreinte du certificat avant d'envoyer le mot de passe, et la vérifie avant chaque envoi. S'il change, rien ne part, le mot de passe est effacé et une alerte part. Elle ne revient jamais au non chiffré d'elle-même : un intrus pourrait bloquer le chiffrement exprès.
- **Sans HTTPS sur la box**, Vigie s'arrête et demande ton accord.
- **Refusé une fois**, il est effacé.
- **Lecture seule** : le code contient la liste fermée des questions possibles (`Lecture`, dans `src/collecteur/boites/livebox.ts`). Aucune ne change la box. Le mot de passe lui-même donne pourtant tous les droits : c'est pour cela qu'il est protégé.
- **La clé du Wi-Fi** arrive avec la réponse sur les réseaux Wi-Fi. Vigie compare son début au mot de passe de la box, pour savoir si celui-ci est encore celui d'usine, puis l'oublie. Elle n'est ni gardée, ni affichée, ni notée.

Limite : à la toute première connexion, Vigie croit le certificat qu'elle voit.

## Si c'est un agent, pas un relais

- L'agent appelle Vigie, sur un seul port, avec une clé qui ne vaut que pour sa maison. Vigie garde seulement l'empreinte de cette clé.
- Cette clé permet d'envoyer des mesures, jamais de lire Vigie. Volée, elle permet de mentir sur cette maison. « Révoquer » la coupe tout de suite.
- Il faut alors une règle Tailscale de l'agent vers ce port, et rien d'autre. C'est la seule porte de la maison vers le serveur. Elle reste fermée tant que `PORTE` n'est pas donnée.
- Il écoute les annonces et les tentatives de connexion, jamais le contenu ni les sites visités. Tout ce qu'il entend est lu avec des limites strictes : un message piégé est écarté.
- Le journal du réseau garde ces messages 30 jours, avec leur heure. Rien pour un téléphone, une tablette ou un ordinateur, ni pour un message qui en cite un : Vigie le jette à l'arrivée. Les lignes d'une télé disent quand elle est allumée.
- Le honeypot tourne à part, sans accès à la clé, et ne parle qu'à la maison.
- Ses mises à jour sont signées sur le Mac du mainteneur. Un serveur piraté ne peut pas en fabriquer une.

## L'autre sens : un serveur piraté

C'est la vraie faiblesse, et Vigie ne peut pas la supprimer : pour surveiller la maison, le serveur doit pouvoir la joindre. Quelqu'un qui le contrôle atteint donc la maison à travers le relais, et lit les mots de passe que Vigie utilise. Ce qui réduit le risque :

1. Tenir le serveur et ses apps à jour, et ouvrir le moins d'apps possible à Internet.
2. SSH par clé, jamais par mot de passe.
3. Limiter dans Tailscale ce que le serveur peut joindre : la plage de la maison, pas tes ordinateurs ni tes téléphones.

## À vérifier toi-même

**1. Le relais n'a aucun droit.** Dans la console Tailscale, « Access controls », ajoute ce test en remplaçant l'adresse par celle de ton serveur. Tailscale refusera ensuite toute règle qui le contredit.

```json
"tests": [
  { "src": "tag:relais", "deny": ["100.x.y.z:22", "100.x.y.z:80", "100.x.y.z:443"] }
]
```

**2. Rien d'inutile n'est ouvert à Internet**, ni sur la box (Réglages, « La box »), ni sur le serveur.

**3. Le relais est à jour**, et tu reconnais chaque application installée dessus.

À refaire après un changement de règle Tailscale, une nouvelle app ouverte à Internet, ou un nouveau relais.

## En cas de doute

| Ce qui se passe                               | Le geste                                                                                                                                |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Le relais est volé ou se comporte bizarrement | Tailscale, « Machines » : retire-le.                                                                                                    |
| Le mot de passe de la box a pu être lu        | Change-le dans la page de la box, puis relie-la de nouveau.                                                                             |
| La machine d'un agent est en cause            | Réglages, « Agents » : « Révoquer ».                                                                                                    |
| Le serveur est peut-être piraté               | Retire d'abord le relais de Tailscale : la maison est coupée du serveur. Change ensuite le mot de passe de la box et celui des e-mails. |

## Sources

- Tailscale : [règles d'accès](https://tailscale.com/docs/features/access-control/acls), [étiquettes](https://tailscale.com/docs/features/tags), [relais de réseau](https://tailscale.com/docs/features/subnet-routers), [tests d'une règle](https://tailscale.com/docs/reference/syntax/policy-file)
- Interface de la Livebox, non officielle : [LiveboxMonitor](https://github.com/p-dor/LiveboxMonitor), [sysbus](https://github.com/rene-d/sysbus)
