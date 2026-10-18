# 鲜果工作台 · 线下商户运营管理工作台（第一版）

面向**单店水果店**的电脑浏览器管理后台：管理商品、采购、销售、库存与经营情况，支持多个商户分别使用、数据相互隔离。

## 快速开始

```bash
cd "/Users/keven/WorkBuddy/vibe coding"

npm install                          # 安装依赖
npm run migrate -w server            # 建库
npm run seed -w server -- --reset    # 生成演示数据（可选）
npm run build                        # 构建前后端
PORT=8787 npm run start -w server    # 启动
```

打开 **http://localhost:8787**

演示账号：商户编号 `DEMO01`　账号 `boss`（老板）/ `manager`（店长）/ `clerk`（店员）　密码 `Demo@1234`

> 演示商户在数据库中标记 `is_demo=1`，页面顶部有「演示数据」横幅，与正式商户数据完全隔离。

## 公网部署（只读 demo）

想把它部署到公网给别人看？项目已内置 **公开只读演示模式**（免登录、写入一律 403、启动自动生成演示数据 DEMO01）。
直接用现有 `Dockerfile` 跑在容器平台即可，完整步骤见 [DEPLOY.md](DEPLOY.md)（含 Render / Railway / Fly.io 配置）。核心环境变量：

```
NODE_ENV=production
PUBLIC_DEMO=true
ENABLE_DEMO_SEED=true
AUTO_MIGRATE=true
JWT_SECRET=<随机 48 字节 hex>
```

> 部署前请把代码推到 GitHub（仓库已忽略 `data/`、`.env`、`*.db`，不会泄露数据与密钥）。

## 开发模式

```bash
npm run dev        # 后端 :8787 + 前端 :5173（前端代理 /api）
npm run typecheck  # 前后端类型检查
npm run test       # 后端自动化测试（30 个用例）
```

## 目录

```
server/   后端：Express + TypeScript + SQLite，迁移、业务服务、REST 接口、测试
web/      前端：React + TypeScript + Vite + Ant Design 管理后台
docs/     需求规则、技术方案、进度、启动部署、使用说明、验收报告、交接说明
data/     数据库文件与备份（已被 .gitignore 忽略）
```

## 文档索引

| 文档 | 内容 |
| --- | --- |
| [01-需求范围与业务规则](docs/01-需求范围与业务规则.md) | 范围、核心业务规则、权限矩阵、验收标准、关键假设 |
| [02-技术方案与数据模型](docs/02-技术方案与数据模型.md) | 选型理由、实现决策、数据表、接口清单 |
| [03-阶段计划与进度](docs/03-阶段计划与进度.md) | 五个阶段的完成情况 |
| [04-启动-测试-备份-部署](docs/04-启动-测试-备份-部署.md) | 安装启动、质量检查、备份恢复、部署方案与费用 |
| [05-商户使用说明](docs/05-商户使用说明.md) | 给商户看的简明操作说明 |
| [06-验收报告](docs/06-验收报告.md) | 九项验收案例的实测结果、修复记录、未验证事项 |
| [07-续做交接说明](docs/07-续做交接说明.md) | 上下文用尽时，新任务从这里接着做 |

## 关键口径（改代码前请先读）

- **精度**：数量用最小单位整数（称重 = 克、计件 = 件）；金额用整数「分」；成本单价用「毫分 / 最小单位」。1 斤 = 500 克、1 公斤 = 1000 克。
- **成本**：移动加权平均；到货批次只用于追溯与剩余量展示，不参与成本计算。
- **毛利减损耗不是净利润**，页面必须保留「非净利润（未扣费用）」标记；损耗成本单独展示，不并入销售成本。
- **默认不允许负库存**；库存不足返回 `INSUFFICIENT_STOCK`。
- **改库存只有 `server/src/services/stock.ts` 的 `applyMove` 一个入口**，库存校验、成本、流水、批次在同一事务内完成。
- **写操作带 `Idempotency-Key`**，重复提交只生效一次。
- **权限在后端校验**，所有业务表带 `merchant_id`，跨商户访问返回 404。

环境配置见 [.env.example](.env.example)；生产环境必须配置 `JWT_SECRET`，且不得写入代码仓库。
