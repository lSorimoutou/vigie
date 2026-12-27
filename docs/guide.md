# Guide de Vigie

Pour la version 0.14.0. L'installation est dans le [README](../README.md).

## Commencer

1. Ouvre Vigie et choisis son mot de passe, avec le code d'installation que donne `docker compose logs web`. Il se change ensuite dans Réglages, « Compte ».
   Oublié ? Mets-en un nouveau dans `VIGIE_PASSWORD`, dans le fichier `.env`, puis `docker compose up -d`.
2. Donne un nom à la maison et ses adresses (`192.168.1.0/24` pour la plupart des box). Vigie accepte une plage privée de 256 adresses au plus, de `/24` à `/30`.
   La box est supposée à la première adresse, comme `192.168.1.1`. Si la tienne est ailleurs, par exemple en `.254`, change l'adresse dans sa fiche.
3. Attends quelques minutes : les appareils arrivent seuls. Ceux que Vigie ne reconnaît pas portent « Nouveau ».

Vigie peut voir une maison de trois façons :

| Où est Vigie                                            | Ce que tu choisis en ajoutant le lieu                                                                                                |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Dans la maison, sur un Raspberry Pi ou un petit serveur | « Directement ». Pas de VPN à installer.                                                                                             |
| Ailleurs, avec un VPN vers la maison                    | « Directement ». Avec Tailscale : un relais allumé sur place, la route de la maison approuvée, et un serveur qui accepte les routes. |
| Ailleurs, sans relais                                   | « Par un agent installé sur place ». Voir « Installer un agent ».                                                                    |

Un relais VPN n'est pas un agent. Une machine qui sert de relais laisse passer les questions de Vigie, mais elle n'apparaît pas dans la liste des agents et n'écoute pas la maison.

## Les noms et les types

Vigie devine le type avec le nom que la box donne à l'appareil et les services qu'il propose. Sans nom utile, il porte celui de son type, par exemple « Climatiseur 2 ». Tout se corrige dans la fiche, et Vigie ne revient jamais sur ton choix.
Un téléphone en veille ne répond pas toujours, et beaucoup de caméras ou d'ampoules ne répondent jamais. Vigie les cherche alors une fois par heure par leur nom sur la box. La box garde un moment le nom d'un appareil parti : si tu retires sa fiche trop tôt, elle peut revenir. Avec l'« Adresse Wi-Fi privée », un iPhone peut revenir comme un nouvel appareil : « C'est le même que… » le réunit avec sa fiche.

## Lire la carte

| État                 | Ce que ça veut dire                                                                           |
| -------------------- | --------------------------------------------------------------------------------------------- |
| En ligne             | Il a répondu au dernier tour.                                                                 |
| Silencieux           | Il dort, c'est un appareil personnel, ou il n'est pas encore reconnu. Ce n'est pas une panne. |
| En panne             | Trois absences de suite, environ 3 minutes.                                                   |
| Touché par une panne | Il ne répond plus parce que ce dont il dépend est en panne.                                   |
| Lieu injoignable     | Plus rien ne répond : relais, box ou Internet. La carte montre le dernier état connu.         |

Un appareil important a un contour marqué, une icône inversée et une étoile. « Important » s'active dans sa fiche.

## Savoir si la surveillance tourne

En haut à droite, Vigie dit toujours si elle travaille. Touche ce mot pour voir quel maillon est en cause.

| Affiché    | Ce que ça veut dire                                                                                        |
| ---------- | ---------------------------------------------------------------------------------------------------------- |
| En marche  | La maison est vérifiée chaque minute.                                                                      |
| Arrêtée    | L'un des deux conteneurs ne tourne plus. Sur le serveur : `docker compose ps`, puis `docker compose logs`. |
| Lien coupé | Vigie tourne, mais plus rien ne répond dans la maison : relais, box ou Internet.                           |

Quand la surveillance repart après plus de 5 minutes d'arrêt, le journal le note avec la durée. Une surveillance arrêtée ne peut pas t'envoyer d'e-mail.

## Gestes

- Clique un appareil : sa fiche s'ouvre, et le journal ne montre plus que lui. La croix de la pastille enlève le filtre.
- Passe sur un appareil : deux ronds apparaissent. Tire celui de droite vers un autre appareil : le second dépend du premier.
- Clique un lien, puis « Détacher ». Un bouton « Annuler » apparaît après chaque changement de lien.
- « Simuler sa panne » montre ce qui s'arrêterait. Rien n'est coupé.
- Sur téléphone, la fiche se tire par le haut : vers le haut pour l'agrandir, vers le bas pour la fermer. Les liens se changent dedans, avec « Dépend de ».

## Recevoir les alertes par e-mail

Réglages, puis « Alertes ». Donne l'adresse d'envoi et son mot de passe, puis « Envoyer un essai et activer ». Avec Gmail, crée un mot de passe d'application : celui de ton compte sera refusé.

Ce qui déclenche un e-mail se choisit dans Réglages, « Règles ». Un proche qui arrive ou s'en va n'en déclenche jamais.

Un e-mail de panne dit aussi ce qui s'arrête avec l'appareil. Il ne contient jamais d'adresse ni de résultat d'analyse : ils restent dans Vigie.

Un e-mail se lit d'un coup d'œil : orange pour un problème, vert pour un retour, bleu pour un nouvel appareil, gris pour une information. En haut, un fil montre le chemin d'Internet jusqu'à l'appareil, et l'endroit où il est coupé. Plusieurs alertes proches tiennent dans un seul message.

**Vigie n'envoie jamais de lien.** Ses dessins sont joints au message : rien ne se charge d'Internet. Un e-mail à son nom qui contient un lien ne vient pas d'elle : ne clique pas. « Voir un exemple d'e-mail », dans « Alertes », montre le vrai modèle.

Si l'envoi échoue, Vigie l'écrit en haut de l'écran et réessaie toutes les 10 minutes. Rien n'est perdu.
Le mot de passe d'envoi est gardé dans la base de Vigie, sur ton serveur : une sauvegarde de cette base le contient.

## Les alertes, de la première à la dernière

« Alertes », en haut, garde un an tout ce que Vigie a signalé. Le chiffre à côté compte celles que personne n'a encore regardées, à partir du niveau moyen.

- **À traiter** : les plus graves en premier. **Traitées** et **Toutes** : l'historique, jour par jour.
- « Filtrer » cherche un mot, un appareil, un niveau ou un suivi. « Exporter » donne un fichier avec le suivi et tes notes.

Touche une alerte : tu lis quoi faire, ce qui s'est passé, pourquoi elle est partie, et si c'est déjà arrivé. À droite, ou en haut sur téléphone, tu dis où tu en es :

| Suivi           | Ce que ça veut dire                                 |
| --------------- | --------------------------------------------------- |
| Nouvelle        | Personne ne l'a encore regardée                     |
| Vue             | Tu sais qu'elle existe, elle reste à traiter        |
| En cours        | Tu cherches ce qui s'est passé                      |
| Vrai problème   | Une attaque ou une panne, et c'est réglé            |
| Normal          | C'est arrivé, mais sans danger : un essai, un achat |
| Faux positif    | Vigie s'est trompée                                 |
| Sans conclusion | Rien de sûr, tu la ranges quand même                |
| Rétablie seule  | Écrit par Vigie, quand une panne se termine         |

- **Chaque étape reste écrite**, avec sa date et ta note. « Rouvrir » remet l'alerte à traiter.
- **Dire « Faux positif » ne change pas la règle.** Pour ne plus recevoir la même alerte, ouvre sa règle ou touche « Ajouter aux exceptions », sur la même page.
- **Vigie range seule** une panne qui se termine, et un nouvel appareil que tu reconnais. Jamais une alerte que tu as mise en cours.
- **Une alerte déjà vue peut revenir** : si le même appareil insiste sur le honeypot et que le niveau monte, elle redevient nouvelle.
- Une analyse ou un test que tu as lancé reste dans les journaux, sans passer par ici.

Une alerte élevée ou critique s'affiche aussi en haut de la carte, avec le premier geste à faire. Elle y reste jusqu'à « C'est vu », sur tous tes appareils à la fois.

## Les règles et les niveaux

Tout ce qui arrive est noté dans les journaux. Une règle lui donne un niveau, et décide si un e-mail part. Elles sont dans Réglages, « Règles ».

| Niveau      | Ce que ça veut dire        | Exemples au départ                                     |
| ----------- | -------------------------- | ------------------------------------------------------ |
| Information | Noté, rien à faire         | Un objet annonce un nouveau service                    |
| Faible      | Bon à savoir               | Un nouvel appareil                                     |
| Moyen       | À regarder dans la journée | Un appareil important en panne, un nouveau port ouvert |
| Élevé       | À regarder tout de suite   | Le honeypot touché, le réseau fouillé                  |
| Critique    | Sans doute une attaque     | Un scan nmap, une machine qui prend la place de la box |

- **Quand plusieurs règles correspondent**, la plus haute donne le niveau. L'e-mail part si l'une d'elles le demande.
- **Changer une règle** : touche-la. Tout s'enregistre au fur et à mesure. En bas, Vigie montre ce que cette règle aurait compté ces 30 derniers jours.
- **En ajouter une** : « Nouvelle règle », puis choisis ce qu'elle surveille. Tu peux viser un appareil, un mot dans le détail, un nombre de fois en quelques minutes, ou des heures. Par exemple : le honeypot, entre 23 h et 6 h, critique.
- **La supprimer** : en bas de sa page. « Annuler » la ramène. « Rétablir celles de départ » remet les règles fournies, sans toucher aux tiennes.
- **Une fausse alerte ?** Ouvre-la dans « Alertes », puis « Ajouter aux exceptions ». L'appareil devient une exception de cette règle. « Autoriser », sur sa fiche, vaut pour toutes les règles du honeypot et des fouilles.

Une règle change ce qui arrive ensuite, pas le passé. Supprimer une règle n'efface rien des journaux.

**Ce qu'il faut pour voir un scan nmap.** Un agent dans la maison. Un relais VPN transmet les demandes de Vigie, mais il ne lui fait pas entendre ce qui se dit sur le réseau. Les règles concernées portent « Demande un agent » tant qu'il n'y en a pas.

L'agent ne se dénonce jamais lui-même. Mais si Vigie, ou son relais VPN, tourne dans la même maison sur une autre machine, ses scans quotidiens ressemblent à ceux d'un intrus : mets cette machine en exception.

## La latence

La fiche montre une moyenne par heure sur 24 heures. À distance, le trajet jusqu'à la maison est compris dedans : regarde surtout si elle change.
« Connexion lente » compare avec l'habitude des 7 derniers jours. Il faut donc une journée de mesures avant la première comparaison.

## Les appareils qui ne répondent pas

Certains appareils ignorent les pings et n'ouvrent aucun port. C'est plutôt bon signe pour leur sécurité, mais Vigie ne peut pas les tester. Tant qu'un appareil n'a jamais répondu, son silence n'est donc pas compté comme une panne.

| Ce que tu as       | Ce que Vigie sait de lui                                                                                                                                   |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rien de plus       | Son nom et son adresse. Il reste « Silencieux ».                                                                                                           |
| La Livebox reliée  | S'il est connecté, vérifié toutes les 10 minutes. En panne après trois absences, soit 20 à 30 minutes. La box fait aussi découvrir les appareils sans nom. |
| Un agent sur place | S'il est là, chaque minute, par la recherche d'adresse (ARP).                                                                                              |

Vigie sait s'il est connecté, jamais s'il fait bien son travail : une caméra connectée peut ne plus filmer. S'il s'endort souvent, coche-le dans sa fiche.

## Relier la box

Facultatif. Vigie sait lire la Livebox d'Orange. Pour une autre box, choisis-la dans la liste : un bouton prépare une demande publique sur GitHub. En attendant, tout le reste marche avec n'importe quelle box.

Avec le mot de passe de la box, Vigie lit ce qu'aucune sonde ne voit de l'extérieur. Elle ne change jamais rien.

1. Réglages, « Lieux », la maison, puis « La box ». Choisis ta box dans la liste.
2. Donne le mot de passe de la box, celui du compte « admin ».
3. L'essai se fait en quelques secondes. Les premiers volumes arrivent une heure plus tard.

| Ce que la box dit                                                         | À quoi ça sert                                                                                                       |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Ce qui est ouvert vers Internet : ports, IPv6, DMZ                        | L'audit dit quel appareil est exposé. Une nouvelle ouverture prévient, surtout si un objet l'a demandée seul (UPnP). |
| Pare-feu, chiffrement du Wi-Fi, WPS, mot de passe d'usine                 | L'audit répond à ta place.                                                                                           |
| La version de son logiciel                                                | Le journal note quand elle change.                                                                                   |
| Par où passe chaque appareil : Wi-Fi, câble, Wi-Fi invité, téléphone, USB | La vue « Box » de la carte.                                                                                          |
| Qui est connecté                                                          | Suivre une caméra ou une ampoule qui ignore les tests.                                                               |
| Ce que chaque objet envoie et reçoit                                      | Voir plus bas.                                                                                                       |
| Depuis quand elle est allumée                                             | Le journal note ses redémarrages.                                                                                    |

« Ce que Vigie lit » coupe les protections, les branchements ou le volume séparément. Vigie ne lit jamais le journal des appels. La clé du Wi-Fi arrive avec la réponse sur le Wi-Fi : elle est jetée aussitôt.
Le mot de passe est chiffré dans Vigie, et envoyé par une connexion chiffrée si la box la propose. Sinon, Vigie demande ton accord. Tout est expliqué dans le [guide de sécurité](securite.md).

| Affiché        | Ce que ça veut dire                                                                                                                 |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Essai en cours | Vigie se connecte à la box.                                                                                                         |
| Reliée         | La dernière lecture a marché.                                                                                                       |
| En erreur      | La box ne répond pas, ou ne donne pas le volume. Vigie réessaie toutes les heures.                                                  |
| Arrêtée        | Le mot de passe est effacé : arrêt demandé, mot de passe refusé, adresse ou certificat de la box changé. Redonne-le pour reprendre. |

### La vue « Box » de la carte

La carte range alors les appareils comme la box : Wi-Fi, câble, Wi-Fi invité, téléphone et USB. Un groupe vide reste affiché, car « personne sur le Wi-Fi invité » est une information.

- **2,4 GHz ou 5 GHz** est écrit sous le nom d'un appareil en Wi-Fi. « Répéteur » veut dire qu'il passe par un répéteur, d'après la box.
- **Un invité, un téléphone fixe ou une clé USB** n'a pas de fiche : seule la box le connaît, et Vigie ne le surveille pas.
- **Une prise téléphone affichée** ne garantit pas qu'un téléphone y est branché.
- **« Inconnus de la box »** : elle n'a rien dit de cet appareil.
- Derrière un répéteur d'une autre marque, la box peut dire « câble » pour un appareil en Wi-Fi.
- Un appareil éteint garde son dernier branchement connu. Les blocs ne se déplacent pas à la main : leur place est l'information.

C'est l'état de la dernière lecture, une par heure, sans historique : un invité parti disparaît à la lecture suivante.

### Le volume par objet

La Livebox compte ce que chaque appareil envoie et reçoit. Vigie lui demande les chiffres des objets connectés une fois par heure, et garde un total par jour pendant un an.

L'alerte « Volume » part quand un objet envoie plus de 5 fois son habitude, et plus de 100 Mo, dans la journée. L'habitude est la valeur du milieu de ses 30 derniers jours. Il faut 5 jours complets, sans compter le premier. Une seule alerte par objet et par jour, avec le total à ce moment-là : la fiche montre la suite.
Une alerte n'est pas une preuve de piratage : une mise à jour ou une longue vidéo suffit. Les chiffres de la box sont approximatifs, et Vigie ne voit ni les sites, ni le contenu, ni la destination.
Rien n'est compté pour la box, les répéteurs, un téléphone, une tablette, un ordinateur ou un appareil pas encore reconnu. L'interface de la Livebox n'est pas officielle : une mise à jour d'Orange peut arrêter le comptage.

## Analyser un appareil

Dans la fiche, « Analyser ». Vigie regarde pendant environ une minute quels services répondent, parmi une centaine de ports courants, et explique chacun.

| Affiché           | Ce que ça veut dire                                                     |
| ----------------- | ----------------------------------------------------------------------- |
| À revoir          | Un service qui mérite un geste. Le geste est écrit dessous.             |
| Vigie ne sait pas | Un service qu'elle ne reconnaît pas. Ni bon ni mauvais signe.           |
| Normal            | Courant sur ce type d'appareil.                                         |
| Nouveau           | Absent de l'analyse précédente. Le journal le note aussi, « Sécurité ». |

Un service se reconnaît à son numéro de port et à ce qu'il annonce : c'est un indice, pas une preuve. « Rien à revoir » ne veut pas dire « sans danger ». Si rien ne répond, l'appareil dort peut-être : Vigie ne conclut pas.
Un appareil personnel ne s'analyse qu'avec l'accord de la personne, à activer dans sa fiche. Vigie garde alors son dernier résultat seulement, sans l'heure.

## Scanner tout le réseau

« Scanner », en haut de la carte. Le scan ne se fie pas au ping : un appareil qui l'ignore est trouvé s'il a un port ouvert, ou un nom sur la box.

1. Chaque adresse sans fiche est essayée sur 18 ports courants. Une dizaine de minutes.
2. Chaque appareil est ensuite analysé, environ une minute chacun.

Un scan part seul une fois par jour, 24 heures après le dernier. Pour choisir l'heure, lance-le à la main : le suivant la garde, à peu de chose près. Si la maison est injoignable, il attend son retour. Le scan du jour reste discret : le journal note seulement un nouvel appareil, ou un service absent des dix dernières analyses.
Les téléphones, tablettes et ordinateurs connus n'en font pas partie. Lancé à la main, il prend aussi ceux dont l'analyse est autorisée.
Avec un agent, seule la deuxième étape a lieu : l'agent cherche déjà toutes les adresses chaque minute.
Les 65 535 ports ne sont pas tous essayés, et un appareil sans port ouvert ni nom reste invisible sans la Livebox ou un agent.

La fiche d'un appareil liste aussi ses ports, dans « Détails techniques », avec son adresse MAC si la Livebox ou un agent l'a donnée.

## L'audit

La page « Audit » compare la maison à des recommandations publiques : ANSSI, Cybermalveillance.gouv.fr, CISA, CIS Controls et la norme ETSI EN 303 645. Chaque constat donne sa source, ce que Vigie a vu, et le geste à faire.

- « Lancer l'audit » fait un scan complet, puis pose deux questions : à la box, si elle répond à UPnP ; à chaque caméra, si elle décrit sa vidéo sans mot de passe. Le scan du jour le fait aussi.
- En haut, le nombre de constats validés, puis une barre avec le bilan. Touche un morceau pour aller à sa liste.
- **À corriger** : il y a un geste à faire, le plus utile en premier. **Validé**, avec une coche verte : c'est fait. Tous les appareils concernés ont répondu et rien de mauvais, ou tu as répondu « Oui ». **En partie** : rien de mauvais, mais certains n'ont pas répondu, donc pas de coche verte. **Pas encore vérifié** : Vigie ne sait pas.
- **Comprendre les mots** : sous chaque constat, une explication sans jargon (port, UPnP, pare-feu, WPS…) et des liens vers des pages en français. On retrouve ce bloc dans une alerte, dans une règle et dans l'analyse d'un appareil.
- Une mesure vaut 7 jours. Ensuite, le constat redevient « pas encore vérifié ».
- **À toi de répondre** : mot de passe de la box, WPS, WPA2 ou WPA3, administration à distance… La sonde ne peut pas les voir sans essayer un mot de passe, et elle ne le fait jamais. Ta réponse vaut six mois. La Livebox reliée répond elle-même à une partie.

Ses limites : la box peut ne pas répondre à UPnP à travers le relais, même s'il est actif ; Vigie dit alors qu'elle ne sait pas. Avec un agent dans la maison, ces deux questions ne sont pas encore posées. Un service sur un port rare passe inaperçu. Les appareils personnels ne sont jamais jugés ni nommés. Plusieurs de ces textes sont écrits pour des entreprises ou des fabricants : c'est une aide, pas un certificat.

## Tester la connexion

Sur la carte, « Tester la connexion ». Le résultat arrive en 20 secondes environ, avec ton habitude dès la quatrième mesure.
Sans agent, le débit est celui de ton accès à la maison, à travers le VPN et le relais. Il est approché, et « Non mesurable » si la box a trop peu à envoyer. Avec un agent, c'est le vrai débit d'Internet dans la maison.

## Le rapport

Sur la carte, « Rapport ». Il résume les dernières 24 heures, les 30 derniers jours ou les 6 derniers mois : quoi faire, dans l'ordre, puis les pannes, la vitesse, les mises à jour et ce que Vigie ne sait pas. « Télécharger » donne un fichier seul, à garder ou à imprimer. « Recevoir par e-mail » l'envoie tout de suite. Aucun appareil personnel n'y figure.
Ce qui reste à faire se lit toujours sur un mois : une alerte plus ancienne compte dans les chiffres, sans rester à faire. Dans le résumé du jour, une alerte de sécurité est rappelée pendant une semaine.
Vigie ne lit pas les versions installées dans un objet : voir « Garder la maison à jour ».

### Le recevoir par e-mail

Réglages, puis « Rapports ». Il faut d'abord un compte d'envoi, dans « Alertes ». Les deux envois sont coupés au départ, et chacun a son interrupteur.

| Envoi              | Quand                                             | Contenu                                                                      |
| ------------------ | ------------------------------------------------- | ---------------------------------------------------------------------------- |
| Résumé du jour     | Chaque jour, à l'heure choisie                    | L'état, les chiffres des dernières 24 heures, et cinq choses à faire au plus |
| Rapport semestriel | Le 1er janvier et le 1er juillet, à la même heure | Le rapport complet sur 6 mois. Ce jour-là, il remplace le résumé.            |

- Rien ne part au moment où tu actives : le premier attend son heure. « Recevoir un résumé maintenant » en envoie un tout de suite.
- Le résumé part aussi quand tout va bien. S'il n'arrive pas un matin, Vigie est peut-être arrêtée.
- Plusieurs maisons tiennent dans un seul message.
- Un e-mail ne dit pas ce que les analyses ont trouvé, seulement combien de points sont à regarder.
- L'heure est celle de l'appareil avec lequel tu as réglé l'envoi des e-mails. Si Vigie était arrêtée à ce moment-là, l'envoi part à son retour : le même jour pour le résumé, n'importe quand dans le semestre pour le rapport.
- Pour ne plus rien recevoir, coupe l'interrupteur. Un e-mail de Vigie ne contient jamais de lien, donc pas de lien pour se désabonner non plus.

## Les journaux

« Journaux », en haut, cherche dans tous les lieux et tout l'historique d'un an. « Exporter » donne un fichier pour Excel ou Numbers, avec les filtres du moment. Chaque événement qui compte porte son niveau, et mène à la règle qui l'a décidé.

### Le journal du réseau

« Réseau », en haut des journaux, montre ce que les objets envoient à toute la maison. Il lui faut un agent sur place : un relais ne reçoit pas ces messages.

| Ce que tu lis                         | Ce que ça veut dire                                                                  |
| ------------------------------------- | ------------------------------------------------------------------------------------ |
| ARP cherche une adresse               | Il veut parler à cet appareil. Beaucoup d'adresses d'un coup : il fouille le réseau. |
| DHCP demande ou distribue une adresse | Il arrive sur le réseau. Seule la box doit en distribuer.                            |
| mDNS et SSDP annonce ou cherche       | Un service, comme Chromecast ou l'impression.                                        |
| LLMNR et NetBIOS cherche              | Un nom que la box ne connaît pas. Un pirate peut répondre à sa place.                |
| TCP essaie un port                    | Il a voulu se connecter à l'agent, qui n'a rien à lui offrir.                        |

- Un message répété tient en une ligne : « 48 fois depuis 21:20 ».
- La flèche ouvre le détail. « Créer une règle » suit cette ligne, avec le niveau que tu choisis. Tu reçois au plus une alerte par appareil et par jour.
- Tout est effacé après 30 jours. Au-delà de 50 000 lignes par maison, les plus anciennes partent avant.
- Les téléphones, tablettes et ordinateurs n'y sont jamais, ni les messages qui les citent. Un appareil encore inconnu y est : range-le comme personnel, ses lignes s'effacent.
- Les lignes d'une télé ou d'une enceinte montrent quand elle est allumée. Pense à le dire à ceux qui vivent là.

Ce que ce journal ne montre pas : les sites visités, le contenu des échanges, et ce que deux appareils se disent directement. L'agent ne les reçoit pas.

## Ce que les appareils annoncent

Beaucoup d'objets se présentent tout seuls à toute la maison : une télé dit qu'elle accepte Chromecast, une imprimante qu'elle imprime. L'agent écoute ces messages (DHCP, mDNS, SSDP, LLMNR, NetBIOS) sans rien demander. Tu les lis sur la fiche de l'appareil, dans les détails techniques.

- Un appareil sans nom reçoit celui qu'il annonce.
- Après une semaine, un service jamais entendu est noté dans les journaux. La règle « Nouvelle annonce sur le réseau » décide de la suite.
- La fiche ne garde pas l'heure de ces messages. Le journal du réseau, lui, la garde 30 jours.
- Rien n'est gardé pour un appareil personnel.

## Installer un agent

L'agent est un petit programme qui observe la maison de l'intérieur. Il est facultatif. Avec lui, Vigie voit aussi le vrai débit, les coupures d'Internet, un scan nmap, un appareil qui fouille le réseau, une box remplacée, et ce que les objets annoncent à toute la maison. Il appelle Vigie, jamais l'inverse : rien n'est ouvert vers Internet.

**Une fois, sur ton serveur : ouvrir la porte des agents.** Elle est fermée par défaut. Pour l'ouvrir, enlève les `#` prévus dans `compose.yml`, puis `docker compose up -d`. Elle écoute alors sur le port 3481, à l'adresse `VIGIE_ECOUTE` : celle de la maison ou du VPN, jamais l'adresse publique du serveur.

**L'adresse à donner à l'agent.** L'agent refuse d'envoyer sa clé en clair.

| Où est l'agent                               | Adresse                                                                                                    |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Sur la même machine que Vigie                | `http://127.0.0.1:3481`                                                                                    |
| Relié à Vigie par Tailscale                  | `http://` ou `https://`, avec le nom Tailscale du serveur                                                  |
| Ailleurs dans la maison, ou par un autre VPN | `https://` obligatoire. Il faut un proxy avec un certificat que la machine reconnaît, devant le port 3481. |

**Si tu passes par Tailscale : un seul droit.** Donne à la machine de l'agent une étiquette à elle, par exemple `tag:vigie-agent`, et une seule règle : joindre ton serveur sur le port 3481. Volée ou piratée, elle n'atteint alors rien d'autre chez toi.

**Dans la maison.**

1. Choisis une machine Linux toujours allumée, qui n'est à personne. Il faut un Linux récent, comme Debian 11 ou Ubuntu 22.04. Le Wi-Fi marche, le câble est mieux.
2. Dans Vigie : Réglages, « Agents », « Installer un agent ». Vigie donne une seule ligne à copier.
3. Colle-la dans le Terminal de la machine. Le code qu'elle contient marche une fois, pendant 15 minutes.
4. Vigie écrit « Agent connecté ». Les appareils arrivent en une minute ou deux.

La latence repart de zéro : mesurée sur place, elle n'a plus rien à voir avec celle du relais. L'alerte « Connexion lente » revient après une journée de mesures.
Le volume par objet se lit sur la box à travers un relais. Un lieu suivi seulement par un agent n'a pas de volume.

| Ce que tu veux          | Comment                                                                   |
| ----------------------- | ------------------------------------------------------------------------- |
| Mettre à jour l'agent   | Réglages, « Agents », « Mettre à jour ». Voir plus bas.                   |
| Le couper tout de suite | Réglages, « Agents », « Révoquer ». Sa clé ne marche plus.                |
| L'effacer de la machine | Dans son Terminal : `sudo vigie-agent retirer`.                           |
| Le réinstaller          | Efface-le, révoque l'ancien, puis recommence. Sinon Vigie en montre deux. |

Installé, il tourne sans compte utilisateur, avec un seul droit spécial, celui d'écouter le réseau de la maison. Il n'accepte que deux demandes de Vigie : analyser un appareil et tester la connexion. Il refuse toute adresse hors de la maison.

## Garder la maison à jour

Tout est dans Réglages, « Mises à jour » et « Agents ». Vigie demande ton accord à chaque fois.

**L'agent.** Quand une version plus récente existe, Vigie affiche « Mise à jour prête ». Tu acceptes avec le mot de passe de Vigie, et l'agent s'en occupe en quelques minutes, sans redémarrer sa machine.

- Il n'installe que ce que l'auteur de Vigie a signé. Un serveur Vigie piraté ne peut pas lui faire installer autre chose.
- Si la nouvelle version ne joint pas Vigie en 90 secondes, l'ancienne revient toute seule. Vigie te le dit, avec la raison.
- Machine éteinte : la mise à jour attend son retour. Coupée en plein milieu, elle est reprise ou annulée au démarrage.
- La commande d'installation, elle, fait confiance à ton serveur Vigie.

**Le Linux de sa machine.** Vigie montre combien de mises à jour attendent, combien touchent à la sécurité, et si elles se font seules. À l'installation de l'agent, une question propose d'activer celles de sécurité. Vigie ne redémarre jamais la machine : quand il le faut, elle te le dit. Cela marche avec Debian, Ubuntu et Raspberry Pi OS.

**Les objets.** Une caméra, une télé ou une box se met à jour dans son propre menu. Vigie donne les étapes et un message prêt à envoyer à la famille. « C'est vérifié » note la date, et le rappel revient dans six mois. Les étapes sont générales : les menus changent d'une marque à l'autre.
Les téléphones, tablettes et ordinateurs n'y sont pas : c'est l'affaire de leur propriétaire.

## Le honeypot

Un honeypot est un faux service. Personne n'a de raison d'y toucher : un contact peut être le signe d'un appareil piraté ou d'un intrus. Il est arrêté tant que tu ne l'actives pas dans Réglages, « Agents ».

- Il imite un accès SSH, un accès Telnet, un serveur FTP, une page et un flux vidéo de caméra, et un partage de fichiers. Si la machine utilise déjà un de ces ports, il le lui laisse.
- Il n'ouvre jamais de session. Il note l'appareil, l'heure, le nom essayé, le nombre d'essais, le programme utilisé et les pages demandées. Le mot de passe essayé est effacé aussitôt : ni noté, ni envoyé.
- Il ne répond qu'à la maison, jamais à Internet.
- Le premier contact envoie un e-mail tout de suite. Les suivants du même appareil se regroupent, et le niveau monte s'il insiste.
- « Autoriser » un appareil garde la note au journal, sans niveau ni e-mail. Utile pour tes propres essais.

Ses limites : si quelqu'un tape son mot de passe à la place du nom, ce texte est noté comme un nom. Un pare-feu sur la machine peut le cacher. Et une fouille très lente du réseau passe inaperçue.

Ne l'active pas sur l'ordinateur d'un proche. Et préviens la famille : une app qui cherche des appareils, comme une imprimante, peut y toucher sans mauvaise intention.

## Deux maisons avec les mêmes adresses

Beaucoup de box utilisent `192.168.1.x`. Deux solutions :

- Un numéro de site Tailscale (4via6), à donner quand tu ajoutes le lieu, et à annoncer sur le relais de la maison. Il faut que ton serveur puisse joindre les adresses IPv6 de Tailscale depuis Docker. Cela n'a pas encore été essayé sur un vrai réseau.
- Un agent dans la maison : il est chez elle, il n'y a pas de confusion.

## Vie privée

Un appareil « personnel » montre son état du moment. Vigie n'écrit jamais quand il arrive ou part. Cocher ce réglage, ou choisir le type téléphone, tablette ou ordinateur, efface aussi la latence, le volume, les pannes et les retours déjà notés. Quand un autre appareil tombe en panne, Vigie ne note pas quels téléphones en dépendaient.
Pour le volume, la box donne à Vigie la liste de ses appareils, téléphones compris. Vigie s'en sert pour retrouver les objets et l'oublie aussitôt. Deux exceptions. Pour la vue « Box », Vigie garde le branchement de chaque appareil et le nom des invités connectés, le temps d'une lecture, sans historique : « Branchements » le coupe. Et si une règle de la box ouvre un téléphone à Internet, Vigie garde son adresse IP pour te le signaler, sans le nommer. Elle ne garde que l'adresse matérielle (MAC) des objets comptés, et ne demande jamais les chiffres d'un appareil personnel.
Le mot de passe de la box est gardé chiffré dans la base de Vigie, sur ton serveur, jusqu'à ce que tu la délies ou retires le lieu. Il n'est jamais réaffiché.
Limite : en regardant la carte au bon moment, on voit s'il est là. Préviens la famille.
Une seule exception : un contact avec le honeypot garde son heure, même pour un appareil personnel, car il peut signaler un piratage. Une alerte de fouille du réseau garde le jour, sans l'heure. Un appareil pas encore reconnu garde l'heure de son arrivée : range-le comme personnel, il ne reste que le jour. L'adresse MAC d'un appareil personnel n'est jamais gardée dans la base de Vigie.
Sur sa machine, l'agent écrit sa clé et ses messages. Ils vont dans le journal du système, avec l'adresse IP et MAC d'un appareil qui déclenche une alerte. Il voit les adresses de la maison, jamais les sites visités ni le contenu.

## Ce que Vigie envoie sur le réseau

Des pings et des connexions TCP ordinaires, seulement vers la plage privée du lieu, au plus une douzaine d’adresses à la fois, et cinq pings par minute vers la box pour mesurer la connexion. Vigie n'essaie jamais de deviner un mot de passe.
Une fois par jour, et à ta demande : un scan complet ouvre une connexion par port, 24 à la fois au plus, vers toutes les adresses de la maison. Il finit par une question UPnP à la box et une demande de description vidéo (RTSP) aux caméras, sans mot de passe. À ta demande : une analyse fait de même, une seule fois par port, sur l'appareil choisi. Un test de connexion envoie quelques pings à la box, puis relit au plus 20 Mo de sa page d'accueil, sans mot de passe et sans suivre aucun lien.
L'agent demande chaque minute « qui a cette adresse ? » (ARP) à la plage de la maison, et envoie des pings à la box et vers Internet pour repérer une coupure. Pour Internet, il ouvre une connexion vers `1.1.1.1` (Cloudflare) et `9.9.9.9` (Quad9). Un test de connexion télécharge au plus 25 Mo chez Cloudflare. Ces deux sociétés voient donc l'adresse IP publique de la maison, rien d'autre.
Si tu relies la box, Vigie s'y connecte une fois par heure, ou toutes les 10 minutes s'il y a un appareil qui ne répond pas à ses tests : elle ouvre une session, lit la liste des appareils, les relevés des objets, l'état du Wi-Fi invité, les téléphones fixes, l'USB, les ouvertures vers Internet, le pare-feu, le Wi-Fi, la version et la durée depuis son allumage, puis ferme la session. Rien n'est modifié sur la box. Le mot de passe ne part que vers l'adresse qu'avait la box au moment du réglage, et vers le même certificat.
Un relais VPN ne transmet pas les adresses MAC : un téléphone qui change d'adresse IP sans donner de nom à la box réapparaît comme « Nouveau ». « C'est le même que… » le réunit avec son ancienne fiche.
