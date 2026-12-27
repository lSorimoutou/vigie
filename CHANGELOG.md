# Versions de Vigie

## 0.14.0

- **Comprendre les mots** : dans l'audit, les alertes, leurs règles et l'analyse d'un appareil, les termes techniques sont expliqués simplement, avec des liens vers des pages en français.
- **Les ports ouverts par la box** : Vigie montre le nom de la règle. Elle reconnaît les plus courants, comme le décodeur TV d'Orange, et rappelle que ce nom n'est pas une preuve.
- **L'UPnP** : l'audit ne conseille plus de le couper avec la TV d'Orange, car le décodeur s'en sert.

## 0.13.1

Première version sur GitHub.

- **La connexion** : un inconnu qui essaie des mots de passe sans arrêt ne bloque plus les appareils qui se sont déjà connectés.
- **Un agent sourd se voit** : s'il n'entend plus le réseau, Vigie prévient, et l'audit ne dit plus « bon ». Le honeypot dit quels ports il a vraiment ouverts. L'agent passe en 0.8.3.
- **La documentation** dit mieux ce que Vigie voit, ce qu'elle ne voit pas et qui elle contacte.

## 0.13.0

La base de la version publique.

- **La carte** : dépendances, familles d'objets, pièces et branchements de la box. Une panne montre sa cause et ce qu'elle entraîne.
- **Les alertes** : règles modifiables, cinq niveaux, e-mails, et rapports quotidiens ou semestriels.
- **Le suivi des alertes** : une page garde un an d'alertes, avec ce qu'il faut faire. Chacune se marque vue, en cours, vrai problème, normale ou faux positif, avec tes notes. Les critiques s'affichent en haut de la carte jusqu'à « C'est vu ».
- **L'audit** de la maison, l'analyse d'un appareil, le scan complet et le test de connexion.
- **La box** : une liste où choisir la sienne. Seule la Livebox d'Orange est lue pour l'instant : volume par objet, Wi-Fi, ouvertures vers Internet. Les mots de passe sont chiffrés dans la base.
- **L'agent** pour Linux (0.8.2) : scans et box usurpée repérés, journal du réseau, honeypot, mises à jour signées.
- **Le mot de passe** se choisit à la première ouverture, avec un code affiché par le serveur.
- **L'installation** avec Docker Compose, sur processeur Intel, AMD ou ARM 64 bits.

L'agent et l'installation sur un Raspberry Pi n'ont pas encore été éprouvés dans une vraie maison.
