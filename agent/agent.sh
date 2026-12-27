#!/bin/sh
# Installe l'agent de Vigie sur une machine Linux de la maison.
#
#   sh agent.sh <adresse de Vigie> <code>     installe et relie cette machine
#   sh agent.sh <adresse de Vigie>            répare ou met à jour une machine déjà reliée
#
# Ce que ce script pose, et rien d'autre :
#   /usr/local/bin/vigie-agent                    le programme
#   /etc/vigie-agent/agent.json                   la clé, lisible par root seul (systemd la prête à l'agent)
#   /etc/systemd/system/vigie-agent.service       l'agent : observe et envoie
#   /etc/systemd/system/vigie-honeypot.service    les faux services, fermés tant que Vigie ne les demande pas
#   /etc/systemd/system/vigie-maj.*               la mise à jour de l'agent : signée, et seulement après ton accord
#   /etc/systemd/system/vigie-systeme.*           regarde si ce Linux est à jour, n'installe rien
# À la fin, il propose d'activer les mises à jour de sécurité de Debian ou Ubuntu. Rien ne se fait sans un « o ».
# Pour tout effacer : sudo vigie-agent retirer

set -eu
umask 022

programme=/usr/local/bin/vigie-agent
cle=/etc/vigie-agent/agent.json
travail=
deja=non      # une installation précédente existe
pose=non      # ce script a commencé à écrire
fini=non

dire() { printf '%s\n' "$*"; }
arreter() { printf '\nInstallation arrêtée : %s\n' "$*" >&2; exit 1; }

# Appelée à la sortie, quoi qu'il arrive.
nettoyer() {
  if [ -n "$travail" ]; then rm -rf "$travail"; fi
  if [ "$fini" = oui ] || [ "$pose" = non ]; then return 0; fi
  if [ "$deja" = oui ]; then
    dire "L'agent déjà installé est toujours là. Corrige le problème, puis relance l'installation." >&2
    return 0
  fi
  # Le programme sait tout effacer. S'il n'est pas encore en place, seule la clé a pu être écrite.
  if [ -x "$programme" ]; then "$programme" retirer >/dev/null 2>&1 || true; fi
  rm -rf /etc/vigie-agent
  dire "Tout a été remis comme avant. Le code a peut-être servi : demandes-en un nouveau dans Vigie." >&2
}

# http:// n'est permis que par Tailscale, qui chiffre déjà, ou vers cette machine. Le programme refait ce contrôle à chaque connexion.
verifier_adresse() {
  case $1 in
    https://?*) return 0 ;;
    http://?*) ;;
    *) arreter "l'adresse de Vigie doit commencer par https://" ;;
  esac
  hote=${1#http://}
  hote=${hote%%/*}
  case $hote in
    *@*) arreter "cette adresse n'est pas valable." ;;
    \[*) hote=${hote#\[}; hote=${hote%%\]*} ;;
    *) hote=${hote%%:*} ;;
  esac
  ips=$(getent ahosts "$hote" | cut -d ' ' -f 1 | sort -u) || true
  [ -n "$ips" ] || arreter "le nom « $hote » est introuvable depuis cette machine. Si tu passes par un VPN, vérifie qu'il est allumé."
  for ip in $ips; do
    case $ip in
      127.* | ::1 | fd7a:115c:a1e0:*) ;;
      100.6[4-9].* | 100.[7-9][0-9].* | 100.1[01][0-9].* | 100.12[0-7].*) ;;
      *) arreter "rien ne chiffre cette adresse en http://. Utilise l'adresse en https://, ou passe par Tailscale." ;;
    esac
  done
}

telecharger() {
  # Sans -L : une redirection n'est jamais suivie.
  curl -fsS --proto '=http,https' --max-time 300 --max-filesize 50000000 -o "$travail/$1" "$adresse/agent/$1" \
    || arreter "« $1 » n'a pas pu être téléchargé depuis $adresse."
}

installer() {
  adresse=${1:-}
  code=${2:-}
  adresse=${adresse%/}

  # 1. Vérifier la machine, sans rien toucher.
  if [ -z "$adresse" ] || [ $# -gt 2 ]; then arreter "il manque l'adresse de Vigie ou le code. Recopie la commande entière depuis Vigie."; fi
  [ "$(uname -s)" = Linux ] || arreter "l'agent ne marche que sous Linux pour le moment."
  [ "$(id -u)" = 0 ] || arreter "il faut les droits d'administrateur. Recopie la commande entière, avec « sudo »."
  case $(uname -m) in
    x86_64 | amd64) fichier=linux-amd64 ;;
    aarch64 | arm64) fichier=linux-arm64 ;;
    armv6l | armv7l | armv8l) fichier=linux-arm ;;
    *) arreter "ce type de processeur ($(uname -m)) n'est pas prévu." ;;
  esac
  [ -d /run/systemd/system ] || arreter "cette machine n'utilise pas systemd, dont l'agent a besoin pour démarrer seul."
  v=$(systemctl --version | sed -n '1s/^systemd \([0-9]*\).*/\1/p')
  [ "${v:-0}" -ge 247 ] || arreter "ce Linux est trop ancien (systemd ${v:-inconnu}, il faut 247 ou plus, comme Debian 11 ou Ubuntu 22.04)."
  for outil in curl sha256sum getent mktemp; do
    command -v "$outil" >/dev/null 2>&1 || arreter "il manque « $outil » sur cette machine."
  done
  verifier_adresse "$adresse"
  if [ -f "$cle" ] && [ -x "$programme" ]; then deja=oui; fi
  if [ -z "$code" ] && [ "$deja" = non ]; then arreter "il manque le code. Recopie la commande entière depuis Vigie."; fi

  # 2. Télécharger, et comparer l'empreinte. Ensuite, chaque mise à jour devra porter la signature que connaît ce programme.
  mkdir -p /usr/local/bin
  travail=$(mktemp -d /usr/local/bin/.vigie-agent.XXXXXX) || arreter "/usr/local/bin n'accepte pas de fichier."
  dire "Téléchargement de l'agent…"
  telecharger MANIFESTE
  telecharger "$fichier"
  (cd "$travail" && grep "^[0-9a-f]\{64\}  $fichier\$" MANIFESTE | sha256sum -c - >/dev/null 2>&1) \
    || arreter "le fichier reçu est abîmé : son empreinte n'est pas la bonne. Réessaie."
  chmod 755 "$travail/$fichier"
  nouvelle=$("$travail/$fichier" version) || arreter "le programme ne démarre pas sur cette machine."

  # 3. Relier. Jusqu'ici, rien n'est installé. Si le code est refusé, rien ne le sera.
  pose=oui
  if [ -n "$code" ]; then
    "$travail/$fichier" lier "$adresse" "$code" || arreter "cette machine n'a pas pu être reliée à Vigie."
  fi

  # 4. Installer.
  rm -f /usr/local/bin/.vigie-agent.avant   # une mise à jour coupée en route n'a plus à être annulée
  mv -f "$travail/$fichier" "$programme"
  "$programme" poser || arreter "les services n'ont pas pu être posés."
  systemctl restart vigie-agent.service vigie-honeypot.service
  sleep 3
  for s in vigie-agent vigie-honeypot; do
    systemctl is-active --quiet "$s.service" || { systemctl status --no-pager --lines 5 "$s.service" >&2 || true; arreter "le service $s ne démarre pas."; }
  done
  fini=oui

  dire
  dire "C'est fini. L'agent $nouvelle est installé et démarre avec la machine."
  dire "Regarde dans Vigie : il s'affiche dans quelques secondes."
  dire "Pour voir ce qu'il fait : journalctl -u vigie-agent"
  dire "Pour l'effacer : sudo vigie-agent retirer"
  proposer_securite
}

# Un Linux qui se met à jour seul est la meilleure protection de la maison. On demande, on n'impose pas.
proposer_securite() {
  systemctl start vigie-systeme.service 2>/dev/null || return 0
  grep -q '"auto":false' /run/vigie-systeme/etat.json 2>/dev/null || return 0
  dire
  dire "Les mises à jour de sécurité automatiques de ce Linux ne sont pas actives."
  if ! (: </dev/tty) 2>/dev/null; then dire "Pour les activer : sudo apt install unattended-upgrades"; return 0; fi
  printf 'Les activer maintenant ? La machine ne redémarrera jamais toute seule. [o/N] '
  read -r reponse </dev/tty || reponse=
  case $reponse in [oOyY]*) ;; *) dire "D'accord, rien n'est changé."; return 0 ;; esac
  if apt-get update -q && DEBIAN_FRONTEND=noninteractive apt-get install -y -q unattended-upgrades \
    && printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' > /etc/apt/apt.conf.d/20auto-upgrades; then
    systemctl start vigie-systeme.service || true
    dire "C'est activé."
  else
    dire "Ça n'a pas marché. L'agent, lui, est bien installé." >&2
  fi
}

# Tout est dans des fonctions : un téléchargement coupé en route n'exécute rien.
trap nettoyer EXIT
trap 'exit 1' HUP INT TERM
installer "$@"
