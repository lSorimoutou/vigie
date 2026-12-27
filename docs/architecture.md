# Comment Vigie est faite

Une image, deux conteneurs, une base SQLite partagée. L'interface ne parle jamais à la maison, et le collecteur n'ouvre aucun port par défaut.

- `src/lib/regles.ts` : pannes, liens, filtres, plages. Aucune dépendance.
- `src/lib/base.ts` : la base et toutes les écritures, avec leurs vérifications.
- `src/lib/alertes.ts` : ce qu'une règle peut surveiller, les cinq niveaux et les règles de départ. `src/lib/moteur.ts` : il juge chaque événement au moment où il est noté. `src/lib/suivi.ts` : où en est chaque alerte, ce qu'on en a conclu, et la trace de chaque étape.
- `src/lib/courriel.ts` : les e-mails d'alerte (nodemailer, seule dépendance du collecteur). `src/lib/lettre.ts` : leur apparence, sans lien. Leurs dessins sont dans `public/courriel`, joints à chaque message.
- `src/lib/envois.ts` : les rapports par e-mail, chaque jour, chaque semestre ou à la demande.
- `src/lib/volume.ts` et `box.ts` : le réglage de la box, le volume par objet, ses protections et ses branchements. Aucun accès au réseau.
- `src/lib/boites.ts` : la liste des box. `src/collecteur/box.ts` : la lecture, commune à toutes. `src/collecteur/boites/` : un pilote par box.
- `src/lib/session.ts` : le mot de passe de Vigie et les sessions.
- `src/lib/coffre.ts` : les mots de passe chiffrés dans la base.
- `src/lib/trames.ts` : le journal du réseau, 30 jours, jamais pour un appareil personnel. `src/lib/protocoles.ts` : ses mots.
- `src/lib/` : aussi `taches.ts` (travaux demandés), `analyse.ts` (services connus), `scan.ts` (scan complet), `audit.ts` (constats et sources), `connexion.ts`, `rapport.ts`, `journal.ts` et `agents.ts`.
- `src/collecteur/` : `sonde.ts` (réseau), `box.ts` et `boites/` (box), `analyse.ts`, `scan.ts`, `audit.ts` et `debit.ts` (à la demande, le scan aussi une fois par jour), `etat.ts` (décisions), `reception.ts` (porte des agents), `index.ts` (boucle). Seul le collecteur parle à la maison.
- `agent/` : le programme installé dans une maison, en Go. Une seule dépendance, `golang.org/x/crypto`, pour le faux SSH. Sa version est dans `agent/version`.
- `agent/signer.mjs` : réservé au mainteneur, sous macOS, après chaque changement dans `agent/`. Il construit l'agent et signe avec la clé du Trousseau. Sans cette signature, l'image ne se construit pas.
- `src/components/` : l'interface. React Flow n'est importé que dans `carte.tsx`.
