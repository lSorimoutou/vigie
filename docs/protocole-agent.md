# Le protocole de l'agent

L'agent appelle Vigie, jamais l'inverse. Une seule porte, tenue par le collecteur (`src/collecteur/reception.ts`, port 48241). Elle ne sert rien d'autre : ni l'interface, ni les données.

## Adresses

| Appel                                                | Pour quoi                                                                                                         |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `GET /agent.sh`                                      | Le script d'installation (texte).                                                                                 |
| `GET /agent/linux-amd64`, `linux-arm64`, `linux-arm` | Le programme.                                                                                                     |
| `GET /agent/MANIFESTE`                               | La version de l'agent (`vigie-agent 0.6.0`), puis une ligne « empreinte SHA-256, deux espaces, nom » par fichier. |
| `GET /agent/MANIFESTE.sig`                           | La signature Ed25519 de ce manifeste, en base64.                                                                  |
| `POST /lier`                                         | Échange un code à usage unique contre une clé.                                                                    |
| `POST /releve`                                       | Envoie ce que l'agent voit, reçoit ce qu'il doit faire.                                                           |

Tout est en JSON UTF-8, 1 Mo au plus. Les durées et dates sont en millisecondes.

## POST /lier

Demande : `{ "code": "ABCD-EFGH", "nom": "vieux-portable", "systeme": "linux-amd64", "version": "0.6.0" }`
Réponse 200 : `{ "id": "…", "cle": "…" }`. La clé (32 octets au hasard, base64url) n'est montrée qu'ici ; Vigie n'en garde que l'empreinte SHA-256.
Réponse 403 : code faux, déjà utilisé, ou de plus de 15 minutes. Réponse 429 : trop d'essais.
Le code : 8 caractères parmi `ABCDEFGHJKMNPQRSTUVWXYZ23456789`, avec un tiret au milieu. Tiret et casse ignorés à la lecture.

## POST /releve

En-tête `authorization: Bearer <clé>`. Réponse 401 : agent révoqué, il s'arrête et n'insiste pas.

```json
{
  "version": "0.8.1",
  "t": 1798200000000,
  "complet": true,
  "internet": true,
  "coupures": [{ "debut": 1798190000000, "fin": 1798190360000 }],
  "box": { "ms": 2, "pertes": 0 },
  "appareils": [
    { "ip": "192.168.1.21", "mac": "02:00:00:00:00:21", "nom": "cam-portail", "latence": 4, "ports": [554] }
  ],
  "alertes": [
    {
      "genre": "balayage",
      "t": 1798199990000,
      "ip": "192.168.1.63",
      "mac": "02:00:00:00:00:63",
      "adresses": 212,
      "secondes": 40
    },
    { "genre": "dhcp", "t": 1798199990000, "ip": "192.168.1.7", "mac": "02:00:00:00:00:07" },
    {
      "genre": "ports",
      "t": 1798199990000,
      "ip": "192.168.1.63",
      "mac": "02:00:00:00:00:63",
      "ports": 100,
      "secondes": 6,
      "nmap": true
    },
    {
      "genre": "usurpation",
      "t": 1798199990000,
      "ip": "192.168.1.1",
      "mac": "02:00:00:00:00:63",
      "avant": "02:00:00:00:00:01"
    }
  ],
  "honeypot": [
    {
      "t": 1798199990000,
      "ip": "192.168.1.63",
      "service": "ssh",
      "port": 22,
      "identifiant": "admin",
      "essais": 3,
      "secondes": 12,
      "client": "SSH-2.0-OpenSSH_9.2",
      "demandes": []
    }
  ],
  "annonces": [
    {
      "mac": "02:00:00:00:00:12",
      "ip": "192.168.1.12",
      "par": ["mdns", "ssdp"],
      "nom": "tv-salon",
      "systeme": "Linux UPnP/1.0",
      "services": ["googlecast"]
    }
  ],
  "journal": [
    {
      "mac": "02:00:00:00:00:12",
      "ip": "192.168.1.12",
      "proto": "mdns",
      "sens": "annonce",
      "quoi": "googlecast",
      "fois": 6,
      "debut": 1798199950000,
      "fin": 1798199990000
    }
  ],
  "resultats": [{ "tache": 12, "brut": {} }, { "tache": 13, "erreur": "…" }],
  "maj": { "version": "0.8.2", "erreur": "la signature n'est pas la bonne", "t": 1798199990000 },
  "systeme": {
    "nom": "Debian GNU/Linux 12",
    "auto": true,
    "attente": 3,
    "securite": 1,
    "redemarrage": false,
    "listes": 1798190000000
  },
  "ecoute": "ok",
  "pieges": [21, 22, 80]
}
```

- `t` est l'heure de l'agent à l'envoi. Vigie ne lui fait pas confiance : elle garde l'écart entre `t` et chaque date, et l'applique à sa propre horloge.
- `complet` : vrai une fois par minute, avec l'inventaire entier dans `appareils` (ceux qui répondent maintenant, la box comprise) et `box`. Faux toutes les 10 secondes, ou tout de suite pour une alerte ou un honeypot : `appareils` est alors vide et ne dit rien des absents.
- `ports` : seulement pour une adresse que l'agent voit pour la première fois depuis son démarrage, parmi 80, 443, 554, 631, 4070, 6444, 8009, 9100, 55443, 62078.
- `alertes` : pour un balayage, `ip` est dans la plage, ou absente si l'appareil la cache (`mac` est alors obligatoire). Pour un autre serveur DHCP, toute adresse privée est acceptée : un routeur rebranché a souvent la sienne.
- `ports` dans `alertes` : l'appareil a essayé beaucoup de ports de l'agent en peu de temps. `nmap` : ses messages portent la signature de ce programme. `usurpation` : une autre adresse MAC (`mac`) répond à la place de la box, connue jusque-là sous `avant`.
- `annonces` : dans un relevé complet, ce que les appareils disent d'eux-mêmes à toute la maison. `par` : `dhcp`, `mdns`, `ssdp`, `llmnr` ou `netbios`. L'agent écoute, sans poser de question.
- `journal` (depuis l'agent 0.8.0) : dans un relevé complet, les messages envoyés à toute la maison depuis le précédent, 200 lignes au plus. Un même message répété tient en une ligne (`fois`). Au-delà de 12 choses différentes, `nombre` les compte et `quoi` est absent.
  - `proto` et `sens` : `arp`, `mdns`, `ssdp` et `netbios` (`cherche` ou `annonce`), `dhcp` (`demande` ou `distribue`), `llmnr` (`cherche`), `tcp` (`frappe` : un port de l'agent essayé).
  - L'agent laisse de côté ses propres messages, les réponses ordinaires et les noms choisis par la famille. Il ne sait pas qui est personnel : Vigie jette ces lignes à l'arrivée.
- `client` et `demandes` : le programme qui touche le honeypot, et au plus 5 demandes. Jamais un mot de passe.
- L'agent écarte les cartes de sa propre machine : il ne se signale pas.
- `coupures` : Internet ne répondait plus, mais la box si. Envoyées au retour de la connexion.
- `mac`, `nom`, `ip`, `identifiant` et tout ce qui est dans `annonces`, `journal`, `client` et `demandes` viennent du réseau : Vigie les vérifie et les affiche comme du texte.
- Un relevé non reçu est gardé par l'agent (alertes, honeypot, coupures, résultats, journal ; 200 de chaque au plus) et renvoyé plus tard. L'inventaire, lui, ne se rattrape pas.
- `maj` : la dernière mise à jour de l'agent a échoué. Absent sinon.
- `systeme` : dans un relevé complet, l'état des mises à jour du Linux. `auto` : les mises à jour de sécurité automatiques sont actives. `attente` et `securite` : nombre de paquets. `listes` : date des listes de paquets. Une valeur inconnue est absente ou `null`.
- `ecoute` (depuis l'agent 0.8.3) : `ok`, ou la raison pour laquelle l'agent n'entend pas le réseau. Sans `ok`, l'audit ne dit jamais « bon » pour les comportements suspects.
- `pieges` (depuis l'agent 0.8.3) : les ports que le honeypot a vraiment ouverts. Absent s'il n'est pas demandé.
- Le mot de passe essayé sur le honeypot n'est jamais envoyé, ni écrit nulle part.

Réponse 200 :

```json
{
  "plage": "192.168.1.0/24",
  "box": "192.168.1.1",
  "honeypot": true,
  "taches": [{ "id": 12, "genre": "analyse", "ip": "192.168.1.21" }, { "id": 13, "genre": "connexion" }],
  "maj": "0.7.1"
}
```

`taches` est une liste fermée : `analyse` et `connexion`, rien d'autre. Une tâche est redite tant que son résultat n'est pas arrivé : l'agent écarte celles qu'il a déjà. L'agent refuse un genre inconnu, et une adresse hors de `plage`. Il refuse aussi une `plage` qui n'est pas une de celles de ses propres cartes réseau.

`brut` d'une analyse : `{ "ouverts": [{ "port": 80, "protocole": "tcp", "indice": "HTTP/1.1 200 OK" }], "dureeMs": 38000 }`.
`brut` d'une connexion : `{ "source": "agent", "latence": 12, "pertes": 0, "debit": 310000000 }`, débit en bits par seconde ou `null`.

L'analyse essaie les mêmes 100 ports que `src/collecteur/analyse.ts`, dans le même ordre. Les deux listes changent ensemble, sinon un service déjà là passerait pour nouveau.

## Mettre l'agent à jour

`maj` n'est envoyé qu'après ton accord dans Vigie, mot de passe redonné, et pour la version que tu as acceptée. C'est un signal, pas un ordre : l'agent ne croit que la signature.

1. L'agent, sans droits, lève un drapeau vide (`/run/vigie-agent/maj`). Rien d'autre ne passe de lui au service qui a les droits.
2. `vigie-maj.service` télécharge le manifeste et sa signature, puis vérifie la signature avec la clé publique compilée dans l'agent (`agent/cle-publique`).
3. Il refuse une version qui n'est pas plus récente que la sienne, puis un programme dont l'empreinte n'est pas celle du manifeste.
4. Il garde l'ancien programme, installe le nouveau et attend 90 secondes une réponse de Vigie. Sans réponse, l'ancien revient.
5. Machine éteinte au milieu : au démarrage, l'ancien programme est encore là. Le service vérifie que l'agent parle à Vigie, sinon il remet l'ancien.
6. Après un échec, il attend 3 minutes avant d'accepter une autre demande.

La clé secrète est dans le Trousseau du Mac du mainteneur. Un serveur Vigie piraté peut donc retenir une mise à jour, mais pas en fabriquer une.

Ce que la signature ne couvre pas :

- L'accord vient de Vigie, et l'agent ne peut pas le vérifier. Un serveur piraté pourrait installer sans toi une version plus récente, mais seulement une que l'auteur a signée.
- Chaque lancement de `agent.sh` fait confiance à Vigie : le script et la clé publique viennent d'elle.
- Un serveur piraté peut arrêter un agent, en répondant 401.
- Le retour arrière juge une seule chose : le nouvel agent joint Vigie. Un défaut ailleurs, par exemple dans le honeypot, demande une version suivante.

La version de l'agent est dans `agent/version`, séparée de celle de Vigie. Elle change quand un fichier de `agent/` change. Ensuite : `node agent/signer.mjs`.
La construction est reproductible : le `Dockerfile` refait les mêmes fichiers et s'arrête si la signature ne les couvre pas.

## Transport

`http://` n'est accepté par l'agent que si l'adresse mène au réseau Tailscale (`100.64.0.0/10`, `fd7a:115c:a1e0::/48`), qui chiffre déjà, ou à la machine elle-même. Sinon, `https://` est exigé, même dans la maison ou par un autre VPN : l'agent ne sait pas reconnaître une adresse privée chiffrée d'une adresse privée en clair, et sa clé pourrait être lue.
