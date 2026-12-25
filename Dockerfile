# Supertext Translation for Webflow: the app (runs on Railway).
FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400

WORKDIR /app

COPY package.json package-lock.json ./
# The Supertext SDK and Supertext Plugin Health are file: dependencies (see docs/DEVELOPER.md → Supertext SDK).
COPY vendor ./vendor
RUN PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci && npm cache clean --force

COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
COPY public ./public
RUN npm run build && npm prune --omit=dev

ENV NODE_ENV=production
# Not as root: the app only reads its files and writes nothing to disk.
USER node
EXPOSE 8080
# Creates its database on the shared Postgres server if needed and serves the
# pages and the API for the translate page.
CMD ["node", "dist/server.js"]
