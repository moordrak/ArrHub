FROM node:22-alpine

ARG VERSION=dev
LABEL org.opencontainers.image.title="ArrHub" \
      org.opencontainers.image.description="One dashboard for Radarr, Sonarr, Prowlarr, Bazarr, NZBGet, qBittorrent, Seerr and Docker" \
      org.opencontainers.image.source="https://github.com/moordrak/arrhub" \
      org.opencontainers.image.version="${VERSION}"

WORKDIR /app
COPY package.json server.js compose.js agent.js healthcheck.js ./
COPY lib ./lib
COPY public ./public
COPY proxmox/arr-stack-lxc.sh ./proxmox/
# ssh client for Docker control over ssh:// (Settings → Docker)
RUN apk add --no-cache openssh-client && mkdir -p /app/data && chown node:node /app/data

ENV NODE_ENV=production \
    PORT=8686 \
    ARRHUB_CONFIG=/app/data/config.json
EXPOSE 8686 8687
VOLUME /app/data
USER node

# `node agent.js` runs the ArrHub agent instead (Docker → Add server)
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD ["node", "healthcheck.js"]

CMD ["node", "server.js"]
