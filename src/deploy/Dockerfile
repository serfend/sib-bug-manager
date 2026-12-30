ARG NODE_IMAGE=node:22-bookworm-slim
ARG NGINX_IMAGE=nginx:stable-alpine

FROM ${NODE_IMAGE} AS server-base
WORKDIR /srv/sibtrack
# Docker copies this node-owned subdirectory into a new named volume.
RUN install -d -o node -g node -m 0700 /var/lib/sibtrack/db
COPY --chown=node:node src/deploy/scripts/check.mjs src/deploy/scripts/database.mjs src/deploy/scripts/setup.mjs ./
STOPSIGNAL SIGTERM
CMD ["node", "--import", "./setup.mjs", "server.cjs"]

FROM server-base AS api
COPY --chown=node:node release/backend/server.cjs ./
USER node

FROM server-base AS signed
ARG SIB_SERVER_VERSION
COPY --chown=node:node release/SibTrack-Server-${SIB_SERVER_VERSION}/server.cjs ./
COPY --chown=node:node release/SibTrack-Server-${SIB_SERVER_VERSION}/dist/ ./dist/
# Managed releases, hot updates and backups live on the volume, not in the image.
RUN ln -s /var/lib/sibtrack/db .data
USER node
CMD ["node", "--import", "./setup.mjs", "server.cjs", "--start"]

FROM ${NGINX_IMAGE} AS web
COPY --chown=nginx:nginx src/deploy/nginx/nginx.conf /etc/nginx/nginx.conf
COPY --chown=nginx:nginx dist/index.html dist/config.js dist/sib.svg /srv/web/
COPY --chown=nginx:nginx dist/assets/ /srv/web/assets/
USER nginx
RUN nginx -e stderr -t
STOPSIGNAL SIGQUIT
ENTRYPOINT ["nginx", "-e", "stderr", "-g", "daemon off;"]
