# Stage 1: builder — install deps and run next build (produces standalone bundle)
FROM node:24-alpine AS builder
WORKDIR /app

# I copy only package files first so the npm install layer caches
# when only source code changes.
COPY package*.json ./
RUN npm ci

# I copy the rest of the source, then run next build.
COPY . .
RUN npm run build


# Stage 2: runtime — only the standalone bundle, no node_modules to install
FROM node:24-alpine AS runtime
WORKDIR /app

# Standalone bundle is self-contained with only the deps it actually needs.
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public

# Standalone's server.js reads HOSTNAME and PORT. Default HOSTNAME is
# localhost which only accepts loopback traffic — in Docker that means
# port mapping fails. I bind to 0.0.0.0 so the mapped host port works.
ENV HOSTNAME=0.0.0.0
ENV PORT=3000

CMD ["node", "server.js"]
