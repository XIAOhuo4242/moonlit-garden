# 月夜花园：星火对决 — 单进程部署镜像
FROM node:20-alpine

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY server.js ./
COPY shared ./shared
COPY public ./public

ENV PORT=3320
EXPOSE 3320
CMD ["node", "server.js"]
