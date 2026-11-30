# Runs the bot in a container. Works on Docker-based hosts such as Railway, Fly.io and Render.
# Set DISCORD_TOKEN (and optionally the other variables from .env.example) as environment
# variables on the host, and mount a persistent volume at /data so /alerts rules survive redeploys.
FROM node:22-slim

WORKDIR /app

# Install production dependencies first so this layer is cached between code changes.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src
COPY config.example.json ./

# Where /alerts saves rules. Point your host's persistent volume at /data.
ENV RULES_PATH=/data/rules.json
ENV NODE_ENV=production

CMD ["node", "src/app.js"]
