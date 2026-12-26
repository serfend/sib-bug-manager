ARG NODE_IMAGE=node:22-bookworm-slim
ARG NGINX_IMAGE=nginx:stable-alpine

FROM ${NODE_IMAGE} AS api
WORKDIR /srv/sibtrack
# Docker copies this node-owned subdirectory into a new named volume.
RUN install -d -o node -g node -m 0700 /var/lib/sibtrack/db
COPY --chown=node:node release/backend/server.cjs src/deploy/scripts/check.mjs src/deploy/scripts/database.mjs src/deploy/scripts/setup.mjs ./
USER node
STOPSIGNAL SIGTERM
CMD ["node", "--import", "./setup.mjs", "server.cjs"]

FROM ${NGINX_IMAGE} AS web
COPY --chown=nginx:nginx src/deploy/nginx/nginx.conf /etc/nginx/nginx.conf
COPY --chown=nginx:nginx dist/index.html dist/config.js dist/sib.svg /srv/web/
COPY --chown=nginx:nginx dist/assets/ /srv/web/assets/
USER nginx
RUN nginx -e stderr -t
STOPSIGNAL SIGQUIT
ENTRYPOINT ["nginx", "-e", "stderr", "-g", "daemon off;"]
