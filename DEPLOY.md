# 公网部署指南（路线 A：容器平台 · 公开只读演示）

本项目是「后端 Express + 前端静态托管」的单体容器，已内置 **公开只读演示模式**
（`PUBLIC_DEMO=true`：免登录浏览演示商户 DEMO01、所有写入返回 403、启动自动生成演示数据）。
最省事的部署方式是直接用现有的 `Dockerfile` 跑在任意支持容器的平台上。

> 仓库已用 `.gitignore` 忽略 `data/`、`*.db`、`.env`、`backups/`，推到 GitHub 不会泄露数据与密钥。

---

## 一、Render（推荐，免费额度，原生支持 Docker）

1. 把本仓库推到 GitHub。
2. 注册 [render.com](https://render.com) → **New** → **Blueprint** → 连接 GitHub 仓库 → 选择 `render.yaml`。
   - 或手动：**New** → **Web Service** → 选仓库 → **Runtime 选 Docker** → 环境变量按下方填写。
3. 部署完成后，Render 分配一个 `*.onrender.com` 域名，直接打开即可（只读 demo 免登录）。

### 关键环境变量（已写在 `render.yaml`）
| 变量 | 值 | 说明 |
| --- | --- | --- |
| `NODE_ENV` | `production` | 生产环境 |
| `PUBLIC_DEMO` | `true` | 公开只读演示开关 |
| `ENABLE_DEMO_SEED` | `true` | 演示数据种子（保险起见开启） |
| `AUTO_MIGRATE` | `true` | 启动自动建表 |
| `JWT_SECRET` | 随机 48 字节 hex | 生产必须；建议在后台替换占位值 |
| `DB_PATH` | `/app/data/app.db` | 容器内库位置 |
| `BACKUP_DIR` | `/app/data/backups` | 备份目录 |
| `LOG_LEVEL` | `info` | 日志级别 |

> 不要把 `PORT` 写死：Render 会自动注入，应用会监听它。

### 免费版注意事项
- 15 分钟无访问会**休眠**，下次访问**冷启动约 30–60 秒**（首次打开稍慢）。
- 只读 demo 的数据库每次启动自动重新生成，因此**无需持久磁盘**；若想保留改动后的状态，可在后台挂一个 1GB 的 Disk（`mountPath: /app/data`）。

---

## 二、Railway（DX 好，按用量计费）

1. 注册 [railway.app](https://railway.app) → **New Project** → **Deploy from GitHub repo**。
2. 选择本仓库；Railway 检测到 `Dockerfile` 会自动用容器部署。
3. 在 **Variables** 里加上上面表格中的变量（`NODE_ENV`/`PUBLIC_DEMO`/`ENABLE_DEMO_SEED`/`AUTO_MIGRATE`/`JWT_SECRET`/`DB_PATH`/`BACKUP_DIR`）。
4. 生成域名即可访问。需要持久化时加一个 Volume 挂到 `/app/data`。

---

## 三、Fly.io（免费额度含 3 台 VM，需持久卷才跨重启保留）

```bash
fly launch      # 用现有 Dockerfile，按提示创建应用
fly volumes create data --size 1   # 可选：持久化
fly deploy
```
只读 demo 不挂卷也能跑（重启重生成），挂卷则数据保留。

---

## 四、Google Cloud Run / 任意 VPS

- **Cloud Run**：容器部署，建议设「最小实例数 = 1」避免休眠；只读 demo 不配卷也能跑（重启重生成），要持久化可用 Cloud Storage FUSE 挂载。
- **VPS（DigitalOcean Droplet / Vultr）**：`docker compose up -d`，再用 Caddy/Nginx 反代并自动申请 HTTPS。

---

## 五、安全提醒

- 只读模式下所有 `POST/PUT/PATCH/DELETE` 都返回 **403**，演示数据不会被改乱。
- `JWT_SECRET` 已在 `render.yaml` 放了一个生成的占位值，**建议替换成自己的随机串**。
- 任何真实密钥都只通过平台后台的环境变量注入，**不要写进代码仓库**（`.env` 已被忽略）。
- 想下线时直接在平台删掉服务即可，无残留。
