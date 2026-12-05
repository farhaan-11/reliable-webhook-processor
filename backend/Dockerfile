# Stage 1: builder — install all deps, compile TypeScript to dist/
FROM node:24-alpine AS builder
WORKDIR /app

# I copy only package files first so the npm install layer caches
# when only source code changes.
COPY package*.json ./
RUN npm ci

# I copy the rest of the source, then run the nest build.
COPY . .
RUN npm run build


# Stage 2: runtime — only prod deps and the compiled dist/
FROM node:24-alpine AS runtime
WORKDIR /app

# I install only prod deps to keep the final image lean.
COPY package*.json ./
RUN npm ci --omit=dev

# I pull in only the compiled output from the builder stage.
COPY --from=builder /app/dist ./dist

# Default command is the API; workers override this in docker-compose.yml.
CMD ["node", "dist/main.js"]
