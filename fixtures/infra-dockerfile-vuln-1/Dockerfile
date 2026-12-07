FROM node:latest
WORKDIR /app
ADD https://example.invalid/tool.tar.gz /opt/tool.tar.gz
COPY package.json ./
RUN npm install --omit=dev
COPY . .
EXPOSE 3000
CMD ["node", "app.js"]
