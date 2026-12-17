FROM node:20-alpine AS client-builder

WORKDIR /app

COPY package.json package-lock.json ./
COPY server/package.json ./server/
COPY client/package.json ./client/

RUN npm ci --workspace=client --ignore-scripts

COPY client ./client

RUN npm run build -w client

FROM nginx:1.27-alpine

COPY --from=client-builder /app/client/dist /usr/share/nginx/html
COPY nginx/nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80
