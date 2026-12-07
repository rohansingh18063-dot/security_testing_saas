# Safe twin: pinned base image tag, non-root user.
# TODO(pin on first install/pull): add @sha256 digest to the base image.
FROM node:20.18.1-alpine3.20
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY --chown=node:node . .
USER node
EXPOSE 3000
CMD ["node", "app.js"]
