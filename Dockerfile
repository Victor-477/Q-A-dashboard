# Q&A Dashboard — cloud image.
#
# Two stages so the runtime image carries no build tooling: the first installs
# every dependency and produces dist/, the second keeps only production
# dependencies and the build output.
#
# Node 24 is required, not merely preferred: the server stores questions through
# node:sqlite, which is only available from Node 22.5 and is stable enough to
# rely on in 24. The Electron panel is not part of this image — in the cloud the
# server runs on its own.

# ---------------------------------------------------------------- build stage
FROM node:24-alpine AS build

WORKDIR /app

# Copy manifests first so the dependency layer is cached across source edits.
COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json vite.config.ts index.html ./
COPY src ./src
COPY public ./public
COPY server.ts db.ts tls.ts translate.ts access.ts cloud.ts ./

# build:docker, not build: the Windows script invokes esbuild as
# `node node_modules/esbuild/bin/esbuild`, which is a JS shim on Windows but the
# native ELF binary on Linux — Node would try to parse it as JavaScript.
RUN npm run build:docker

# -------------------------------------------------------------- runtime stage
FROM node:24-alpine AS runtime

WORKDIR /app

# QA_CLOUD is deliberately NOT set here. It turns on `trust proxy`, which is
# right behind a platform load balancer and wrong for a container published
# straight onto a network: express would then believe whatever X-Forwarded-For
# a client sent, giving every request its own rate-limit bucket. Fly, Render,
# Railway and Kubernetes are detected from their own environment markers, so
# those deployments still get cloud mode without setting anything. On a platform
# that sets no marker (Azure App Service), set QA_CLOUD=true yourself.
#
# TLS is off because a container serves plain HTTP and something in front of it
# terminates HTTPS. Published directly on a LAN, the teacher password crosses
# the network in cleartext — put a reverse proxy in front, or use the desktop
# build, which serves HTTPS with its own certificate.
ENV NODE_ENV=production \
    QA_TLS=off \
    QA_DATA_DIR=/data \
    HOST=0.0.0.0 \
    PORT=8080

# The server is bundled into a single file, and pdfkit's font metrics travel
# with it in dist/data, so the runtime image needs no node_modules at all — not
# even the ones in "dependencies", which are build tools (vite, react) that the
# bundle has already consumed. This is what keeps the image small.
COPY --from=build /app/dist ./dist

# The volume is mounted here. Creating it first means the server starts cleanly
# even on a platform that mounts the volume after the container is created.
RUN mkdir -p /data && chown -R node:node /data /app

USER node

EXPOSE 8080

# Checked by the platform; cheap and does not touch the database.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/server.cjs"]
