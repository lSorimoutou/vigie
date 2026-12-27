# Une image, deux conteneurs : l'interface (server.js) et le collecteur (src/collecteur). Non root, données dans /data.
# L'agent des maisons, pour chaque type de machine. Il est servi par le collecteur, jamais lancé ici.
# Les deux étapes de construction tournent sur la machine qui construit : leurs fichiers servent à toutes les architectures.
FROM --platform=$BUILDPLATFORM golang:1.26.12-alpine3.25@sha256:4d2cf55d41880773be5cf6ad35fbdd53d3555d44e476a7892594482eac973bbe AS agent
WORKDIR /src/agent
COPY agent/go.mod agent/go.sum ./
RUN go mod download && go mod verify
COPY agent/ ./
# La construction s'arrête si la signature ne couvre pas exactement ces fichiers. Pour signer : voir CONTRIBUTING.md.
# Pour essayer un agent modifié sans le signer : --build-arg SIGNATURE=sans-signature. Il s'installe, mais ne se met pas à jour seul.
ARG SIGNATURE=
RUN go vet ./... && go test ./... && sh construire.sh $SIGNATURE

FROM --platform=$BUILDPLATFORM node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS build
WORKDIR /app
# Un test fabrique un faux certificat. Rien de cette étape n'arrive dans l'image finale, sauf ce qui est copié plus bas.
RUN apt-get update && apt-get install -y --no-install-recommends openssl
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build && npm run typecheck && npm test

FROM node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e
WORKDIR /app
# ping sans privilège : le noyau l’autorise aux utilisateurs ordinaires (net.ipv4.ping_group_range).
RUN apt-get update && apt-get install -y --no-install-recommends iputils-ping && chmod u-s "$(command -v ping)" && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=48240 DATA_DIR=/data
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/src/lib ./src/lib
COPY --from=build /app/public ./public
# Le collecteur envoie les e-mails lui-même. nodemailer n'a aucune dépendance.
COPY --from=build /app/node_modules/nodemailer ./node_modules/nodemailer
COPY --from=build /app/src/collecteur ./src/collecteur
COPY --from=agent /src/agent/dist ./agent/dist
RUN mkdir -p /data && chown node:node /data
USER node
# 48241 : la porte des agents, ouverte par le collecteur seulement si PORTE=48241. À publier dans la maison ou par un VPN, jamais sur une adresse publique.
EXPOSE 48240 48241
VOLUME ["/data"]
CMD ["node", "server.js"]
