-- 初始结构：商户 / 员工 / 商品 / 供应商 / 采购 / 销售 / 退货退款 / 库存 / 报损 / 盘点 / 导入 / 审计
PRAGMA foreign_keys = ON;

-- ---------- 商户与员工 ----------
CREATE TABLE merchants (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  contact     TEXT,
  phone       TEXT,
  status      TEXT NOT NULL DEFAULT 'ACTIVE',
  is_demo     INTEGER NOT NULL DEFAULT 0,
  settings    TEXT NOT NULL DEFAULT '{}',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  merchant_id   TEXT NOT NULL REFERENCES merchants(id),
  username      TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  display_name  TEXT NOT NULL,
  role          TEXT NOT NULL,          -- OWNER / MANAGER / CLERK
  status        TEXT NOT NULL DEFAULT 'ACTIVE',
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_users_merchant_username ON users(merchant_id, username);

-- ---------- 商品 ----------
CREATE TABLE categories (
  id          TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  name        TEXT NOT NULL,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_categories_name ON categories(merchant_id, name);

CREATE TABLE products (
  id                 TEXT PRIMARY KEY,
  merchant_id        TEXT NOT NULL REFERENCES merchants(id),
  name               TEXT NOT NULL,
  sku                TEXT NOT NULL,                 -- 内部编号
  barcode            TEXT,
  category_id        TEXT REFERENCES categories(id),
  kind               TEXT NOT NULL,                 -- WEIGHT / PIECE
  base_unit          TEXT NOT NULL,                 -- G / PCS
  trade_unit         TEXT NOT NULL,                 -- 计价单位 JIN / KG / PCS
  allowed_units      TEXT NOT NULL,                 -- JSON 数组，允许的交易单位
  retail_price_cents INTEGER NOT NULL DEFAULT 0,    -- 零售价：分 / 计价单位
  alert_qty_base     INTEGER NOT NULL DEFAULT 0,    -- 库存预警值（最小单位）
  status             TEXT NOT NULL DEFAULT 'ACTIVE',-- ACTIVE / INACTIVE
  note               TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_products_sku ON products(merchant_id, sku);
CREATE INDEX ix_products_name ON products(merchant_id, name);
CREATE INDEX ix_products_status ON products(merchant_id, status);

-- ---------- 供应商 ----------
CREATE TABLE suppliers (
  id          TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  name        TEXT NOT NULL,
  contact     TEXT,
  phone       TEXT,
  note        TEXT,
  status      TEXT NOT NULL DEFAULT 'ACTIVE',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_suppliers_name ON suppliers(merchant_id, name);

-- ---------- 单号序列（每商户 + 每类单据 + 每天） ----------
CREATE TABLE sequences (
  merchant_id TEXT NOT NULL,
  name        TEXT NOT NULL,
  period      TEXT NOT NULL,
  value       INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (merchant_id, name, period)
);

-- ---------- 采购 ----------
CREATE TABLE purchase_orders (
  id             TEXT PRIMARY KEY,
  merchant_id    TEXT NOT NULL REFERENCES merchants(id),
  order_no       TEXT NOT NULL,
  supplier_id    TEXT REFERENCES suppliers(id),
  supplier_name  TEXT,
  status         TEXT NOT NULL DEFAULT 'DRAFT',   -- DRAFT / RECEIVED / VOID
  order_date     TEXT NOT NULL,
  received_at    TEXT,
  total_amount_cents INTEGER NOT NULL DEFAULT 0,
  note           TEXT,
  created_by     TEXT REFERENCES users(id),
  confirmed_by   TEXT REFERENCES users(id),
  confirmed_at   TEXT,
  voided_by      TEXT REFERENCES users(id),
  voided_at      TEXT,
  void_reason    TEXT,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_purchase_no ON purchase_orders(merchant_id, order_no);
CREATE INDEX ix_purchase_date ON purchase_orders(merchant_id, order_date);

CREATE TABLE purchase_items (
  id                 TEXT PRIMARY KEY,
  purchase_order_id  TEXT NOT NULL REFERENCES purchase_orders(id),
  product_id         TEXT NOT NULL REFERENCES products(id),
  qty_ordered_base   INTEGER NOT NULL DEFAULT 0,
  qty_received_base  INTEGER NOT NULL DEFAULT 0,   -- 实际收货（最小单位）
  price_unit         TEXT NOT NULL,                -- 采购单价的计价单位
  unit_price_cents   INTEGER NOT NULL DEFAULT 0,   -- 分 / 计价单位
  amount_cents       INTEGER NOT NULL DEFAULT 0,   -- 按实际收货计算的金额
  basket_count       INTEGER,                      -- 筐数（按筐采购时填写）
  note               TEXT,
  sort_order         INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ix_purchase_items_order ON purchase_items(purchase_order_id);

-- ---------- 到货批次（用于追溯与剩余量展示） ----------
CREATE TABLE batches (
  id                TEXT PRIMARY KEY,
  merchant_id       TEXT NOT NULL REFERENCES merchants(id),
  batch_no          TEXT NOT NULL,
  product_id        TEXT NOT NULL REFERENCES products(id),
  purchase_order_id TEXT REFERENCES purchase_orders(id),
  supplier_id       TEXT REFERENCES suppliers(id),
  supplier_name     TEXT,
  received_at       TEXT NOT NULL,
  initial_qty_base  INTEGER NOT NULL,
  remaining_qty_base INTEGER NOT NULL,
  unit_cost_milli   INTEGER NOT NULL DEFAULT 0,    -- 该批次成本单价（毫分 / 最小单位）
  cost_missing      INTEGER NOT NULL DEFAULT 0,
  note              TEXT
);
CREATE INDEX ix_batches_product ON batches(merchant_id, product_id, received_at);

-- ---------- 销售 ----------
CREATE TABLE sales_orders (
  id               TEXT PRIMARY KEY,
  merchant_id      TEXT NOT NULL REFERENCES merchants(id),
  order_no         TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'CONFIRMED', -- CONFIRMED / VOID
  sold_at          TEXT NOT NULL,
  subtotal_cents   INTEGER NOT NULL DEFAULT 0,   -- 原价合计
  discount_cents   INTEGER NOT NULL DEFAULT 0,   -- 优惠
  receivable_cents INTEGER NOT NULL DEFAULT 0,   -- 应收
  cost_cents       INTEGER NOT NULL DEFAULT 0,   -- 出货成本（含已退货冲回前的原始成本）
  returned_cost_cents INTEGER NOT NULL DEFAULT 0,-- 退货冲回的成本
  returned_amount_cents INTEGER NOT NULL DEFAULT 0, -- 退货对应的货款（含退款与冲回销售额）
  note             TEXT,
  created_by       TEXT REFERENCES users(id),
  voided_by        TEXT REFERENCES users(id),
  voided_at        TEXT,
  void_reason      TEXT,
  created_at       TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_sales_no ON sales_orders(merchant_id, order_no);
CREATE INDEX ix_sales_date ON sales_orders(merchant_id, sold_at);

CREATE TABLE sale_items (
  id                  TEXT PRIMARY KEY,
  sales_order_id      TEXT NOT NULL REFERENCES sales_orders(id),
  product_id          TEXT NOT NULL REFERENCES products(id),
  qty_base            INTEGER NOT NULL,
  price_unit          TEXT NOT NULL,
  unit_price_cents    INTEGER NOT NULL,
  subtotal_cents      INTEGER NOT NULL DEFAULT 0,
  discount_cents      INTEGER NOT NULL DEFAULT 0,
  amount_cents        INTEGER NOT NULL DEFAULT 0,
  cost_cents          INTEGER NOT NULL DEFAULT 0,
  cost_missing        INTEGER NOT NULL DEFAULT 0,
  returned_qty_base   INTEGER NOT NULL DEFAULT 0,
  returned_cost_cents INTEGER NOT NULL DEFAULT 0,
  returned_amount_cents INTEGER NOT NULL DEFAULT 0,
  sort_order          INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ix_sale_items_order ON sale_items(sales_order_id);
CREATE INDEX ix_sale_items_product ON sale_items(product_id);

-- ---------- 退货 ----------
CREATE TABLE sale_returns (
  id             TEXT PRIMARY KEY,
  merchant_id    TEXT NOT NULL REFERENCES merchants(id),
  return_no      TEXT NOT NULL,
  sales_order_id TEXT NOT NULL REFERENCES sales_orders(id),
  sale_item_id   TEXT NOT NULL REFERENCES sale_items(id),
  type           TEXT NOT NULL,  -- RESALABLE / SCRAP / REFUND_ONLY
  qty_base       INTEGER NOT NULL DEFAULT 0,
  amount_cents   INTEGER NOT NULL DEFAULT 0,  -- 冲回的货款
  cost_cents     INTEGER NOT NULL DEFAULT 0,  -- 关联原单的成本
  cost_missing   INTEGER NOT NULL DEFAULT 0,
  reason         TEXT,
  loss_order_id  TEXT REFERENCES loss_orders(id),
  operator_id    TEXT REFERENCES users(id),
  created_at     TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_return_no ON sale_returns(merchant_id, return_no);
CREATE INDEX ix_returns_order ON sale_returns(sales_order_id);

-- ---------- 退款 ----------
CREATE TABLE refunds (
  id             TEXT PRIMARY KEY,
  merchant_id    TEXT NOT NULL REFERENCES merchants(id),
  refund_no      TEXT NOT NULL,
  sales_order_id TEXT NOT NULL REFERENCES sales_orders(id),
  sale_return_id TEXT REFERENCES sale_returns(id),
  amount_cents   INTEGER NOT NULL,
  method         TEXT NOT NULL,
  reason         TEXT,
  operator_id    TEXT REFERENCES users(id),
  created_at     TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_refund_no ON refunds(merchant_id, refund_no);
CREATE INDEX ix_refunds_order ON refunds(sales_order_id);

-- ---------- 收款 / 付款登记（人工登记结果） ----------
CREATE TABLE payment_records (
  id          TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  ref_type    TEXT NOT NULL,      -- SALE / REFUND
  ref_id      TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  method      TEXT NOT NULL,      -- CASH / WECHAT / ALIPAY / CARD / OTHER
  paid_at     TEXT NOT NULL,
  note        TEXT,
  operator_id TEXT REFERENCES users(id),
  created_at  TEXT NOT NULL
);
CREATE INDEX ix_payment_ref ON payment_records(merchant_id, ref_type, ref_id);

-- ---------- 报损 ----------
CREATE TABLE loss_orders (
  id                TEXT PRIMARY KEY,
  merchant_id       TEXT NOT NULL REFERENCES merchants(id),
  loss_no           TEXT NOT NULL,
  source            TEXT NOT NULL DEFAULT 'MANUAL', -- MANUAL / COUNT_SHORTAGE / RETURN_SCRAP
  status            TEXT NOT NULL DEFAULT 'CONFIRMED',
  loss_date         TEXT NOT NULL,
  total_qty_base    INTEGER NOT NULL DEFAULT 0,
  total_amount_cents INTEGER NOT NULL DEFAULT 0,
  cost_missing      INTEGER NOT NULL DEFAULT 0,
  sales_order_id    TEXT REFERENCES sales_orders(id),
  note              TEXT,
  created_by        TEXT REFERENCES users(id),
  voided_by         TEXT REFERENCES users(id),
  voided_at         TEXT,
  void_reason       TEXT,
  created_at        TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_loss_no ON loss_orders(merchant_id, loss_no);
CREATE INDEX ix_loss_date ON loss_orders(merchant_id, loss_date);

CREATE TABLE loss_items (
  id             TEXT PRIMARY KEY,
  loss_order_id  TEXT NOT NULL REFERENCES loss_orders(id),
  product_id     TEXT NOT NULL REFERENCES products(id),
  qty_base       INTEGER NOT NULL,
  unit_cost_milli INTEGER NOT NULL DEFAULT 0,
  amount_cents   INTEGER NOT NULL DEFAULT 0,
  cost_missing   INTEGER NOT NULL DEFAULT 0,
  reason_code    TEXT NOT NULL,   -- ROT / DEHYDRATION / TASTE / TRANSPORT / OTHER
  reason_note    TEXT,
  affects_stock  INTEGER NOT NULL DEFAULT 1,
  sort_order     INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ix_loss_items_order ON loss_items(loss_order_id);

-- ---------- 盘点 ----------
CREATE TABLE stock_counts (
  id             TEXT PRIMARY KEY,
  merchant_id    TEXT NOT NULL REFERENCES merchants(id),
  count_no       TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'DRAFT',  -- DRAFT / CONFIRMED / VOID
  scope          TEXT NOT NULL DEFAULT 'ALL',    -- ALL / CATEGORY / SELECTED
  category_id    TEXT REFERENCES categories(id),
  note           TEXT,
  diff_amount_cents INTEGER NOT NULL DEFAULT 0,
  created_by     TEXT REFERENCES users(id),
  confirmed_by   TEXT REFERENCES users(id),
  confirmed_at   TEXT,
  voided_by      TEXT REFERENCES users(id),
  voided_at      TEXT,
  created_at     TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_count_no ON stock_counts(merchant_id, count_no);

CREATE TABLE stock_count_items (
  id               TEXT PRIMARY KEY,
  stock_count_id   TEXT NOT NULL REFERENCES stock_counts(id),
  product_id       TEXT NOT NULL REFERENCES products(id),
  system_qty_base  INTEGER NOT NULL DEFAULT 0,
  counted_qty_base INTEGER,
  diff_qty_base    INTEGER NOT NULL DEFAULT 0,
  unit_cost_milli  INTEGER NOT NULL DEFAULT 0,
  diff_amount_cents INTEGER NOT NULL DEFAULT 0,
  cost_missing     INTEGER NOT NULL DEFAULT 0,
  note             TEXT,
  sort_order       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ix_count_items_order ON stock_count_items(stock_count_id);

-- ---------- 库存与流水 ----------
CREATE TABLE inventory (
  merchant_id    TEXT NOT NULL REFERENCES merchants(id),
  product_id     TEXT NOT NULL REFERENCES products(id),
  qty_base       INTEGER NOT NULL DEFAULT 0,
  avg_cost_milli INTEGER NOT NULL DEFAULT 0,
  cost_missing   INTEGER NOT NULL DEFAULT 0,
  updated_at     TEXT NOT NULL,
  PRIMARY KEY (merchant_id, product_id)
);
CREATE INDEX ix_inventory_qty ON inventory(merchant_id, qty_base);

CREATE TABLE stock_ledger (
  id               TEXT PRIMARY KEY,
  merchant_id      TEXT NOT NULL REFERENCES merchants(id),
  product_id       TEXT NOT NULL REFERENCES products(id),
  batch_id         TEXT REFERENCES batches(id),
  source_type      TEXT NOT NULL,  -- PURCHASE / SALE / RETURN_IN / LOSS / COUNT / OPENING / VOID
  source_id        TEXT,
  source_no        TEXT,
  direction        TEXT NOT NULL,  -- IN / OUT
  qty_delta_base   INTEGER NOT NULL,
  balance_after_base INTEGER NOT NULL,
  unit_cost_milli  INTEGER NOT NULL DEFAULT 0,
  amount_cents     INTEGER NOT NULL DEFAULT 0,
  cost_missing     INTEGER NOT NULL DEFAULT 0,
  reason_code      TEXT,
  note             TEXT,
  operator_id      TEXT REFERENCES users(id),
  created_at       TEXT NOT NULL
);
CREATE INDEX ix_ledger_product_time ON stock_ledger(merchant_id, product_id, created_at);
CREATE INDEX ix_ledger_source ON stock_ledger(merchant_id, source_type, source_id);

-- ---------- 导入任务 ----------
CREATE TABLE import_jobs (
  id           TEXT PRIMARY KEY,
  merchant_id  TEXT NOT NULL REFERENCES merchants(id),
  type         TEXT NOT NULL,      -- PRODUCT / OPENING_STOCK
  file_name    TEXT,
  content_hash TEXT NOT NULL,
  status       TEXT NOT NULL,      -- SUCCESS / PARTIAL / FAILED
  total_rows   INTEGER NOT NULL DEFAULT 0,
  success_rows INTEGER NOT NULL DEFAULT 0,
  failed_rows  INTEGER NOT NULL DEFAULT 0,
  report       TEXT NOT NULL DEFAULT '[]',
  created_by   TEXT REFERENCES users(id),
  created_at   TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_import_dedupe ON import_jobs(merchant_id, type, content_hash);

-- ---------- 幂等 ----------
CREATE TABLE idempotency_keys (
  id           TEXT PRIMARY KEY,
  merchant_id  TEXT NOT NULL,
  scope        TEXT NOT NULL,
  key_value    TEXT NOT NULL,
  response_json TEXT NOT NULL,
  created_at   TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_idem ON idempotency_keys(merchant_id, scope, key_value);

-- ---------- 审计 ----------
CREATE TABLE audit_logs (
  id          TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  user_id     TEXT,
  action      TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id   TEXT,
  summary     TEXT,
  payload     TEXT,
  ip          TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX ix_audit ON audit_logs(merchant_id, created_at);

CREATE TABLE IF NOT EXISTS _migrations (
  version    TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  applied_at TEXT NOT NULL
);
