# INTENTIONALLY INSECURE fixture: unpinned base image, runs as root.
FROM node:latest
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY . .
EXPOSE 3000
CMD ["node", "app.js"]
