import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Card,
  DatePicker,
  Descriptions,
  Divider,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Radio,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
} from 'antd';
import { DownloadOutlined, PlusOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { exportUrl, newIdemKey, tradeApi } from '../api';
import { useAuth } from '../store/auth';
import {money, qty, today, unitLabel, dateText, dayText} from '../utils/format';
import ProductSelect from '../components/ProductSelect';

const PAYMENTS = [
  { value: 'CASH', label: '现金' },
  { value: 'WECHAT', label: '微信' },
  { value: 'ALIPAY', label: '支付宝' },
  { value: 'CARD', label: '银行卡' },
  { value: 'OTHER', label: '其他' },
];

interface SaleLine {
  key: number;
  productId?: string;
  product?: any;
  qty: number;
  unit: string;
  price: number;
  discount: number;
}

export default function Sales() {
  const { can } = useAuth();
  const { message, modal } = App.useApp();
  const [rows, setRows] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [status, setStatus] = useState<string | undefined>();
  const [dateRange, setDateRange] = useState<[string, string] | undefined>();

  const [createOpen, setCreateOpen] = useState(false);
  const [lines, setLines] = useState<SaleLine[]>([blankLine(0)]);
  const [orderDiscount, setOrderDiscount] = useState(0);
  const [payments, setPayments] = useState<{ method: string; amount: number }[]>([{ method: 'WECHAT', amount: 0 }]);
  const [soldAt, setSoldAt] = useState<string>(today());
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const idemKey = useRef(newIdemKey());

  const [detailOpen, setDetailOpen] = useState(false);
  const [detail, setDetail] = useState<any>(null);
  const [returnOpen, setReturnOpen] = useState(false);
  const [refundOpen, setRefundOpen] = useState(false);
  const [returnForm] = Form.useForm();
  const [refundForm] = Form.useForm();
  const returnIdem = useRef(newIdemKey());
  const refundIdem = useRef(newIdemKey());

  const query = useMemo(
    () => ({ page, pageSize, keyword, status, from: dateRange?.[0], to: dateRange?.[1] }),
    [page, pageSize, keyword, status, dateRange]
  );

  const load = async () => {
    setLoading(true);
    try {
      const res = await tradeApi.sales(query);
      setRows(res.rows);
      setTotal(res.total);
    } catch (err) {
      message.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const totals = useMemo(() => {
    const valid = lines.filter((l) => l.productId && l.qty > 0);
    const subtotal = valid.reduce((s, l) => s + l.price * l.qty, 0);
    const lineDiscount = valid.reduce((s, l) => s + l.discount, 0);
    const receivable = Math.max(subtotal - lineDiscount - orderDiscount, 0);
    return { valid, subtotal, lineDiscount, receivable };
  }, [lines, orderDiscount]);

  const openCreate = () => {
    idemKey.current = newIdemKey();
    setLines([blankLine(0)]);
    setOrderDiscount(0);
    setPayments([{ method: 'WECHAT', amount: 0 }]);
    setSoldAt(today());
    setNote('');
    setCreateOpen(true);
  };

  const submitSale = async () => {
    if (totals.valid.length === 0) {
      message.error('请至少添加一行商品');
      return;
    }
    const paidTotal = payments.reduce((s, p) => s + (p.amount || 0), 0);
    setSubmitting(true);
    try {
      await tradeApi.createSale(
        {
          soldAt,
          discount: orderDiscount,
          note,
          items: totals.valid.map((l) => ({
            productId: l.productId,
            qty: l.qty,
            unit: l.unit,
            price: l.price,
            discount: l.discount,
          })),
          payments: payments.filter((p) => p.amount > 0),
        },
        idemKey.current
      );
      message.success(`销售单已登记，应收 ¥${totals.receivable.toFixed(2)}${paidTotal > 0 ? `，已登记收款 ¥${paidTotal.toFixed(2)}` : ''}`);
      idemKey.current = newIdemKey();
      setCreateOpen(false);
      load();
    } catch (err) {
      message.error((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const showDetail = async (row: any) => {
    const d = await tradeApi.sale(row.id);
    setDetail(d);
    setDetailOpen(true);
  };

  const submitReturn = async () => {
    const values = await returnForm.validateFields();
    setSubmitting(true);
    try {
      await tradeApi.createReturn(
        detail.order.id,
        {
          saleItemId: values.saleItemId,
          type: values.type,
          qty: values.type === 'REFUND_ONLY' ? undefined : values.qty,
          unit: values.unit,
          amount: values.amount,
          reason: values.reason,
          reasonCode: values.reasonCode,
        },
        returnIdem.current
      );
      message.success('退货已登记');
      returnIdem.current = newIdemKey();
      setReturnOpen(false);
      const d = await tradeApi.sale(detail.order.id);
      setDetail(d);
      load();
    } catch (err) {
      message.error((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const submitRefund = async () => {
    const values = await refundForm.validateFields();
    setSubmitting(true);
    try {
      await tradeApi.createRefund(
        detail.order.id,
        { amount: values.amount, method: values.method, reason: values.reason, saleReturnId: values.saleReturnId },
        refundIdem.current
      );
      message.success('退款已登记');
      refundIdem.current = newIdemKey();
      setRefundOpen(false);
      const d = await tradeApi.sale(detail.order.id);
      setDetail(d);
      load();
    } catch (err) {
      message.error((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const returnType = Form.useWatch('type', returnForm);

  return (
    <div className="page">
      <h2 className="page-title">销售</h2>
      <div className="page-sub">人工登记销售与收款；收款记录代表登记结果，不代表系统已核实支付渠道到账</div>

      <Card size="small" style={{ marginBottom: 12 }}>
        <Space wrap>
          <Input.Search placeholder="单号 / 商品" allowClear style={{ width: 220 }} value={keyword} onChange={(e) => setKeyword(e.target.value)} onSearch={() => { setPage(1); load(); }} />
          <Select allowClear placeholder="状态" style={{ width: 120 }} value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={[{ value: 'CONFIRMED', label: '已确认' }, { value: 'VOID', label: '已撤销' }]} />
          <DatePicker.RangePicker
            value={dateRange ? [dayjs(dateRange[0]), dayjs(dateRange[1])] : undefined}
            onChange={(d) => {
              setDateRange(d?.[0] && d?.[1] ? [d[0].format('YYYY-MM-DD'), d[1].format('YYYY-MM-DD')] : undefined);
              setPage(1);
            }}
          />
          {can('sale.create') && <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>登记销售单</Button>}
          {can('product.export') && <Button icon={<DownloadOutlined />} href={exportUrl.sales(query)} target="_blank">导出</Button>}
        </Space>
      </Card>

      <Card size="small">
        <Table
          rowKey="id"
          loading={loading}
          dataSource={rows}
          scroll={{ x: 1100 }}
          pagination={{ current: page, pageSize, total, showSizeChanger: true, showTotal: (t) => `共 ${t} 条`, onChange: (p, ps) => { setPage(p); setPageSize(ps); } }}
          columns={[
            { title: '销售单号', dataIndex: 'order_no', width: 170 },
            { title: '时间', dataIndex: 'sold_at', width: 160, render: (v: string) => dateText(v) },
            { title: '应收', dataIndex: 'receivable_cents', width: 110, align: 'right', render: (v: number) => money(v) },
            { title: '优惠', dataIndex: 'discount_cents', width: 90, align: 'right', render: (v: number) => money(v) },
            { title: '退货冲回', dataIndex: 'returned_amount_cents', width: 100, align: 'right', render: (v: number) => money(v) },
            { title: '实收（登记）', dataIndex: 'paid_cents', width: 110, align: 'right', render: (v: number) => money(v) },
            { title: '已退款', dataIndex: 'refund_cents', width: 100, align: 'right', render: (v: number) => money(v) },
            { title: '操作人', dataIndex: 'created_by_name', width: 100, render: (v) => v || '—' },
            {
              title: '状态',
              dataIndex: 'status',
              width: 90,
              render: (v: string) => (v === 'VOID' ? <Tag color="red">已撤销</Tag> : <Tag color="green">已确认</Tag>),
            },
            {
              title: '操作',
              key: 'op',
              width: 120,
              fixed: 'right',
              render: (_: unknown, r: any) => <Typography.Link onClick={() => showDetail(r)}>详情</Typography.Link>,
            },
          ]}
        />
      </Card>

      {/* 新建销售单 */}
      <Modal
        title="登记销售单"
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={submitSale}
        okText="确认登记"
        confirmLoading={submitting}
        width={1100}
        destroyOnHidden
        maskClosable={false}
      >
        <Space direction="vertical" style={{ width: '100%' }} size={12}>
          <Space wrap>
            <span>销售日期</span>
            <DatePicker value={dayjs(soldAt)} onChange={(d) => setSoldAt(d ? d.format('YYYY-MM-DD') : today())} style={{ width: 150 }} />
            <span>备注</span>
            <Input style={{ width: 240 }} value={note} onChange={(e) => setNote(e.target.value)} placeholder="选填" />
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
                width: 250,
                render: (_: unknown, r: SaleLine) => (
                  <ProductSelect
                    value={r.productId}
                    style={{ width: '100%' }}
                    onChange={(v, p) =>
                      setLines((prev) =>
                        prev.map((x) =>
                          x.key === r.key
                            ? { ...x, productId: v, product: p, unit: p?.trade_unit ?? x.unit, price: p ? p.retail_price_cents / 100 : x.price }
                            : x
                        )
                      )
                    }
                  />
                ),
              },
              {
                title: '数量 / 重量',
                dataIndex: 'qty',
                width: 140,
                render: (_: unknown, r: SaleLine) => (
                  <InputNumber
                    min={0}
                    step={r.unit === 'PCS' ? 1 : 0.5}
                    precision={r.unit === 'PCS' ? 0 : 3}
                    value={r.qty}
                    style={{ width: 100 }}
                    autoFocus
                    onChange={(v) => setLines((prev) => prev.map((x) => (x.key === r.key ? { ...x, qty: Number(v ?? 0) } : x)))}
                  />
                ),
              },
              {
                title: '单位',
                dataIndex: 'unit',
                width: 100,
                render: (_: unknown, r: SaleLine) => (
                  <Select
                    value={r.unit}
                    style={{ width: 90 }}
                    options={(JSON.parse(r.product?.allowed_units ?? '["JIN"]') as string[]).map((u) => ({ value: u, label: unitLabel(u) }))}
                    onChange={(v) => setLines((prev) => prev.map((x) => (x.key === r.key ? { ...x, unit: v } : x)))}
                  />
                ),
              },
              {
                title: '单价（元 / 单位）',
                dataIndex: 'price',
                width: 140,
                render: (_: unknown, r: SaleLine) => (
                  <InputNumber
                    min={0}
                    step={0.1}
                    precision={2}
                    value={r.price}
                    style={{ width: 100 }}
                    onChange={(v) => setLines((prev) => prev.map((x) => (x.key === r.key ? { ...x, price: Number(v ?? 0) } : x)))}
                  />
                ),
              },
              {
                title: '行优惠（元）',
                dataIndex: 'discount',
                width: 120,
                render: (_: unknown, r: SaleLine) => (
                  <InputNumber
                    min={0}
                    step={1}
                    precision={2}
                    value={r.discount}
                    style={{ width: 90 }}
                    onChange={(v) => setLines((prev) => prev.map((x) => (x.key === r.key ? { ...x, discount: Number(v ?? 0) } : x)))}
                  />
                ),
              },
              {
                title: '小计',
                key: 'sub',
                width: 100,
                align: 'right',
                render: (_: unknown, r: SaleLine) => <span className="num">¥{(r.price * r.qty - r.discount).toFixed(2)}</span>,
              },
              {
                title: '',
                key: 'op',
                width: 60,
                render: (_: unknown, r: SaleLine) => (
                  <Typography.Link disabled={lines.length <= 1} onClick={() => setLines((prev) => prev.filter((x) => x.key !== r.key))}>
                    删除
                  </Typography.Link>
                ),
              },
            ]}
          />
          <Button type="dashed" block onClick={() => setLines((prev) => [...prev, blankLine(Math.max(...prev.map((p) => p.key)) + 1)])}>
            + 添加商品
          </Button>

          <Divider style={{ margin: '4px 0' }} />

          <Space wrap align="start" size={24}>
            <Space>
              <span>整单优惠（元）</span>
              <InputNumber min={0} step={1} precision={2} value={orderDiscount} onChange={(v) => setOrderDiscount(Number(v ?? 0))} style={{ width: 110 }} />
            </Space>
            <Space direction="vertical" size={8}>
              <div style={{ fontWeight: 600 }}>收款登记（人工）</div>
              {payments.map((p, i) => (
                <Space key={i}>
                  <Select
                    value={p.method}
                    style={{ width: 100 }}
                    options={PAYMENTS}
                    onChange={(v) => setPayments((prev) => prev.map((x, idx) => (idx === i ? { ...x, method: v } : x)))}
                  />
                  <InputNumber
                    min={0}
                    step={1}
                    precision={2}
                    value={p.amount}
                    style={{ width: 120 }}
                    onChange={(v) => setPayments((prev) => prev.map((x, idx) => (idx === i ? { ...x, amount: Number(v ?? 0) } : x)))}
                  />
                  <Typography.Link
                    onClick={() => setPayments((prev) => (prev.length <= 1 ? prev : prev.filter((_, idx) => idx !== i)))}
                  >
                    删除
                  </Typography.Link>
                </Space>
              ))}
              <Button size="small" type="dashed" onClick={() => setPayments((prev) => [...prev, { method: 'CASH', amount: 0 }])}>
                + 增加一种收款方式
              </Button>
            </Space>
            <Space size={32}>
              <Statistic title="应收金额" value={totals.receivable} precision={2} prefix="¥" valueStyle={{ fontSize: 22 }} />
              <Statistic
                title="登记收款"
                value={payments.reduce((s, p) => s + (p.amount || 0), 0)}
                precision={2}
                prefix="¥"
                valueStyle={{ fontSize: 22 }}
              />
            </Space>
          </Space>
          <Alert
            type="info"
            showIcon
            message="确认登记后立即扣减库存。重复点击或网络重试不会产生第二张单据；收款金额为人工登记结果，系统会单独标注，不代表已核实用支付渠道到账。"
          />
        </Space>
      </Modal>

      {/* 详情 */}
      <Drawer title={`销售单详情 · ${detail?.order?.order_no ?? ''}`} width={820} open={detailOpen} onClose={() => setDetailOpen(false)}>
        {detail && (
          <Space direction="vertical" style={{ width: '100%' }} size={12}>
            <Descriptions size="small" column={2} bordered>
              <Descriptions.Item label="状态">
                {detail.order.status === 'VOID' ? <Tag color="red">已撤销</Tag> : <Tag color="green">已确认</Tag>}
              </Descriptions.Item>
              <Descriptions.Item label="时间">{dateText(detail.order.sold_at)}</Descriptions.Item>
              <Descriptions.Item label="原价合计">{money(detail.order.subtotal_cents)}</Descriptions.Item>
              <Descriptions.Item label="优惠">{money(detail.order.discount_cents)}</Descriptions.Item>
              <Descriptions.Item label="应收">{money(detail.order.receivable_cents)}</Descriptions.Item>
              <Descriptions.Item label="退货冲回">{money(detail.order.returned_amount_cents)}</Descriptions.Item>
              <Descriptions.Item label="销售成本">
                {can('dashboard.profit') ? money(detail.order.cost_cents - detail.order.returned_cost_cents) : '（无权限查看）'}
              </Descriptions.Item>
              <Descriptions.Item label="操作人">{detail.order.created_by_name ?? '—'}</Descriptions.Item>
              {detail.order.void_reason && <Descriptions.Item label="撤销原因" span={2}>{detail.order.void_reason}</Descriptions.Item>}
            </Descriptions>

            <div>
              <div style={{ fontWeight: 600, marginBottom: 6 }}>销售明细</div>
              <Table
                size="small"
                rowKey="id"
                pagination={false}
                dataSource={detail.items}
                scroll={{ x: 800 }}
                columns={[
                  { title: '商品', dataIndex: 'product_name' },
                  { title: '数量', key: 'q', align: 'right', render: (_: unknown, r: any) => `${qty(r.qty_base, r.price_unit)} ${unitLabel(r.price_unit)}` },
                  { title: '单价', key: 'p', align: 'right', render: (_: unknown, r: any) => `${money(r.unit_price_cents)}/${unitLabel(r.price_unit)}` },
                  { title: '金额', dataIndex: 'amount_cents', align: 'right', render: (v: number) => money(v) },
                  { title: '已退数量', key: 'rq', align: 'right', render: (_: unknown, r: any) => `${qty(r.returned_qty_base, r.price_unit)} ${unitLabel(r.price_unit)}` },
                  { title: '剩余可退', key: 'rem', align: 'right', render: (_: unknown, r: any) => `${qty(r.qty_base - r.returned_qty_base, r.price_unit)} ${unitLabel(r.price_unit)}` },
                ]}
              />
            </div>

            <div>
              <div style={{ fontWeight: 600, marginBottom: 6 }}>收款登记</div>
              <Table
                size="small"
                rowKey="id"
                pagination={false}
                dataSource={detail.payments}
                columns={[
                  { title: '方式', dataIndex: 'method', render: (v: string) => PAYMENTS.find((p) => p.value === v)?.label ?? v },
                  { title: '金额', dataIndex: 'amount_cents', align: 'right', render: (v: number) => money(v) },
                  { title: '登记时间', dataIndex: 'paid_at', render: (v: string) => dateText(v) },
                ]}
              />
            </div>

            <div>
              <Space style={{ width: '100%', justifyContent: 'space-between' }}>
                <span style={{ fontWeight: 600 }}>退货 / 退款记录</span>
                <Space>
                  {detail.order.status !== 'VOID' && can('sale.return') && (
                    <Button
                      size="small"
                      onClick={() => {
                        returnIdem.current = newIdemKey();
                        returnForm.resetFields();
                        returnForm.setFieldsValue({ type: 'RESALABLE', unit: detail.items?.[0]?.price_unit, amount: 0 });
                        setReturnOpen(true);
                      }}
                    >
                      登记退货
                    </Button>
                  )}
                  {detail.order.status !== 'VOID' && can('refund.create') && (
                    <Button
                      size="small"
                      onClick={() => {
                        refundIdem.current = newIdemKey();
                        refundForm.resetFields();
                        refundForm.setFieldsValue({ method: 'CASH' });
                        setRefundOpen(true);
                      }}
                    >
                      登记退款
                    </Button>
                  )}
                  {detail.order.status !== 'VOID' && can('sale.void') && (
                    <Popconfirm
                      title="撤销销售单"
                      description={<Input placeholder="撤销原因，例如 录错商品" onChange={(e) => { (window as any).__saleVoidReason = e.target.value; }} />}
                      onConfirm={async () => {
                        await tradeApi.voidSale(detail.order.id, (window as any).__saleVoidReason || '未填写');
                        message.success('销售单已撤销，库存已冲正');
                        setDetail(await tradeApi.sale(detail.order.id));
                        load();
                      }}
                    >
                      <Button size="small" danger>
                        撤销单据
                      </Button>
                    </Popconfirm>
                  )}
                </Space>
              </Space>
              <Table
                size="small"
                style={{ marginTop: 8 }}
                rowKey="id"
                pagination={false}
                dataSource={detail.returns}
                locale={{ emptyText: '暂无退货记录' }}
                columns={[
                  { title: '退货单号', dataIndex: 'return_no' },
                  { title: '商品', dataIndex: 'product_name' },
                  { title: '类型', dataIndex: 'type', render: (v: string) => ({ RESALABLE: '可再次销售', SCRAP: '不可再次销售', REFUND_ONLY: '仅退款未退货' }[v] ?? v) },
                  { title: '数量', key: 'q', align: 'right', render: (_: unknown, r: any) => `${qty(r.qty_base, r.trade_unit)} ${unitLabel(r.trade_unit)}` },
                  { title: '冲回货款', dataIndex: 'amount_cents', align: 'right', render: (v: number) => money(v) },
                  { title: '原因', dataIndex: 'reason', render: (v) => v || '—' },
                ]}
              />
              <Table
                size="small"
                style={{ marginTop: 8 }}
                rowKey="id"
                pagination={false}
                dataSource={detail.refunds}
                locale={{ emptyText: '暂无退款记录' }}
                columns={[
                  { title: '退款单号', dataIndex: 'refund_no' },
                  { title: '金额', dataIndex: 'amount_cents', align: 'right', render: (v: number) => money(v) },
                  { title: '方式', dataIndex: 'method', render: (v: string) => PAYMENTS.find((p) => p.value === v)?.label ?? v },
                  { title: '原因', dataIndex: 'reason', render: (v) => v || '—' },
                ]}
              />
            </div>
          </Space>
        )}
      </Drawer>

      <Modal title="登记退货" open={returnOpen} onCancel={() => setReturnOpen(false)} onOk={submitReturn} confirmLoading={submitting} destroyOnHidden>
        <Form form={returnForm} layout="vertical" requiredMark>
          <Form.Item label="退货明细" name="saleItemId" rules={[{ required: true, message: '请选择退货的商品明细' }]}>
            <Select
              options={(detail?.items ?? []).map((it: any) => ({
                value: it.id,
                label: `${it.product_name} · 可退 ${qty(it.qty_base - it.returned_qty_base, it.price_unit)} ${unitLabel(it.price_unit)}`,
              }))}
            />
          </Form.Item>
          <Form.Item label="处置方式" name="type" rules={[{ required: true }]}>
            <Radio.Group
              optionType="button"
              options={[
                { value: 'RESALABLE', label: '可再次销售（退货入库）' },
                { value: 'SCRAP', label: '不可再次销售（退货报废）' },
                { value: 'REFUND_ONLY', label: '仅退款未退货' },
              ]}
            />
          </Form.Item>
          {returnType !== 'REFUND_ONLY' && (
            <Space>
              <Form.Item label="退回数量" name="qty" rules={[{ required: true, message: '请输入退回数量' }]}>
                <InputNumber min={0} step={0.5} precision={3} style={{ width: 140 }} />
              </Form.Item>
              <Form.Item label="单位" name="unit">
                <Select style={{ width: 100 }} options={[{ value: 'JIN', label: '斤' }, { value: 'KG', label: '公斤' }, { value: 'PCS', label: '件' }]} />
              </Form.Item>
            </Space>
          )}
          <Form.Item label="冲回货款（元）" name="amount" rules={[{ required: true, message: '请输入冲回货款' }]} extra="不能超过该明细剩余可退金额">
            <InputNumber min={0} step={1} precision={2} style={{ width: 160 }} />
          </Form.Item>
          {returnType === 'SCRAP' && (
            <Form.Item label="报废原因" name="reasonCode" initialValue="ROT">
              <Select options={[
                { value: 'ROT', label: '腐坏' },
                { value: 'DEHYDRATION', label: '失水' },
                { value: 'TASTE', label: '试吃' },
                { value: 'TRANSPORT', label: '运输损伤' },
                { value: 'OTHER', label: '其他' },
              ]} />
            </Form.Item>
          )}
          <Form.Item label="说明" name="reason">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal title="登记退款" open={refundOpen} onCancel={() => setRefundOpen(false)} onOk={submitRefund} confirmLoading={submitting} destroyOnHidden>
        <Form form={refundForm} layout="vertical" requiredMark>
          <Form.Item label="退款金额（元）" name="amount" rules={[{ required: true, message: '请输入退款金额' }]}>
            <InputNumber min={0} step={1} precision={2} style={{ width: 160 }} />
          </Form.Item>
          <Form.Item label="退款方式" name="method" rules={[{ required: true }]}>
            <Select options={PAYMENTS} />
          </Form.Item>
          <Form.Item label="关联退货记录" name="saleReturnId">
            <Select
              allowClear
              placeholder="可不选"
              options={(detail?.returns ?? []).map((r: any) => ({ value: r.id, label: `${r.return_no} · ¥${(r.amount_cents / 100).toFixed(2)}` }))}
            />
          </Form.Item>
          <Form.Item label="原因" name="reason">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}

function blankLine(key: number): SaleLine {
  return { key, qty: 0, unit: 'JIN', price: 0, discount: 0 };
}
