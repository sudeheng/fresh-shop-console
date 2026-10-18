-- 商户编号：登录时需要「商户编号 + 账号 + 密码」，避免不同商户间账号重名冲突
ALTER TABLE merchants ADD COLUMN code TEXT;
UPDATE merchants SET code = UPPER(SUBSTR(id, 1, 8)) WHERE code IS NULL OR code = '';
CREATE UNIQUE INDEX IF NOT EXISTS ux_merchants_code ON merchants(code);
