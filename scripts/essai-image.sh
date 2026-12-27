#!/bin/sh
# Essaie une image comme compose.yml la lance : sans droits, disque en lecture seule. Usage : sh scripts/essai-image.sh vigie:essai
set -eu
image=$1 suffixe=$$
web=vigie-essai-web-$suffixe col=vigie-essai-col-$suffixe volume=vigie-essai-$suffixe
nettoyer() { docker rm -f "$web" "$col" >/dev/null 2>&1 || true; docker volume rm "$volume" >/dev/null 2>&1 || true; }
trap nettoyer EXIT
durci="--network none --read-only --cap-drop ALL --security-opt no-new-privileges:true --tmpfs /tmp -v $volume:/data -e VIGIE_CLE=essai-essai-essai-essai-essai-essai"

# shellcheck disable=SC2086
docker run -d --name "$web" $durci --tmpfs /app/.next/cache:uid=1000,gid=1000 "$image" >/dev/null
# shellcheck disable=SC2086
docker run -d --name "$col" $durci "$image" node src/collecteur/index.ts >/dev/null

# Première ouverture : la page demande un code, que seul le serveur affiche.
docker exec "$web" node -e 'for (let i = 0; i < 40 && !(await fetch("http://127.0.0.1:48240/connexion").catch(() => null)); i++) await new Promise((r) => setTimeout(r, 500));'
code=$(docker logs "$web" 2>&1 | sed -n "s/.*Code d'installation : //p" | tail -1)
test -n "$code" || { docker logs "$web"; exit 1; }

docker exec -e CODE="$code" "$web" node -e '
const u = "http://127.0.0.1:48240", dit = (ok, quoi) => { console.log(ok ? "ok   " : "RATÉ ", quoi); if (!ok) process.exitCode = 1; };
const json = (chemin, corps, cookie = "") => fetch(u + chemin, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(corps) });
dit((await fetch(u + "/api/etat")).status === 401, "sans mot de passe : refusé");
dit((await json("/api/action", { action: "creerLieu" })).status === 401, "une action sans mot de passe : refusée");
const mdp = "essai-jetable-pour-la-ci", poste = (d) => json("/api/connexion", d);
dit(!(await poste({ motDePasse: mdp, code: "00000000" })).ok, "choisir un mot de passe sans le bon code : refusé");
dit((await poste({ motDePasse: mdp, code: process.env.CODE })).ok, "avec le code : accepté");
dit(!(await poste({ motDePasse: "un autre mot de passe", code: process.env.CODE })).ok, "le code ne sert qu une fois");
dit(!(await poste({ motDePasse: "x".repeat(5e7) }).catch(() => ({}))).ok, "un envoi énorme : refusé");
const c = await poste({ motDePasse: mdp }), cookie = (c.headers.get("set-cookie") ?? "").split(";")[0];
dit(c.status === 200, "bon mot de passe : accepté");
dit((await json("/api/action", { action: "creerLieu", nom: "Essai", plage: "10.99.0.0/24", acces: "agent", prevenue: true }, cookie)).status === 200, "ajouter un lieu");
const e = await (await fetch(u + "/api/etat", { headers: { cookie } })).json();
dit(e.lieux?.[0]?.nom === "Essai", "le lieu est dans la base");
dit(/frame-ancestors/.test((await fetch(u)).headers.get("content-security-policy") ?? ""), "en-têtes de sécurité");
'
sleep 3
test "$(docker inspect -f '{{.State.Running}}' "$col")" = true || { docker logs "$col"; exit 1; }
echo "ok    le collecteur tourne"
