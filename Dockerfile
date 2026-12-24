FROM node:22-slim

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY scripts/start-server.js ./scripts/start-server.js

ENV PORT=8787
ENV DATA_FILE=/data/settings.json
VOLUME ["/data"]
EXPOSE 8787

CMD ["node", "scripts/start-server.js"]
