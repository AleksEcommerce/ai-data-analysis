# Production image for Google Cloud Run: builds the React client, then serves it with Express.
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json server.js bigquery-report.js report-cache.js ./
COPY config ./config
COPY metrics ./metrics
# Sign-in, roles and server-side boards (Firebase Auth + Firestore of the product project)
COPY accounts ./accounts
# The daily BigQuery cache (.cache/) is written at runtime; Cloud Run keeps it only while the instance lives.
RUN mkdir -p .cache && chown -R node:node /app
USER node
EXPOSE 8080
CMD ["node", "server.js", "--production"]
