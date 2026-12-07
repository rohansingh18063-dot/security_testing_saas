# TODO(pin on first pull): add @sha256 digest to the base image.
FROM node:20.11.1-alpine3.19
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY . .
RUN npm run build
USER node
EXPOSE 3000
CMD ["npm", "start"]
