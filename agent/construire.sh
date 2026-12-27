#!/bin/sh
# Construit l'agent pour chaque machine, dans dist/. Même code et même version de Go : mêmes fichiers, à l'octet près.
# C'est ce qui permet de signer sur un ordinateur ce que le serveur reconstruira. Voir signer.mjs.
set -eu
cd "$(dirname "$0")"
version=$(cat version)

rm -rf dist
mkdir dist
export CGO_ENABLED=0 GOTOOLCHAIN=local GOOS=linux
for arch in amd64 arm64 arm; do
  # GOARM=6 : marche aussi sur les tout premiers Raspberry Pi.
  GOARCH=$arch GOARM=6 go build -mod=readonly -trimpath -buildvcs=false -ldflags "-s -w -buildid= -X main.version=$version" -o "dist/linux-$arch" .
done
cp agent.sh dist/
cd dist
{ echo "vigie-agent $version"; sha256sum agent.sh linux-*; } > MANIFESTE
cat MANIFESTE
[ "${1:-}" = "sans-signature" ] && exit 0
# La signature, faite ailleurs, doit couvrir exactement ce qui vient d'être construit.
cp ../MANIFESTE.sig .
cd ..
GOOS= go run -mod=readonly . verifier dist
