import { useEffect, useMemo, useState } from 'react';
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
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import { DownloadOutlined, PlusOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { catalogApi, exportUrl, newIdemKey, tradeApi } from '../api';
import { useAuth } from '../store/auth';
import {money, qty, today, unitLabel, dateText, dayText} from '../utils/format';
import ProductSelect from '../components/ProductSelect';

const STATUS_TAG: Record<string, { color: string; text: string }> = {
  DRAFT: { color: 'default', text: '草稿' },
  RECEIVED: { color: 'green', text: '已收货' },
  VOID: { color: 'red', text: '已撤销' },
};

interface ItemRow {
  key: number;
  productId?: string;
  product?: any;
  qty: number;
  unit: string;
  price: number;
  basketCount?: number | null;
  note?: string;
}

export default function Purchases() {
  const { can } = useAuth();
  const { message, modal } = App.useApp();
  const [rows, setRows] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [status, setStatus] = useState<string | undefined>();
  const [supplierId, setSupplierId] = useState<string | undefined>();
  const [dateRange, setDateRange] = useState<[string, string] | undefined>();
  const [suppliers, setSuppliers] = useState<any[]>([]);

  const [createOpen, setCreateOpen] = useState(false);
  const [receiveOpen, setReceiveOpen] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detail, setDetail] = useState<any>(null);
  const [current, setCurrent] = useState<any>(null);
  const [submitting, setSubmitting] = useState(false);
  const [form] = Form.useForm();
  const [items, setItems] = useState<ItemRow[]>([blankRow(0)]);

  const query = useMemo(
    () => ({ page, pageSize, keyword, status, supplierId, from: dateRange?.[0], to: dateRange?.[1] }),
    [page, pageSize, keyword, status, supplierId, dateRange]
  );

  const load = async () => {
    setLoading(true);
    try {
      const res = await tradeApi.purchases(query);
      setRows(res.rows);
      setTotal(res.total);
    } catch (err) {
      message.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    catalogApi.suppliers().then(setSuppliers).catch(() => undefined);
  }, []);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const openCreate = () => {
    setItems([blankRow(0)]);
    form.setFieldsValue({ orderDate: dayjs(), supplierId: undefined, note: undefined });
    setCreateOpen(true);
  };

  const openReceive = async (row: any) => {
    const d = await tradeApi.purchase(row.id);
    setCurrent(d);
    const list: ItemRow[] = (d.items ?? []).map((it: any, i: number) => ({
      key: i,
      productId: it.product_id,
      product: it,
      qty: Number(qty(it.qty_received_base || it.qty_ordered_base, it.trade_unit)),
      unit: it.trade_unit,
      price: it.unit_price_cents / 100,
      basketCount: it.basket_count,
      note: it.note,
    }));
    setItems(list.length ? list : [blankRow(0)]);
    form.setFieldsValue({ receivedAt: dayjs() });
    setReceiveOpen(true);
  };

  const submitCreate = async () => {
    const values = await form.validateFields();
    const valid = items.filter((i) => i.productId && i.qty > 0);
    if (valid.length === 0) {
      message.error('请至少添加一行商品和采购数量');
      return;
    }
    setSubmitting(true);
    try {
      await tradeApi.createPurchase({
        supplierId: values.supplierId ?? null,
        orderDate: values.orderDate.format('YYYY-MM-DD'),
        note: values.note,
        items: valid.map((i) => ({
          productId: i.productId,
          qtyOrdered: i.qty,
          qtyReceived: i.qty,
          unit: i.unit,
          price: i.price,
          basketCount: i.basketCount ?? null,
          note: i.note,
        })),
      });
      message.success('采购草稿已创建，确认收货后才会入库');
      setCreateOpen(false);
      load();
    } catch (err) {
      message.error((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const submitReceive = async () => {
    const values = await form.validateFields();
    const valid = items.filter((i) => i.productId && i.qty > 0);
    if (valid.length === 0) {
      message.error('请填写实际收货数量');
      return;
    }
    const totalAmount = valid.reduce((s, i) => s + i.price * i.qty, 0);
    modal.confirm({
      title: '确认收货入库',
      content: `将按实际收货数量入库，合计金额约 ¥${totalAmount.toFixed(2)}。入库后库存与成本立即生效，确认继续？`,
      okText: '确认入库',
      cancelText: '再检查一下',
      onOk: async () => {
        setSubmitting(true);
        try {
          await tradeApi.receivePurchase(current.order.id, {
            receivedAt: values.receivedAt.format('YYYY-MM-DD'),
            items: valid.map((i) => ({
              productId: i.productId,
              qtyReceived: i.qty,
              unit: i.unit,
              price: i.price,
              basketCount: i.basketCount ?? null,
              note: i.note,
            })),
          });
          message.success('收货入库完成');
          setReceiveOpen(false);
          load();
        } catch (err) {
          message.error((err as Error).message);
        } finally {
          setSubmitting(false);
        }
      },
    });
  };

  const voidOrder = async (row: any, reason: string) => {
    try {
      await tradeApi.voidPurchase(row.id, reason);
      message.success('已撤销');
      load();
    } catch (err) {
      message.error((err as Error).message);
    }
  };

  const showDetail = async (row: any) => {
    const d = await tradeApi.purchase(row.id);
    setDetail(d);
    setDetailOpen(true);
  };

  const itemColumns = (mode: 'create' | 'receive') => [
    {
      title: '商品',
      dataIndex: 'productId',
      width: 260,
      render: (_: unknown, r: ItemRow) => (
        <ProductSelect
          value={r.productId}
          style={{ width: '100%' }}
          onChange={(v, p) =>
            setItems((prev) =>
              prev.map((x) =>
                x.key === r.key
                  ? { ...x, productId: v, product: p, unit: p?.trade_unit ?? x.unit }
                  : x
              )
            )
          }
        />
      ),
    },
    {
      title: mode === 'receive' ? '实际收货数量' : '采购数量',
      dataIndex: 'qty',
      width: 150,
      render: (_: unknown, r: ItemRow) => (
        <InputNumber
          min={0}
          step={r.unit === 'PCS' ? 1 : 0.5}
          precision={r.unit === 'PCS' ? 0 : 3}
          value={r.qty}
          style={{ width: 110 }}
          onChange={(v) => setItems((prev) => prev.map((x) => (x.key === r.key ? { ...x, qty: Number(v ?? 0) } : x)))}
        />
      ),
    },
    {
      title: '单位',
      dataIndex: 'unit',
      width: 110,
      render: (_: unknown, r: ItemRow) => (
        <Select
          value={r.unit}
          style={{ width: 90 }}
          options={unitOptions(r.product?.kind ?? 'WEIGHT')}
          onChange={(v) => setItems((prev) => prev.map((x) => (x.key === r.key ? { ...x, unit: v } : x)))}
        />
      ),
    },
    {
      title: '采购单价（元 / 单位）',
      dataIndex: 'price',
      width: 160,
      render: (_: unknown, r: ItemRow) => (
        <InputNumber
          min={0}
          step={0.1}
          precision={2}
          value={r.price}
          style={{ width: 110 }}
          onChange={(v) => setItems((prev) => prev.map((x) => (x.key === r.key ? { ...x, price: Number(v ?? 0) } : x)))}
        />
      ),
    },
    {
      title: '筐数',
      dataIndex: 'basketCount',
      width: 110,
      render: (_: unknown, r: ItemRow) => (
        <InputNumber
          min={0}
          precision={0}
          placeholder="可选"
          value={r.basketCount ?? undefined}
          style={{ width: 90 }}
          onChange={(v) => setItems((prev) => prev.map((x) => (x.key === r.key ? { ...x, basketCount: v ?? null } : x)))}
        />
      ),
    },
    {
      title: '金额',
      key: 'amount',
      width: 100,
      align: 'right' as const,
      render: (_: unknown, r: ItemRow) => <span className="num">¥{(r.price * r.qty).toFixed(2)}</span>,
    },
    {
      title: '',
      key: 'op',
      width: 60,
      render: (_: unknown, r: ItemRow) => (
        <Typography.Link
          disabled={items.length <= 1}
          onClick={() => setItems((prev) => prev.filter((x) => x.key !== r.key))}
        >
          删除
        </Typography.Link>
      ),
    },
  ];

  return (
    <div className="page">
      <h2 className="page-title">采购</h2>
      <div className="page-sub">
        草稿不影响库存与统计；按「实际收货数量」入库。按筐采购时请填实际净重，系统不使用固定筐重换算。
      </div>

      <Card size="small" style={{ marginBottom: 12 }}>
        <Space wrap>
          <Input.Search placeholder="单号 / 供应商 / 商品" allowClear style={{ width: 220 }} value={keyword} onChange={(e) => setKeyword(e.target.value)} onSearch={() => { setPage(1); load(); }} />
          <Select allowClear placeholder="供应商" style={{ width: 160 }} value={supplierId} onChange={(v) => { setSupplierId(v); setPage(1); }} options={suppliers.map((s) => ({ value: s.id, label: s.name }))} />
          <Select allowClear placeholder="状态" style={{ width: 120 }} value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={[
            { value: 'DRAFT', label: '草稿' },
            { value: 'RECEIVED', label: '已收货' },
            { value: 'VOID', label: '已撤销' },
          ]} />
          <DatePicker.RangePicker
            value={dateRange ? [dayjs(dateRange[0]), dayjs(dateRange[1])] : undefined}
            onChange={(d) => {
              setDateRange(d?.[0] && d?.[1] ? [d[0].format('YYYY-MM-DD'), d[1].format('YYYY-MM-DD')] : undefined);
              setPage(1);
            }}
          />
          {can('purchase.create') && <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>新建采购单</Button>}
          {can('product.export') && <Button icon={<DownloadOutlined />} href={exportUrl.purchases(query)} target="_blank">导出</Button>}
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
            { title: '采购单号', dataIndex: 'order_no', width: 170 },
            { title: '采购日期', dataIndex: 'order_date', width: 110 },
            { title: '供应商', width: 160, render: (_: unknown, r: any) => r.supplier_name_real ?? r.supplier_name ?? '—' },
            {
              title: '状态',
              dataIndex: 'status',
              width: 90,
              render: (v: string) => <Tag color={STATUS_TAG[v]?.color}>{STATUS_TAG[v]?.text ?? v}</Tag>,
            },
            { title: '品项', dataIndex: 'item_count', width: 70, align: 'right' },
            { title: '入库金额', dataIndex: 'total_amount_cents', width: 120, align: 'right', render: (v: number) => money(v) },
            { title: '创建人', dataIndex: 'created_by_name', width: 100, render: (v) => v || '—' },
            {
              title: '操作',
              key: 'op',
              width: 210,
              fixed: 'right' as const,
              render: (_: unknown, r: any) => (
                <Space size={4}>
                  <Typography.Link onClick={() => showDetail(r)}>详情</Typography.Link>
                  {r.status === 'DRAFT' && can('purchase.receive') && (
                    <Typography.Link onClick={() => openReceive(r)}>收货入库</Typography.Link>
                  )}
                  {r.status !== 'VOID' && can('purchase.void') && (
                    <Popconfirm
                      title="撤销原因"
                      description={
                        <Input
                          placeholder="例如 供应商未送货"
                          onChange={(e) => {
                            (window as any).__voidReason = e.target.value;
                          }}
                        />
                      }
                      onConfirm={() => voidOrder(r, (window as any).__voidReason || '未填写')}
                    >
                      <Typography.Link>撤销</Typography.Link>
                    </Popconfirm>
                  )}
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        title="新建采购单（草稿）"
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={submitCreate}
        okText="保存草稿"
        confirmLoading={submitting}
        width={1100}
        destroyOnHidden
      >
        <Form form={form} layout="inline" style={{ marginBottom: 12, rowGap: 8 }}>
          <Form.Item label="供应商" name="supplierId">
            <Select allowClear style={{ width: 180 }} placeholder="可留空" options={suppliers.map((s) => ({ value: s.id, label: s.name }))} />
          </Form.Item>
          <Form.Item label="采购日期" name="orderDate" rules={[{ required: true, message: '请选择日期' }]}>
            <DatePicker style={{ width: 150 }} />
          </Form.Item>
          <Form.Item label="备注" name="note">
            <Input style={{ width: 240 }} placeholder="选填" />
          </Form.Item>
        </Form>
        <ItemTable items={items} setItems={setItems} columns={itemColumns('create')} />
      </Modal>

      <Modal
        title={`确认收货入库 · ${current?.order?.order_no ?? ''}`}
        open={receiveOpen}
        onCancel={() => setReceiveOpen(false)}
        onOk={submitReceive}
        okText="核对并入库"
        confirmLoading={submitting}
        width={1100}
        destroyOnHidden
      >
        <Alert type="warning" showIcon style={{ marginBottom: 12 }} message="请填写「实际收货数量」和「采购单价」。每筐重量可能不同，系统按实际净重入库，不做固定筐重换算。" />
        <Form form={form} layout="inline" style={{ marginBottom: 12 }}>
          <Form.Item label="入库日期" name="receivedAt" rules={[{ required: true, message: '请选择入库日期' }]}>
            <DatePicker style={{ width: 160 }} />
          </Form.Item>
        </Form>
        <ItemTable items={items} setItems={setItems} columns={itemColumns('receive')} />
      </Modal>

      <Drawer
        title={`采购单详情 · ${detail?.order?.order_no ?? ''}`}
        width={760}
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
      >
        {detail && (
          <Space direction="vertical" style={{ width: '100%' }} size={12}>
            <Descriptions size="small" column={2} bordered>
              <Descriptions.Item label="状态">
                <Tag color={STATUS_TAG[detail.order.status]?.color}>{STATUS_TAG[detail.order.status]?.text}</Tag>
              </Descriptions.Item>
              <Descriptions.Item label="供应商">{detail.order.supplier_name_real ?? detail.order.supplier_name ?? '—'}</Descriptions.Item>
              <Descriptions.Item label="采购日期">{detail.order.order_date}</Descriptions.Item>
              <Descriptions.Item label="入库时间">{detail.order.received_at ? dateText(detail.order.received_at) : '—'}</Descriptions.Item>
              <Descriptions.Item label="入库金额">{money(detail.order.total_amount_cents)}</Descriptions.Item>
              <Descriptions.Item label="创建人">{detail.order.created_by_name ?? '—'}</Descriptions.Item>
              {detail.order.void_reason && <Descriptions.Item label="撤销原因" span={2}>{detail.order.void_reason}</Descriptions.Item>}
              {detail.order.note && <Descriptions.Item label="备注" span={2}>{detail.order.note}</Descriptions.Item>}
            </Descriptions>
            <div>
              <div style={{ fontWeight: 600, marginBottom: 6 }}>明细</div>
              <Table
                size="small"
                rowKey="id"
                pagination={false}
                dataSource={detail.items}
                scroll={{ x: 700 }}
                columns={[
                  { title: '商品', dataIndex: 'product_name' },
                  { title: '采购数量', key: 'o', align: 'right', render: (_: unknown, r: any) => `${qty(r.qty_ordered_base, r.trade_unit)} ${unitLabel(r.trade_unit)}` },
                  { title: '实际收货', key: 'r', align: 'right', render: (_: unknown, r: any) => `${qty(r.qty_received_base, r.trade_unit)} ${unitLabel(r.trade_unit)}` },
                  { title: '单价', key: 'p', align: 'right', render: (_: unknown, r: any) => `${money(r.unit_price_cents)}/${unitLabel(r.price_unit)}` },
                  { title: '金额', dataIndex: 'amount_cents', align: 'right', render: (v: number) => money(v) },
                  { title: '筐数', dataIndex: 'basket_count', align: 'right', render: (v) => v ?? '—' },
                ]}
              />
            </div>
            <div>
              <div style={{ fontWeight: 600, marginBottom: 6 }}>到货批次</div>
              <Table
                size="small"
                rowKey="id"
                pagination={false}
                dataSource={detail.batches}
                columns={[
                  { title: '批次号', dataIndex: 'batch_no' },
                  { title: '到货时间', dataIndex: 'received_at', render: (v: string) => dateText(v) },
                  { title: '入库量', dataIndex: 'initial_qty_base', align: 'right' },
                  { title: '剩余量', dataIndex: 'remaining_qty_base', align: 'right' },
                ]}
              />
            </div>
          </Space>
        )}
      </Drawer>
    </div>
  );
}

function blankRow(key: number): ItemRow {
  return { key, qty: 0, unit: 'JIN', price: 0, basketCount: null };
}

function unitOptions(kind: string) {
  return kind === 'PIECE'
    ? [{ value: 'PCS', label: '件' }]
    : [
        { value: 'JIN', label: '斤' },
        { value: 'KG', label: '公斤' },
      ];
}

function ItemTable({
  items,
  setItems,
  columns,
}: {
  items: ItemRow[];
  setItems: (fn: (prev: ItemRow[]) => ItemRow[]) => void;
  columns: any[];
}) {
  return (
    <>
      <Table
        size="small"
        rowKey="key"
        dataSource={items}
        pagination={false}
        scroll={{ x: 1000 }}
        columns={columns}
      />
      <Button
        type="dashed"
        block
        style={{ marginTop: 8 }}
        onClick={() => setItems((prev) => [...prev, blankRow(Math.max(...prev.map((p) => p.key)) + 1)])}
      >
        + 添加一行商品
      </Button>
    </>
  );
}
