import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert,
  App,
  Button,
  Card,
  DatePicker,
  Descriptions,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Radio,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import { DownloadOutlined, PlusOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { catalogApi, exportUrl, newIdemKey, stockApi } from '../api';
import { useAuth } from '../store/auth';
import {money, qty, qtyWithUnit, today, unitLabel, dateText, dayText, costUnit} from '../utils/format';
import ProductSelect from '../components/ProductSelect';

const LOSS_REASONS = [
  { value: 'ROT', label: '腐坏' },
  { value: 'DEHYDRATION', label: '失水' },
  { value: 'TASTE', label: '试吃' },
  { value: 'TRANSPORT', label: '运输损伤' },
  { value: 'OTHER', label: '其他' },
];
const LOSS_REASON_TEXT: Record<string, string> = Object.fromEntries(LOSS_REASONS.map((r) => [r.value, r.label]));
const SOURCE_TEXT: Record<string, string> = {
  PURCHASE: '采购收货',
  SALE: '销售出库',
  RETURN_IN: '退货入库',
  LOSS: '报损出库',
  COUNT: '盘点调整',
  OPENING: '期初库存',
  VOID: '撤销冲正',
};
const LOSS_SOURCE_TEXT: Record<string, string> = {
  MANUAL: '人工报损',
  COUNT_SHORTAGE: '盘点盘亏',
  RETURN_SCRAP: '退货报废',
};

export default function Inventory() {
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState(params.get('tab') ?? 'stock');
  return (
    <div className="page">
      <h2 className="page-title">库存</h2>
      <div className="page-sub">当前库存、库存流水、到货批次、报损与盘点；每一笔库存变化都能追溯到单据、操作人和时间</div>
      <Card size="small">
        <Tabs
          activeKey={tab}
          onChange={(k) => {
            setTab(k);
            setParams({ tab: k });
          }}
          items={[
            { key: 'stock', label: '当前库存', children: <StockTab lowOnly={params.get('lowOnly') === '1'} /> },
            { key: 'ledger', label: '库存流水', children: <LedgerTab /> },
            { key: 'batch', label: '到货批次', children: <BatchTab /> },
            { key: 'loss', label: '报损', children: <LossTab /> },
            { key: 'count', label: '盘点', children: <CountTab /> },
          ]}
        />
      </Card>
    </div>
  );
}

function usePager(defaultSize = 20) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(defaultSize);
  const [total, setTotal] = useState(0);
  return { page, setPage, pageSize, setPageSize, total, setTotal };
}

/* ---------------- 当前库存 ---------------- */
function StockTab({ lowOnly }: { lowOnly: boolean }) {
  const { message } = App.useApp();
  const [rows, setRows] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [keyword, setKeyword] = useState('');
  const [categoryId, setCategoryId] = useState<string | undefined>();
  const [low, setLow] = useState(lowOnly);
  const [summary, setSummary] = useState<{ value_cents: number; kinds: number } | null>(null);
  const p = usePager();
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await stockApi.inventory({ page: p.page, pageSize: p.pageSize, keyword, categoryId, lowOnly: low });
      setRows(res.rows);
      p.setTotal(res.total);
      setSummary(res.summary);
    } catch (err) {
      message.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    catalogApi.categories().then(setCategories).catch(() => undefined);
  }, []);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.page, p.pageSize, keyword, categoryId, low]);

  return (
    <Space direction="vertical" style={{ width: '100%' }} size={12}>
      <Space wrap>
        <Input.Search placeholder="名称 / 编号 / 条码" allowClear style={{ width: 220 }} value={keyword} onChange={(e) => setKeyword(e.target.value)} onSearch={() => { p.setPage(1); load(); }} />
        <Select allowClear placeholder="分类" style={{ width: 150 }} value={categoryId} onChange={(v) => { setCategoryId(v); p.setPage(1); }} options={categories.map((c) => ({ value: c.id, label: c.name }))} />
        <Radio.Group value={low} onChange={(e) => { setLow(e.target.value); p.setPage(1); }} optionType="button">
          <Radio.Button value={false}>全部</Radio.Button>
          <Radio.Button value>仅低库存</Radio.Button>
        </Radio.Group>
        <Button href={exportUrl.inventory({ keyword, categoryId, lowOnly: low })} target="_blank" icon={<DownloadOutlined />}>导出库存</Button>
        {summary && <span style={{ color: '#8c8c8c' }}>共 {summary.kinds} 个商品有库存，账面成本 ¥{(summary.value_cents / 100).toFixed(2)}</span>}
      </Space>
      <Table
        rowKey="product_id"
        loading={loading}
        dataSource={rows}
        scroll={{ x: 1200 }}
        pagination={{ current: p.page, pageSize: p.pageSize, total: p.total, showSizeChanger: true, showTotal: (t) => `共 ${t} 条`, onChange: (a, b) => { p.setPage(a); p.setPageSize(b); } }}
        columns={[
          { title: '编号', dataIndex: 'sku', width: 100 },
          { title: '商品', dataIndex: 'name', width: 150 },
          { title: '分类', dataIndex: 'category_name', width: 100, render: (v) => v || '—' },
          {
            title: '当前库存',
            key: 'qty',
            width: 130,
            align: 'right',
            render: (_: unknown, r: any) => (
              <Space size={4}>
                <span className="num">{qty(r.qty_base, r.trade_unit)}</span>
                <span>{unitLabel(r.trade_unit)}</span>
                {r.alert_qty_base > 0 && r.qty_base <= r.alert_qty_base && <Tag color="orange">低</Tag>}
              </Space>
            ),
          },
          { title: '预警值', key: 'alert', width: 110, align: 'right', render: (_: unknown, r: any) => (r.alert_qty_base > 0 ? qtyWithUnit(r.alert_qty_base, r.trade_unit) : '—') },
          { title: '成本单价', key: 'cost', width: 120, align: 'right', render: (_: unknown, r: any) => (r.cost_missing ? <Tag color="red">不完整</Tag> : costUnit(r.avg_cost_milli, r.trade_unit)) },
          { title: '账面成本', key: 'value', width: 120, align: 'right', render: (_: unknown, r: any) => money(Math.round((r.qty_base * r.avg_cost_milli) / 1000)) },
          { title: '零售价', key: 'price', width: 120, align: 'right', render: (_: unknown, r: any) => `¥${(r.retail_price_cents / 100).toFixed(2)}/${unitLabel(r.trade_unit)}` },
          { title: '最早批次', dataIndex: 'earliest_batch_at', width: 160, render: (v: string) => (v ? dayText(v) : '—') },
        ]}
      />
    </Space>
  );
}

/* ---------------- 库存流水 ---------------- */
function LedgerTab() {
  const { message } = App.useApp();
  const [rows, setRows] = useState<any[]>([]);
  const [sourceType, setSourceType] = useState<string | undefined>();
  const [dateRange, setDateRange] = useState<[string, string] | undefined>([today(), today()]);
  const [productId, setProductId] = useState<string | undefined>();
  const p = usePager();
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await stockApi.ledger({ page: p.page, pageSize: p.pageSize, sourceType, productId, from: dateRange?.[0], to: dateRange?.[1] });
      setRows(res.rows);
      p.setTotal(res.total);
    } catch (err) {
      message.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.page, p.pageSize, sourceType, productId, dateRange]);

  return (
    <Space direction="vertical" style={{ width: '100%' }} size={12}>
      <Space wrap>
        <ProductSelect value={productId} style={{ width: 260 }} onChange={(v) => { setProductId(v); p.setPage(1); }} placeholder="全部商品" activeOnly={false} />
        <Select
          allowClear
          placeholder="来源类型"
          style={{ width: 140 }}
          value={sourceType}
          onChange={(v) => { setSourceType(v); p.setPage(1); }}
          options={Object.entries(SOURCE_TEXT).map(([value, label]) => ({ value, label }))}
        />
        <DatePicker.RangePicker
          value={dateRange ? [dayjs(dateRange[0]), dayjs(dateRange[1])] : undefined}
          onChange={(d) => { setDateRange(d?.[0] && d?.[1] ? [d[0].format('YYYY-MM-DD'), d[1].format('YYYY-MM-DD')] : undefined); p.setPage(1); }}
        />
        <Button href={exportUrl.ledger({ sourceType, productId, from: dateRange?.[0], to: dateRange?.[1] })} target="_blank" icon={<DownloadOutlined />}>导出流水</Button>
      </Space>
      <Table
        rowKey="id"
        loading={loading}
        dataSource={rows}
        scroll={{ x: 1200 }}
        pagination={{ current: p.page, pageSize: p.pageSize, total: p.total, showSizeChanger: true, showTotal: (t) => `共 ${t} 条`, onChange: (a, b) => { p.setPage(a); p.setPageSize(b); } }}
        columns={[
          { title: '时间', dataIndex: 'created_at', width: 160, render: (v: string) => dateText(v) },
          { title: '来源单号', dataIndex: 'source_no', width: 170, render: (v) => v || '—' },
          { title: '来源类型', dataIndex: 'source_type', width: 100, render: (v: string) => SOURCE_TEXT[v] ?? v },
          { title: '商品', dataIndex: 'product_name', width: 140 },
          {
            title: '变化',
            key: 'delta',
            width: 140,
            align: 'right',
            render: (_: unknown, r: any) => (
              <span style={{ color: r.direction === 'IN' ? '#2f8f4e' : '#c0392b' }}>
                {r.direction === 'IN' ? '+' : '-'}
                {qty(Math.abs(r.qty_delta_base), r.trade_unit)} {unitLabel(r.trade_unit)}
              </span>
            ),
          },
          { title: '变更后库存', key: 'bal', width: 130, align: 'right', render: (_: unknown, r: any) => qtyWithUnit(r.balance_after_base, r.trade_unit) },
          { title: '金额', dataIndex: 'amount_cents', width: 100, align: 'right', render: (v: number, r: any) => (r.cost_missing ? <Tag color="red">成本不完整</Tag> : money(v)) },
          { title: '原因', dataIndex: 'reason_code', width: 110, render: (v) => (v ? LOSS_REASON_TEXT[v] ?? v : '—') },
          { title: '批次', dataIndex: 'batch_no', width: 150, render: (v) => v || '—' },
          { title: '操作人', dataIndex: 'operator_name', width: 100, render: (v) => v || '—' },
        ]}
      />
    </Space>
  );
}

/* ---------------- 到货批次 ---------------- */
function BatchTab() {
  const { message } = App.useApp();
  const [rows, setRows] = useState<any[]>([]);
  const [productId, setProductId] = useState<string | undefined>();
  const [onlyRemaining, setOnlyRemaining] = useState(true);
  const p = usePager();
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await stockApi.batches({ page: p.page, pageSize: p.pageSize, productId, onlyRemaining });
      setRows(res.rows);
      p.setTotal(res.total);
    } catch (err) {
      message.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.page, p.pageSize, productId, onlyRemaining]);

  return (
    <Space direction="vertical" style={{ width: '100%' }} size={12}>
      <Space wrap>
        <ProductSelect value={productId} style={{ width: 260 }} onChange={(v) => { setProductId(v); p.setPage(1); }} placeholder="全部商品" activeOnly={false} />
        <Radio.Group value={onlyRemaining} onChange={(e) => setOnlyRemaining(e.target.value)} optionType="button">
          <Radio.Button value>仅看有剩余</Radio.Button>
          <Radio.Button value={false}>全部批次</Radio.Button>
        </Radio.Group>
      </Space>
      <Table
        rowKey="id"
        loading={loading}
        dataSource={rows}
        scroll={{ x: 1000 }}
        pagination={{ current: p.page, pageSize: p.pageSize, total: p.total, showSizeChanger: true, showTotal: (t) => `共 ${t} 条`, onChange: (a, b) => { p.setPage(a); p.setPageSize(b); } }}
        columns={[
          { title: '批次号', dataIndex: 'batch_no', width: 160 },
          { title: '商品', dataIndex: 'product_name', width: 140 },
          { title: '到货时间', dataIndex: 'received_at', width: 160, render: (v: string) => dateText(v) },
          { title: '采购单', dataIndex: 'purchase_no', width: 170, render: (v) => v || '—' },
          { title: '供应商', dataIndex: 'supplier_name', width: 140, render: (v) => v || '—' },
          { title: '入库量', key: 'init', width: 120, align: 'right', render: (_: unknown, r: any) => qtyWithUnit(r.initial_qty_base, r.trade_unit) },
          { title: '剩余量', key: 'rem', width: 120, align: 'right', render: (_: unknown, r: any) => qtyWithUnit(r.remaining_qty_base, r.trade_unit) },
          { title: '批次成本单价', key: 'cost', width: 130, align: 'right', render: (_: unknown, r: any) => costUnit(r.unit_cost_milli, r.trade_unit) },
        ]}
      />
    </Space>
  );
}

/* ---------------- 报损 ---------------- */
interface LossLine {
  key: number;
  productId?: string;
  product?: any;
  qty: number;
  unit: string;
  reasonCode: string;
  reasonNote?: string;
}

function LossTab() {
  const { can } = useAuth();
  const { message, modal } = App.useApp();
  const [rows, setRows] = useState<any[]>([]);
  const [dateRange, setDateRange] = useState<[string, string] | undefined>();
  const p = usePager();
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState<string>(today());
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<LossLine[]>([blankLossLine(0)]);
  const [submitting, setSubmitting] = useState(false);
  const idem = newIdemKey();
  const [detail, setDetail] = useState<any>(null);
  const [detailOpen, setDetailOpen] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await stockApi.losses({ page: p.page, pageSize: p.pageSize, from: dateRange?.[0], to: dateRange?.[1] });
      setRows(res.rows);
      p.setTotal(res.total);
    } catch (err) {
      message.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.page, p.pageSize, dateRange]);

  const submit = async () => {
    const valid = lines.filter((l) => l.productId && l.qty > 0);
    if (valid.length === 0) {
      message.error('请至少添加一个商品并填写数量与原因');
      return;
    }
    modal.confirm({
      title: '确认提交报损',
      content: `将对 ${valid.length} 个商品按当前库存成本扣减库存并生成报损单，确认无误？`,
      okText: '确认报损',
      cancelText: '再检查一下',
      onOk: async () => {
        setSubmitting(true);
        try {
          await stockApi.createLoss(
            {
              lossDate: date,
              note,
              items: valid.map((l) => ({ productId: l.productId, qty: l.qty, unit: l.unit, reasonCode: l.reasonCode, reasonNote: l.reasonNote })),
            },
            idem
          );
          message.success('报损已登记');
          setOpen(false);
          load();
        } catch (err) {
          message.error((err as Error).message);
        } finally {
          setSubmitting(false);
        }
      },
    });
  };

  return (
    <Space direction="vertical" style={{ width: '100%' }} size={12}>
      <Space wrap>
        <DatePicker.RangePicker
          value={dateRange ? [dayjs(dateRange[0]), dayjs(dateRange[1])] : undefined}
          onChange={(d) => { setDateRange(d?.[0] && d?.[1] ? [d[0].format('YYYY-MM-DD'), d[1].format('YYYY-MM-DD')] : undefined); p.setPage(1); }}
        />
        {can('loss.create') && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => { setLines([blankLossLine(0)]); setDate(today()); setNote(''); setOpen(true); }}>
            批量报损
          </Button>
        )}
        {can('product.export') && <Button icon={<DownloadOutlined />} href={exportUrl.losses({ from: dateRange?.[0], to: dateRange?.[1] })} target="_blank">导出报损</Button>}
      </Space>

      <Table
        rowKey="id"
        loading={loading}
        dataSource={rows}
        scroll={{ x: 1000 }}
        pagination={{ current: p.page, pageSize: p.pageSize, total: p.total, showSizeChanger: true, showTotal: (t) => `共 ${t} 条`, onChange: (a, b) => { p.setPage(a); p.setPageSize(b); } }}
        columns={[
          { title: '报损单号', dataIndex: 'loss_no', width: 170 },
          { title: '日期', dataIndex: 'loss_date', width: 110, render: (v: string) => dayText(v) },
          { title: '来源', dataIndex: 'source', width: 110, render: (v: string) => <Tag>{LOSS_SOURCE_TEXT[v] ?? v}</Tag> },
          { title: '品项数', key: 'cnt', width: 80, align: 'right', render: (_: unknown, r: any) => r.total_qty_base > 0 ? `${(Number(r.total_qty_base) / 500).toFixed(2)} 斤` : '—' },
          { title: '损耗成本', dataIndex: 'total_amount_cents', width: 120, align: 'right', render: (v: number) => money(v) },
          { title: '操作人', dataIndex: 'created_by_name', width: 100, render: (v) => v || '—' },
          { title: '状态', dataIndex: 'status', width: 90, render: (v: string) => (v === 'VOID' ? <Tag color="red">已撤销</Tag> : <Tag color="green">已确认</Tag>) },
          {
            title: '操作',
            key: 'op',
            width: 140,
            render: (_: unknown, r: any) => (
              <Space size={4}>
                <Typography.Link
                  onClick={async () => {
                    setDetail(await stockApi.loss(r.id));
                    setDetailOpen(true);
                  }}
                >
                  详情
                </Typography.Link>
                {r.status !== 'VOID' && can('loss.void') && (
                  <Popconfirm
                    title="撤销报损"
                    description={<Input placeholder="撤销原因" onChange={(e) => { (window as any).__lossVoid = e.target.value; }} />}
                    onConfirm={async () => {
                      await stockApi.voidLoss(r.id, (window as any).__lossVoid || '未填写');
                      message.success('已撤销，库存已冲正');
                      load();
                    }}
                  >
                    <Typography.Link>撤销</Typography.Link>
                  </Popconfirm>
                )}
              </Space>
            ),
          },
        ]}
      />

      <Modal
        title="批量报损"
        open={open}
        onCancel={() => setOpen(false)}
        onOk={submit}
        okText="核对并提交"
        confirmLoading={submitting}
        width={1000}
        destroyOnHidden
      >
        <Alert type="info" showIcon style={{ marginBottom: 12 }} message="一次可添加多个商品，分别填写数量和原因；提交后统一生效，任一行校验不通过则整单都不会生效。" />
        <Space wrap style={{ marginBottom: 12 }}>
          <span>报损日期</span>
          <DatePicker value={dayjs(date)} onChange={(d) => setDate(d ? d.format('YYYY-MM-DD') : today())} style={{ width: 150 }} />
          <Input style={{ width: 240 }} placeholder="备注（选填）" value={note} onChange={(e) => setNote(e.target.value)} />
        </Space>
        <Table
          size="small"
          rowKey="key"
          dataSource={lines}
          pagination={false}
          scroll={{ x: 900 }}
          columns={[
            {
              title: '商品',
              dataIndex: 'productId',
              width: 240,
              render: (_: unknown, r: LossLine) => (
                <ProductSelect
                  value={r.productId}
                  style={{ width: '100%' }}
                  onChange={(v, p2) =>
                    setLines((prev) => prev.map((x) => (x.key === r.key ? { ...x, productId: v, product: p2, unit: p2?.trade_unit ?? x.unit } : x)))
                  }
                />
              ),
            },
            {
              title: '数量',
              dataIndex: 'qty',
              width: 130,
              render: (_: unknown, r: LossLine) => (
                <InputNumber min={0} step={r.unit === 'PCS' ? 1 : 0.5} precision={r.unit === 'PCS' ? 0 : 3} value={r.qty} style={{ width: 100 }} onChange={(v) => setLines((prev) => prev.map((x) => (x.key === r.key ? { ...x, qty: Number(v ?? 0) } : x)))} />
              ),
            },
            {
              title: '单位',
              dataIndex: 'unit',
              width: 100,
              render: (_: unknown, r: LossLine) => (
                <Select value={r.unit} style={{ width: 90 }} options={r.product?.kind === 'PIECE' ? [{ value: 'PCS', label: '件' }] : [{ value: 'JIN', label: '斤' }, { value: 'KG', label: '公斤' }]} onChange={(v) => setLines((prev) => prev.map((x) => (x.key === r.key ? { ...x, unit: v } : x)))} />
              ),
            },
            {
              title: '报损原因',
              dataIndex: 'reasonCode',
              width: 150,
              render: (_: unknown, r: LossLine) => (
                <Select value={r.reasonCode} style={{ width: 120 }} options={LOSS_REASONS} onChange={(v) => setLines((prev) => prev.map((x) => (x.key === r.key ? { ...x, reasonCode: v } : x)))} />
              ),
            },
            {
              title: '说明',
              dataIndex: 'reasonNote',
              render: (_: unknown, r: LossLine) => (
                <Input value={r.reasonNote} onChange={(e) => setLines((prev) => prev.map((x) => (x.key === r.key ? { ...x, reasonNote: e.target.value } : x)))} />
              ),
            },
            {
              title: '',
              key: 'op',
              width: 60,
              render: (_: unknown, r: LossLine) => (
                <Typography.Link disabled={lines.length <= 1} onClick={() => setLines((prev) => prev.filter((x) => x.key !== r.key))}>删除</Typography.Link>
              ),
            },
          ]}
        />
        <Button type="dashed" block style={{ marginTop: 8 }} onClick={() => setLines((prev) => [...prev, blankLossLine(Math.max(...prev.map((x) => x.key)) + 1)])}>
          + 添加商品
        </Button>
      </Modal>

      <Drawer title={`报损单详情 · ${detail?.order?.loss_no ?? ''}`} width={700} open={detailOpen} onClose={() => setDetailOpen(false)}>
        {detail && (
          <Space direction="vertical" style={{ width: '100%' }} size={12}>
            <Descriptions size="small" column={2} bordered>
              <Descriptions.Item label="日期">{String(detail.order.loss_date).slice(0, 10)}</Descriptions.Item>
              <Descriptions.Item label="来源">{LOSS_SOURCE_TEXT[detail.order.source] ?? detail.order.source}</Descriptions.Item>
              <Descriptions.Item label="损耗成本">{money(detail.order.total_amount_cents)}</Descriptions.Item>
              <Descriptions.Item label="操作人">{detail.order.created_by_name ?? '—'}</Descriptions.Item>
            </Descriptions>
            <Table
              size="small"
              rowKey="id"
              pagination={false}
              dataSource={detail.items}
              columns={[
                { title: '商品', dataIndex: 'product_name' },
                { title: '数量', key: 'q', align: 'right', render: (_: unknown, r: any) => qtyWithUnit(r.qty_base, r.trade_unit) },
                { title: '原因', dataIndex: 'reason_code', render: (v: string) => LOSS_REASON_TEXT[v] ?? v },
                { title: '成本单价', key: 'c', align: 'right', render: (_: unknown, r: any) => costUnit(r.unit_cost_milli, r.trade_unit) },
                { title: '损耗金额', dataIndex: 'amount_cents', align: 'right', render: (v: number) => money(v) },
              ]}
            />
          </Space>
        )}
      </Drawer>
    </Space>
  );
}

function blankLossLine(key: number): LossLine {
  return { key, qty: 0, unit: 'JIN', reasonCode: 'ROT' };
}

/* ---------------- 盘点 ---------------- */
function CountTab() {
  const { can } = useAuth();
  const { message, modal } = App.useApp();
  const [rows, setRows] = useState<any[]>([]);
  const p = usePager(10);
  const [loading, setLoading] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [scope, setScope] = useState<'ALL' | 'CATEGORY' | 'SELECTED'>('ALL');
  const [categoryId, setCategoryId] = useState<string | undefined>();
  const [productIds, setProductIds] = useState<string[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [detail, setDetail] = useState<any>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [counts, setCounts] = useState<Record<string, { qty: number | null; unit: string }>>({});
  const idem = newIdemKey();

  const load = async () => {
    setLoading(true);
    try {
      const res = await stockApi.counts({ page: p.page, pageSize: p.pageSize });
      setRows(res.rows);
      p.setTotal(res.total);
    } catch (err) {
      message.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    catalogApi.categories().then(setCategories).catch(() => undefined);
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.page, p.pageSize]);

  const openDetail = async (row: any) => {
    const d = await stockApi.count(row.id);
    setDetail(d);
    const init: Record<string, { qty: number | null; unit: string }> = {};
    (d.items ?? []).forEach((it: any) => {
      init[it.product_id] = { qty: it.counted_qty_base === null ? null : Number(qty(it.counted_qty_base, it.trade_unit)), unit: it.trade_unit };
    });
    setCounts(init);
    setDetailOpen(true);
  };

  const saveDraft = async () => {
    try {
      await stockApi.saveCountItems(detail.task.id, {
        items: Object.entries(counts).map(([productId, v]) => ({ productId, countedQty: v.qty, unit: v.unit })),
      });
      message.success('实盘数量已保存（草稿，未生效）');
      setDetail(await stockApi.count(detail.task.id));
      load();
    } catch (err) {
      message.error((err as Error).message);
    }
  };

  const confirm = async () => {
    modal.confirm({
      title: '确认盘点',
      content: '确认时会按当时的账面库存重新计算差异，生成调整流水；盘盈入库、盘亏出库并计入损耗。确认后不可撤销，只能通过新的盘点任务调整。',
      okText: '确认盘点',
      cancelText: '取消',
      onOk: async () => {
        try {
          await stockApi.saveCountItems(detail.task.id, {
            items: Object.entries(counts).map(([productId, v]) => ({ productId, countedQty: v.qty, unit: v.unit })),
          });
          await stockApi.confirmCount(detail.task.id, idem);
          message.success('盘点已确认，差异已生成调整流水');
          setDetail(await stockApi.count(detail.task.id));
          load();
        } catch (err) {
          message.error((err as Error).message);
        }
      },
    });
  };

  return (
    <Space direction="vertical" style={{ width: '100%' }} size={12}>
      <Space wrap>
        {can('count.create') && <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>新建盘点任务</Button>}
      </Space>
      <Table
        rowKey="id"
        loading={loading}
        dataSource={rows}
        scroll={{ x: 900 }}
        pagination={{ current: p.page, pageSize: p.pageSize, total: p.total, showTotal: (t) => `共 ${t} 条`, onChange: (a, b) => { p.setPage(a); p.setPageSize(b); } }}
        columns={[
          { title: '盘点单号', dataIndex: 'count_no', width: 170 },
          { title: '创建时间', dataIndex: 'created_at', width: 160, render: (v: string) => dateText(v) },
          { title: '范围', dataIndex: 'scope', width: 90, render: (v: string) => ({ ALL: '全部商品', CATEGORY: '按分类', SELECTED: '指定商品' }[v] ?? v) },
          { title: '品项', dataIndex: 'item_count', width: 70, align: 'right' },
          { title: '已录入', dataIndex: 'counted_count', width: 80, align: 'right' },
          { title: '差异金额', dataIndex: 'diff_amount_cents', width: 120, align: 'right', render: (v: number) => money(v) },
          { title: '状态', dataIndex: 'status', width: 90, render: (v: string) => (v === 'DRAFT' ? <Tag>草稿</Tag> : v === 'CONFIRMED' ? <Tag color="green">已确认</Tag> : <Tag color="red">已作废</Tag>) },
          {
            title: '操作',
            key: 'op',
            width: 100,
            render: (_: unknown, r: any) => <Typography.Link onClick={() => openDetail(r)}>{r.status === 'DRAFT' ? '录入' : '查看'}</Typography.Link>,
          },
        ]}
      />

      <Modal title="新建盘点任务" open={createOpen} onCancel={() => setCreateOpen(false)} destroyOnHidden onOk={async () => {
        try {
          await stockApi.createCount({ scope, categoryId: scope === 'CATEGORY' ? categoryId : null, productIds: scope === 'SELECTED' ? productIds : undefined }, idem);
          message.success('盘点任务已创建（草稿，创建时的账面库存已快照）');
          setCreateOpen(false);
          load();
        } catch (err) {
          message.error((err as Error).message);
        }
      }}>
        <Space direction="vertical" style={{ width: '100%' }} size={12}>
          <Radio.Group value={scope} onChange={(e) => setScope(e.target.value)}>
            <Radio value="ALL">全部启用商品</Radio>
            <Radio value="CATEGORY">按分类</Radio>
            <Radio value="SELECTED">指定商品</Radio>
          </Radio.Group>
          {scope === 'CATEGORY' && (
            <Select style={{ width: '100%' }} placeholder="选择分类" value={categoryId} onChange={setCategoryId} options={categories.map((c) => ({ value: c.id, label: c.name }))} />
          )}
          {scope === 'SELECTED' && (
            <Space direction="vertical" style={{ width: '100%' }}>
              {productIds.map((id, i) => (
                <Space key={i}>
                  <ProductSelect
                    value={id}
                    style={{ width: 320 }}
                    onChange={(v) => setProductIds((prev) => prev.map((x, idx) => (idx === i ? v : x)))}
                  />
                  <Typography.Link onClick={() => setProductIds((prev) => prev.filter((_, idx) => idx !== i))}>删除</Typography.Link>
                </Space>
              ))}
              <Button type="dashed" onClick={() => setProductIds((prev) => [...prev, ''])}>+ 添加商品</Button>
            </Space>
          )}
        </Space>
      </Modal>

      <Drawer
        title={`盘点任务 · ${detail?.task?.count_no ?? ''}`}
        width={900}
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
        extra={
          detail?.task?.status === 'DRAFT' && (
            <Space>
              {can('count.create') && <Button onClick={saveDraft}>保存实盘数量</Button>}
              {can('count.confirm') && (
                <Button type="primary" onClick={confirm}>
                  确认盘点
                </Button>
              )}
            </Space>
          )
        }
      >
        {detail && (
          <Space direction="vertical" style={{ width: '100%' }} size={12}>
            <Descriptions size="small" column={3} bordered>
              <Descriptions.Item label="状态">
                {detail.task.status === 'DRAFT' ? <Tag>草稿</Tag> : detail.task.status === 'CONFIRMED' ? <Tag color="green">已确认</Tag> : <Tag color="red">已作废</Tag>}
              </Descriptions.Item>
              <Descriptions.Item label="品项">{detail.items?.length ?? 0}</Descriptions.Item>
              <Descriptions.Item label="差异金额">{money(detail.task.diff_amount_cents)}</Descriptions.Item>
            </Descriptions>
            <Alert type="info" showIcon message="「账面库存」为创建任务时的快照；确认盘点时会再按当时的实际账面库存重算差异，避免期间单据造成口径不一致。" />
            <Table
              size="small"
              rowKey="id"
              pagination={false}
              scroll={{ x: 800 }}
              dataSource={detail.items}
              columns={[
                { title: '商品', dataIndex: 'product_name', width: 150 },
                { title: '账面库存', key: 'sys', width: 130, align: 'right', render: (_: unknown, r: any) => qtyWithUnit(r.system_qty_base, r.trade_unit) },
                {
                  title: '实盘数量',
                  key: 'counted',
                  width: 170,
                  render: (_: unknown, r: any) =>
                    detail.task.status === 'DRAFT' ? (
                      <Space size={4}>
                        <InputNumber
                          min={0}
                          step={r.trade_unit === 'PCS' ? 1 : 0.5}
                          precision={r.trade_unit === 'PCS' ? 0 : 3}
                          style={{ width: 100 }}
                          value={counts[r.product_id]?.qty ?? null}
                          onChange={(v) => setCounts((prev) => ({ ...prev, [r.product_id]: { qty: v === null || v === undefined ? null : Number(v), unit: r.trade_unit } }))}
                        />
                        <span>{unitLabel(r.trade_unit)}</span>
                      </Space>
                    ) : (
                      qtyWithUnit(r.counted_qty_base, r.trade_unit)
                    ),
                },
                {
                  title: '差异',
                  key: 'diff',
                  width: 130,
                  align: 'right',
                  render: (_: unknown, r: any) =>
                    r.counted_qty_base === null ? '—' : (
                      <span style={{ color: r.diff_qty_base < 0 ? '#c0392b' : r.diff_qty_base > 0 ? '#2f8f4e' : undefined }}>
                        {r.diff_qty_base > 0 ? '+' : ''}
                        {qty(r.diff_qty_base, r.trade_unit)} {unitLabel(r.trade_unit)}
                      </span>
                    ),
                },
                { title: '差异金额', dataIndex: 'diff_amount_cents', width: 110, align: 'right', render: (v: number) => money(v) },
                { title: '说明', dataIndex: 'note', render: (v) => v || '—' },
              ]}
            />
          </Space>
        )}
      </Drawer>
    </Space>
  );
}
