# Production image. Runs TS directly via tsx (no build step); memory DB lives in /app/data.
FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm install --no-save tsx@^4.20.0
COPY tsconfig.json ./
COPY src ./src
COPY assets ./assets
ENV AUTH_DIR=/app/data/auth MEMORY_DB_PATH=/app/data/memory.sqlite NODE_ENV=production
RUN mkdir -p /app/data && chmod 700 /app/data
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+(process.env.HEALTH_PORT||8080)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--import", "tsx", "src/index.ts"]
