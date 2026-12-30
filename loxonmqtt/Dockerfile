FROM node:24-alpine AS build
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:24-alpine
LABEL org.opencontainers.image.source="https://github.com/SkaFUU/loxonmqtt" \
      org.opencontainers.image.description="Connects a Loxone Miniserver and Home Assistant in both directions" \
      org.opencontainers.image.licenses="MIT"
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data
COPY --from=build /build/dist ./
# 8099: user interface, 8098: commands from the Miniserver
EXPOSE 8099 8098
VOLUME /data
HEALTHCHECK --interval=60s --timeout=5s --start-period=20s \
  CMD wget -q -O /dev/null "http://127.0.0.1:${UI_PORT:-8099}/healthz" || exit 1
CMD ["node", "server.js"]