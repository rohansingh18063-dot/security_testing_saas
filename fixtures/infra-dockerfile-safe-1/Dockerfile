FROM node:20.18.1-alpine3.20
WORKDIR /app
ENV NODE_ENV=production
COPY --chown=node:node package.json ./
RUN npm install --omit=dev
COPY --chown=node:node . .
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:3000/health || exit 1
CMD ["node", "app.js"]
