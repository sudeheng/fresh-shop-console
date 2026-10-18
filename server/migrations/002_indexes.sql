-- 补充查询索引（列表页 / 报表页常用筛选）
CREATE INDEX IF NOT EXISTS ix_products_category ON products(merchant_id, category_id);
CREATE INDEX IF NOT EXISTS ix_ledger_merchant_time ON stock_ledger(merchant_id, created_at);
CREATE INDEX IF NOT EXISTS ix_sales_status_date ON sales_orders(merchant_id, status, sold_at);
CREATE INDEX IF NOT EXISTS ix_loss_source_date ON loss_orders(merchant_id, source, loss_date);
CREATE INDEX IF NOT EXISTS ix_batches_remaining ON batches(merchant_id, remaining_qty_base);
