# Static client served by nginx, which also proxies /api to the server. Build context: repository root. UNTESTED.
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/server/package.json apps/server/
COPY apps/client/package.json apps/client/
COPY apps/mailcow-mock/package.json apps/mailcow-mock/
RUN npm ci
COPY apps/client apps/client
RUN npm run build -w @zunayra/client

FROM nginx:1.27-alpine
COPY infrastructure/nginx/platform.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/client/dist /usr/share/nginx/html
EXPOSE 8443
