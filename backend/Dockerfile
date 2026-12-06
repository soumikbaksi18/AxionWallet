# Build from the repository root, not from backend/: the backend links ../shared and reads
# ../contracts/deployments.
#   docker build -f backend/Dockerfile -t axion-backend .
#   docker run -p 4000:4000 -v axion-data:/data --env-file backend/.env axion-backend

FROM node:24-slim AS build
WORKDIR /app

COPY shared/package.json shared/package-lock.json shared/
RUN cd shared && npm ci --include=dev
COPY backend/package.json backend/package-lock.json backend/
RUN cd backend && npm ci --include=dev

COPY shared shared
RUN cd shared && npm run build && npm prune --omit=dev
COPY backend backend
RUN cd backend && npm run build && npm prune --omit=dev

FROM node:24-slim
ENV NODE_ENV=production \
    PORT=4000 \
    DATABASE_FILE=/data/axion.db
WORKDIR /app

COPY --from=build /app/shared/package.json shared/
COPY --from=build /app/shared/dist shared/dist
COPY --from=build /app/shared/node_modules shared/node_modules
COPY --from=build /app/backend/package.json backend/
COPY --from=build /app/backend/node_modules backend/node_modules
COPY --from=build /app/backend/dist backend/dist
COPY --from=build /app/backend/drizzle backend/drizzle
COPY contracts/deployments contracts/deployments

WORKDIR /app/backend
EXPOSE 4000
CMD ["node", "dist/main"]
