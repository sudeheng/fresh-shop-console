# 线下商户运营管理工作台 —— 单进程镜像（后端 + 前端静态托管）
# 构建：docker build -t fruit-shop-console .
# 运行：docker run -p 8787:8787 -v $(pwd)/data:/app/data --env-file .env fruit-shop-console

# ---------- 构建阶段 ----------
FROM node:22-bookworm-slim AS build
WORKDIR /app

# better-sqlite3 等原生模块编译所需工具（多数平台有预编译包，这里保留以防现场编译）
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

# 先装依赖，利用层缓存
COPY package.json package-lock.json ./
COPY server/package.json ./server/
COPY web/package.json ./web/
RUN npm install --no-audit --no-fund

# 再拷贝源码并构建
COPY . .
RUN npm run build -w server && npm run build -w web

# ---------- 运行阶段 ----------
FROM node:22-bookworm-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    PORT=8787 \
    DB_PATH=/app/data/app.db \
    BACKUP_DIR=/app/data/backups \
    AUTO_MIGRATE=true

# 原生模块兜底编译工具（与构建阶段一致）
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

# 仅安装生产依赖（含 better-sqlite3）
COPY package.json package-lock.json ./
COPY server/package.json ./server/
COPY web/package.json ./web/
RUN npm install --omit=dev --no-audit --no-fund

# 运行所需资源：构建产物 + 迁移 SQL（迁移目录在 dist 之外，必须单独复制）
COPY server/migrations ./server/migrations
COPY --from=build /app/server/dist ./server/dist
COPY --from=build /app/web/dist ./web/dist

EXPOSE 8787
CMD ["node", "server/dist/index.js"]
