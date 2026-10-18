import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { App, Card, DatePicker, Space, Statistic, Table, Tabs, Tag, Typography, Button } from 'antd';
import { DownloadOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { analyticsApi, exportUrl } from '../api';
import {money, qty, qtyWithUnit, today, daysAgoText, unitLabel, dateText, dayText, costUnit} from '../utils/format';
import ProductSelect from '../components/ProductSelect';

export default function Reports() {
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState(params.get('tab') ?? 'summary');
  const [from, setFrom] = useState(daysAgoText(29));
  const [to, setTo] = useState(today());
  const [productId, setProductId] = useState<string | undefined>();

  const filters = { from, to, productId };
  const rangeNode = (
    <Space wrap>
      <DatePicker.RangePicker
        value={[dayjs(from), dayjs(to)]}
        onChange={(d) => {
          if (d?.[0] && d?.[1]) {
            setFrom(d[0].format('YYYY-MM-DD'));
            setTo(d[1].format('YYYY-MM-DD'));
          }
        }}
        allowClear={false}
      />
      <ProductSelect value={productId} style={{ width: 260 }} onChange={setProductId} placeholder="全部商品" activeOnly={false} />
    </Space>
  );

  return (
    <div className="page">
      <h2 className="page-title">报表</h2>
      <div className="page-sub">
        统计区间 {from} ~ {to}；销售毛利 = 销售净额 - 销售成本，未扣除租金、人工等费用，不是净利润
      </div>
      <Card size="small" style={{ marginBottom: 12 }}>
        {rangeNode}
      </Card>
      <Card size="small">
        <Tabs
          activeKey={tab}
          onChange={(k) => {
            setTab(k);
            setParams({ tab: k });
          }}
          items={[
            { key: 'summary', label: '商品销售汇总', children: <SummaryTab from={from} to={to} productId={productId} /> },
            { key: 'sales', label: '销售明细', children: <SalesDetailTab from={from} to={to} productId={productId} /> },
            { key: 'loss', label: '损耗明细', children: <LossDetailTab from={from} to={to} productId={productId} /> },
            { key: 'audit', label: '操作记录', children: <AuditTab /> },
          ]}
        />
      </Card>
    </div>
  );
}

function SummaryTab({ from, to, productId }: { from: string; to: string; productId?: string }) {
  const { message } = App.useApp();
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setLoading(true);
    analyticsApi
      .productSummary({ from, to, productId })
      .then(setRows)
      .catch((err) => message.error(err.message))
      .finally(() => setLoading(false));
  }, [from, to, productId]);

  const total = useMemo(
    () =>
      rows.reduce(
        (acc, r) => ({
          amount: acc.amount + r.net_amount_cents,
          cost: acc.cost + r.cost_cents,
          discount: acc.discount + r.discount_cents,
        }),
        { amount: 0, cost: 0, discount: 0 }
      ),
    [rows]
  );

  return (
    <Space direction="vertical" style={{ width: '100%' }} size={12}>
      <Space size={32}>
        <Statistic title="销售净额" value={total.amount / 100} precision={2} prefix="¥" />
        <Statistic title="销售成本" value={total.cost / 100} precision={2} prefix="¥" />
        <Statistic title="销售毛利（未扣费用）" value={(total.amount - total.cost) / 100} precision={2} prefix="¥" valueStyle={{ color: '#c0392b' }} />
      </Space>
      <Table
        rowKey="product_id"
        loading={loading}
        dataSource={rows}
        scroll={{ x: 900 }}
        pagination={{ pageSize: 20, showTotal: (t) => `共 ${t} 条` }}
        columns={[
          { title: '编号', dataIndex: 'sku', width: 100 },
          { title: '商品', dataIndex: 'product_name', width: 160 },
          { title: '销量', key: 'q', width: 130, align: 'right', render: (_: unknown, r: any) => qtyWithUnit(r.qty_base - r.returned_qty_base, r.trade_unit) },
          { title: '销售额', dataIndex: 'amount_cents', width: 110, align: 'right', render: (v: number) => money(v) },
          { title: '优惠', dataIndex: 'discount_cents', width: 100, align: 'right', render: (v: number) => money(v) },
          { title: '销售净额', dataIndex: 'net_amount_cents', width: 120, align: 'right', render: (v: number) => money(v) },
          { title: '销售成本', dataIndex: 'cost_cents', width: 120, align: 'right', render: (v: number) => money(v) },
          { title: '毛利', key: 'p', width: 120, align: 'right', render: (_: unknown, r: any) => <span style={{ color: '#c0392b' }}>{money(r.net_amount_cents - r.cost_cents)}</span> },
        ]}
      />
    </Space>
  );
}

function SalesDetailTab({ from, to, productId }: { from: string; to: string; productId?: string }) {
  const { message } = App.useApp();
  const [rows, setRows] = useState<any[]>([]);
  const [agg, setAgg] = useState<any>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState('');

  const load = () => {
    setLoading(true);
    analyticsApi
      .salesDetail({ from, to, productId, keyword, page, pageSize })
      .then((res) => {
        setRows(res.rows);
        setAgg(res.agg);
        setTotal(res.total);
      })
      .catch((err) => message.error(err.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to, productId, page, pageSize]);

  return (
    <Space direction="vertical" style={{ width: '100%' }} size={12}>
      <Space wrap>
        <Space.Compact>
          <input
            style={{ width: 220, height: 32, padding: '0 11px', border: '1px solid #d9d9d9', borderRadius: 6 }}
            placeholder="单号 / 商品"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                setPage(1);
                load();
              }
            }}
          />
        </Space.Compact>
        <Button icon={<DownloadOutlined />} href={exportUrl.salesDetail({ from, to, productId, keyword })} target="_blank">
          导出销售明细
        </Button>
        {agg && (
          <span style={{ color: '#8c8c8c' }}>
            合计：销售额 {money(agg.amount)}｜优惠 {money(agg.discount)}｜销售成本 {money(agg.cost)}｜净额 {money(agg.net_amount)}
          </span>
        )}
      </Space>
      <Table
        rowKey="item_id"
        loading={loading}
        dataSource={rows}
        scroll={{ x: 1400 }}
        pagination={{ current: page, pageSize, total, showSizeChanger: true, showTotal: (t) => `共 ${t} 条`, onChange: (a, b) => { setPage(a); setPageSize(b); } }}
        columns={[
          { title: '销售单号', dataIndex: 'order_no', width: 170 },
          { title: '时间', dataIndex: 'sold_at', width: 150, render: (v: string) => dateText(v) },
          { title: '商品', dataIndex: 'product_name', width: 140 },
          { title: '数量', key: 'q', width: 120, align: 'right', render: (_: unknown, r: any) => qtyWithUnit(r.qty_base, r.price_unit) },
          { title: '单价', key: 'p', width: 120, align: 'right', render: (_: unknown, r: any) => `${money(r.unit_price_cents)}/${unitLabel(r.price_unit)}` },
          { title: '优惠', dataIndex: 'discount_cents', width: 90, align: 'right', render: (v: number) => money(v) },
          { title: '金额', dataIndex: 'amount_cents', width: 100, align: 'right', render: (v: number) => money(v) },
          { title: '已退数量', key: 'rq', width: 120, align: 'right', render: (_: unknown, r: any) => qtyWithUnit(r.returned_qty_base, r.price_unit) },
          { title: '净销售额', key: 'net', width: 110, align: 'right', render: (_: unknown, r: any) => money(r.amount_cents - r.returned_amount_cents) },
          { title: '销售成本', key: 'cost', width: 110, align: 'right', render: (_: unknown, r: any) => (r.cost_missing ? <Tag color="red">不完整</Tag> : money(r.cost_cents - r.returned_cost_cents)) },
          { title: '毛利', key: 'profit', width: 110, align: 'right', render: (_: unknown, r: any) => <span style={{ color: '#c0392b' }}>{money(r.amount_cents - r.returned_amount_cents - (r.cost_cents - r.returned_cost_cents))}</span> },
          { title: '操作人', dataIndex: 'operator_name', width: 100, render: (v) => v || '—' },
        ]}
      />
    </Space>
  );
}

function LossDetailTab({ from, to, productId }: { from: string; to: string; productId?: string }) {
  const { message } = App.useApp();
  const [rows, setRows] = useState<any[]>([]);
  const [agg, setAgg] = useState<any>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setLoading(true);
    analyticsApi
      .lossDetail({ from, to, productId, page, pageSize })
      .then((res) => {
        setRows(res.rows);
        setAgg(res.agg);
        setTotal(res.total);
      })
      .catch((err) => message.error(err.message))
      .finally(() => setLoading(false));
  }, [from, to, productId, page, pageSize]);

  const SOURCE_TEXT: Record<string, string> = { MANUAL: '人工报损', COUNT_SHORTAGE: '盘点盘亏', RETURN_SCRAP: '退货报废' };
  const REASON_TEXT: Record<string, string> = { ROT: '腐坏', DEHYDRATION: '失水', TASTE: '试吃', TRANSPORT: '运输损伤', OTHER: '其他' };

  return (
    <Space direction="vertical" style={{ width: '100%' }} size={12}>
      <Space wrap>
        <Button icon={<DownloadOutlined />} href={exportUrl.lossDetail({ from, to, productId })} target="_blank">导出损耗明细</Button>
        {agg && <span style={{ color: '#8c8c8c' }}>合计损耗成本 {money(agg.amount)}（单独展示，不并入销售成本）</span>}
      </Space>
      <Table
        rowKey="item_id"
        loading={loading}
        dataSource={rows}
        scroll={{ x: 1200 }}
        pagination={{ current: page, pageSize, total, showSizeChanger: true, showTotal: (t) => `共 ${t} 条`, onChange: (a, b) => { setPage(a); setPageSize(b); } }}
        columns={[
          { title: '报损单号', dataIndex: 'loss_no', width: 170 },
          { title: '日期', dataIndex: 'loss_date', width: 110, render: (v: string) => dayText(v) },
          { title: '来源', dataIndex: 'source', width: 110, render: (v: string) => <Tag>{SOURCE_TEXT[v] ?? v}</Tag> },
          { title: '商品', dataIndex: 'product_name', width: 140 },
          { title: '数量', key: 'q', width: 120, align: 'right', render: (_: unknown, r: any) => qtyWithUnit(r.qty_base, r.trade_unit) },
          { title: '原因', dataIndex: 'reason_code', width: 110, render: (v: string) => REASON_TEXT[v] ?? v },
          { title: '成本单价', key: 'c', width: 120, align: 'right', render: (_: unknown, r: any) => costUnit(r.unit_cost_milli, r.trade_unit) },
          { title: '损耗成本', dataIndex: 'amount_cents', width: 110, align: 'right', render: (v: number, r: any) => (r.cost_missing ? <Tag color="red">不完整</Tag> : money(v)) },
          { title: '操作人', dataIndex: 'operator_name', width: 100, render: (v) => v || '—' },
        ]}
      />
    </Space>
  );
}

function AuditTab() {
  const { message } = App.useApp();
  const [rows, setRows] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setLoading(true);
    analyticsApi
      .audit({ page, pageSize: 20 })
      .then((res) => {
        setRows(res.rows);
        setTotal(res.total);
      })
      .catch((err) => message.error(err.message))
      .finally(() => setLoading(false));
  }, [page]);

  const ACTION_TEXT: Record<string, string> = {
    'product.create': '新增商品',
    'product.update': '编辑商品',
    'product.deactivate': '停用商品',
    'product.activate': '启用商品',
    'purchase.create': '创建采购单',
    'purchase.receive': '采购收货入库',
    'purchase.void': '撤销采购单',
    'sale.create': '登记销售',
    'sale.void': '撤销销售单',
    'sale.return': '登记退货',
    'sale.refund': '登记退款',
    'loss.create': '登记报损',
    'loss.void': '撤销报损',
    'count.create': '创建盘点',
    'count.save': '录入实盘',
    'count.confirm': '确认盘点',
    'staff.create': '新增员工',
    'staff.update': '修改员工',
    'staff.reset_password': '重置密码',
    'import.products': '导入商品',
    'import.opening_stock': '导入期初库存',
    'settings.update': '修改设置',
    'merchant.create': '创建商户',
  };

  return (
    <Table
      rowKey="id"
      loading={loading}
      dataSource={rows}
      pagination={{ current: page, pageSize: 20, total, showTotal: (t) => `共 ${t} 条`, onChange: (a) => setPage(a) }}
      columns={[
        { title: '时间', dataIndex: 'created_at', width: 170, render: (v: string) => dateText(v) },
        { title: '操作人', dataIndex: 'operator_name', width: 110, render: (v, r: any) => v ?? r.operator_username ?? '—' },
        { title: '操作', dataIndex: 'action', width: 140, render: (v: string) => ACTION_TEXT[v] ?? v },
        { title: '对象', dataIndex: 'entity_type', width: 110 },
        { title: '说明', dataIndex: 'summary' },
      ]}
    />
  );
}
