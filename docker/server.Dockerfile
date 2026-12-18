# Platform API. Build context: repository root. UNTESTED (no Docker on the dev machine).
FROM node:24-trixie-slim
# openssl: Prisma engine. postgresql-client: pg_dump for platform backups
# (its major version must be >= the postgres server's major version).
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates postgresql-client \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/server/package.json apps/server/
COPY apps/client/package.json apps/client/
COPY apps/mailcow-mock/package.json apps/mailcow-mock/
RUN npm ci
COPY apps/server apps/server
RUN npx prisma generate --schema apps/server/prisma/schema.prisma && npm run build -w @zunayra/server
ENV NODE_ENV=production
WORKDIR /app/apps/server
EXPOSE 4000
# Apply pending migrations, then start. Fails (container restarts) if the DB is unreachable.
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/server.js"]
