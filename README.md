<p align="center">
  <img src="docs/captures/banniere.svg" alt="Vigie" width="100%">
</p>

<h3 align="center">Le réseau de la maison, expliqué simplement.</h3>

<p align="center">
  Qui est connecté, ce qui vient de tomber, ce qui est fragile, et le geste pour le corriger.
</p>

<p align="center">
  <a href="https://github.com/lSorimoutou/vigie/stargazers"><img src="https://img.shields.io/github/stars/lSorimoutou/vigie?style=flat-square&label=%C3%A9toiles&color=f2935f&labelColor=1b1b1a" alt="étoiles"></a>
  <a href="https://github.com/lSorimoutou/vigie/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/lSorimoutou/vigie/ci.yml?branch=main&style=flat-square&label=tests&labelColor=1b1b1a" alt="tests"></a>
  <a href="https://github.com/lSorimoutou/vigie/actions/workflows/codeql.yml"><img src="https://img.shields.io/github/actions/workflow/status/lSorimoutou/vigie/codeql.yml?branch=main&style=flat-square&label=CodeQL&labelColor=1b1b1a" alt="CodeQL"></a>
  <a href="https://github.com/lSorimoutou/vigie/releases"><img src="https://img.shields.io/github/v/release/lSorimoutou/vigie?style=flat-square&label=version&color=5b5b57&labelColor=1b1b1a" alt="version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-AGPL--3.0-5b5b57?style=flat-square&labelColor=1b1b1a" alt="licence AGPL-3.0"></a>
</p>

<p align="center">
  <a href="#installer"><b>Installer</b></a> ·
  <a href="#essayer-sans-maison">Essayer sans maison</a> ·
  <a href="docs/guide.md">Guide</a> ·
  <a href="docs/securite.md">Sécurité</a> ·
  <a href="CHANGELOG.md">Versions</a> ·
  <a href="README.en.md">English</a>
</p>

![La carte d'une maison inventée](docs/captures/carte.jpg)

> [!NOTE]
> **Bêta.** Vigie tourne tous les jours sur un serveur, à travers un VPN. L'agent à installer dans la maison, le honeypot et l'installation sur un Raspberry Pi sont testés, mais pas encore éprouvés dans une vraie maison. L'interface est en français.

## Ce qu'elle fait

- **La carte** montre qui dépend de quoi. Une panne se lit de gauche à droite, avec sa cause.
- **Les alertes** se suivent comme dans un centre de sécurité : à traiter, en cours, vrai problème ou faux positif. Vingt règles modifiables, cinq niveaux, par e-mail.
- **L'audit** liste ce qui est fragile dans la maison, avec le geste pour le corriger et sa source (ANSSI, CIS, ETSI).
- **Les journaux** gardent un an d'événements, avec recherche et export.
- **Ta box**, si Vigie sait la lire : volume par objet, Wi-Fi, ports ouverts vers Internet. Pour l'instant, la Livebox d'Orange. [Demande la tienne](https://github.com/lSorimoutou/vigie/issues/new?template=box.yml) : la carte, les pannes et le scan marchent avec toutes les box.

| Les alertes                                                                     | L'audit                                           |
| ------------------------------------------------------------------------------- | ------------------------------------------------- |
| ![Les alertes à traiter, les plus graves en premier](docs/captures/alertes.jpg) | ![Les points à corriger](docs/captures/audit.jpg) |

## Ce qu'elle voit, et ce qu'elle ne voit pas

|                                             | Sans agent | Avec un agent Linux |
| ------------------------------------------- | :--------: | :-----------------: |
| Appareils, nouveaux venus, pannes           |    Oui     |         Oui         |
| Ports ouverts, services fragiles, audit     |    Oui     |         Oui         |
| Fouille rapide du réseau, scan de l'agent   |    Non     |         Oui         |
| Fausse box, faux serveur DHCP               |    Non     |       Souvent       |
| Contact avec le honeypot                    |    Non     |         Oui         |
| Sites visités, contenu, virus sur un PC     |    Non     |         Non         |
| Attaque directe d'un appareil vers un autre |    Non     |      Rarement       |

**Vigie observe et explique, elle ne bloque rien.** Elle complète les mises à jour, un bon mot de passe Wi-Fi et un filtre DNS comme Pi-hole ou AdGuard Home. Elle ne les remplace pas. Une page sans alerte ne prouve pas qu'il n'y a pas d'intrus.

**Elle est faite pour toi** si tu sais lancer Docker et que tu t'occupes du réseau de ta maison ou de celui de tes proches. Pour une entreprise, regarde plutôt Wazuh, Zeek ou Suricata.

## Vie privée

- Pas de mesure d'audience, pas d'IA, pas de compte chez nous.
- Aucun historique de présence pour un téléphone, une tablette ou un ordinateur, une fois reconnu.
- Les mots de passe de la box et des e-mails sont chiffrés dans la base.
- L'agent, si tu l'installes, contacte `1.1.1.1` (Cloudflare) et `9.9.9.9` (Quad9) pour repérer une coupure. Son test de débit télécharge un fichier chez Cloudflare. Ils voient l'adresse IP publique de la maison, rien d'autre.

> [!IMPORTANT]
> Ne surveille que des réseaux qui sont à toi, ou dont les habitants sont d'accord.

## Installer

Il faut Docker avec Compose, sur une machine 64 bits toujours allumée : un petit serveur, un Raspberry Pi, ou un serveur loué relié à la maison par un VPN.

1. Récupère le projet : `git clone https://github.com/lSorimoutou/vigie.git && cd vigie`
2. Crée la clé qui chiffre les mots de passe : `echo "VIGIE_CLE=$(openssl rand -hex 32)" > .env`
3. Démarre : `docker compose up -d`
4. Ouvre `http://localhost:48240` et choisis ton mot de passe. Vigie demande un code, que donne `docker compose logs web`.
5. Ajoute ta maison.

Pour l'ouvrir depuis un autre appareil, ajoute `VIGIE_ECOUTE=<adresse de la machine>` dans `.env`, puis relance `docker compose up -d`. Les autres réglages sont dans `.env.example`. En `http://`, le mot de passe circule en clair dans la maison : un VPN ou un proxy en `https://` est préférable. **N'expose jamais Vigie à Internet.**

**Mettre à jour** : `git pull && docker compose pull && docker compose up -d`. La base se met à niveau toute seule. Garde une copie de `.env` : sans sa clé, il faut redonner les mots de passe.

## Essayer sans maison

Node 26 ou plus récent. La maison est inventée, et l'app n'envoie rien ailleurs.

```bash
npm ci
DATA_DIR=./data/demo node scripts/demo.ts
DATA_DIR=./data/demo VIGIE_PASSWORD=essai npm run dev
```

Puis ouvre `http://localhost:48240`, mot de passe `essai`.

## Comment c'est fait

```
interface (Next.js) ──┐
                      ├── SQLite (/data/vigie.db)
collecteur (Node) ────┘──► la maison, sur place ou par un VPN
     ▲
     └── porte des agents (facultative) ◄── agent (Go) dans la maison
```

Une image, deux conteneurs sans droits. Seul le collecteur parle à la maison. Le détail est dans [docs/architecture.md](docs/architecture.md).

## Participer

Les idées et les corrections sont bienvenues : [CONTRIBUTING.md](CONTRIBUTING.md). Une faille ? Pas de message public : [SECURITY.md](SECURITY.md).

## Licence

[AGPL-3.0](LICENSE). Tu peux utiliser, modifier et partager Vigie. Si tu proposes une version modifiée à d'autres, même en ligne, donne-leur aussi son code.

## Étoiles

Vigie te sert ? Une étoile aide d'autres personnes à la trouver.

<a href="https://www.star-history.com/#lSorimoutou/vigie&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=lSorimoutou/vigie&type=Date&theme=dark">
    <img src="https://api.star-history.com/svg?repos=lSorimoutou/vigie&type=Date" alt="Le nombre d'étoiles au fil du temps" width="640">
  </picture>
</a>
