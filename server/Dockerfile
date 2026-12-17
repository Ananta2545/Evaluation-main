FROM node:20-alpine

WORKDIR /app

COPY package.json package-lock.json ./
COPY server/package.json ./server/
COPY client/package.json ./client/

RUN npm ci --workspace=server --omit=dev --ignore-scripts

COPY server ./server

RUN mkdir -p /app/server/uploads && chown -R node:node /app/server/uploads

USER node
WORKDIR /app/server

CMD ["node", "src/index.js"]
