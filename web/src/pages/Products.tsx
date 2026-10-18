import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert,
  App,
  Button,
  Card,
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
  Upload,
} from 'antd';
import { DownloadOutlined, PlusOutlined, UploadOutlined } from '@ant-design/icons';
import { catalogApi, exportUrl, type Query } from '../api';
import { useAuth } from '../store/auth';
import { money, qty, unitLabel } from '../utils/format';

interface ProductForm {
  name: string;
  sku: string;
  barcode?: string;
  categoryId?: string;
  kind: 'WEIGHT' | 'PIECE';
  tradeUnit: 'JIN' | 'KG' | 'PCS';
  allowedUnits: string[];
  retailPrice: number;
  alertQty: number;
  alertUnit: string;
  note?: string;
}

export default function Products() {
  const { can } = useAuth();
  const { message, modal } = App.useApp();
  const [params, setParams] = useSearchParams();
  const [rows, setRows] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState(params.get('keyword') ?? '');
  const [kind, setKind] = useState<string | undefined>();
  const [status, setStatus] = useState<string | undefined>();
  const [categoryId, setCategoryId] = useState<string | undefined>();
  const [categories, setCategories] = useState<any[]>([]);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<any | null>(null);
  const [form] = Form.useForm<ProductForm>();
  const kindValue = Form.useWatch('kind', form);
  const alertRef = useRef<any>(null);

  const [importOpen, setImportOpen] = useState(false);
  const [importResult, setImportResult] = useState<any>(null);
  const [importing, setImporting] = useState(false);

  const query: Query = useMemo(
    () => ({ page, pageSize, keyword, kind, status, categoryId, sort: 'created_at', order: 'desc' }),
    [page, pageSize, keyword, kind, status, categoryId]
  );

  const load = async () => {
    setLoading(true);
    try {
      const res = await catalogApi.products(query);
      setRows(res.rows);
      setTotal(res.total);
    } catch (err) {
      message.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    catalogApi.categories().then(setCategories).catch(() => setCategories([]));
  }, []);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const openCreate = () => {
    setEditing(null);
    form.setFieldsValue({
      kind: 'WEIGHT',
      tradeUnit: 'JIN',
      allowedUnits: ['JIN', 'KG'],
      retailPrice: 0,
      alertQty: 0,
      alertUnit: 'JIN',
    } as ProductForm);
    setOpen(true);
    setTimeout(() => alertRef.current?.focus(), 100);
  };

  const openEdit = (row: any) => {
    setEditing(row);
    form.setFieldsValue({
      name: row.name,
      sku: row.sku,
      barcode: row.barcode ?? undefined,
      categoryId: row.category_id ?? undefined,
      kind: row.kind,
      tradeUnit: row.trade_unit,
      allowedUnits: JSON.parse(row.allowed_units || '[]'),
      retailPrice: row.retail_price_cents / 100,
      alertQty: Number(qty(row.alert_qty_base, row.trade_unit)),
      alertUnit: row.trade_unit,
      note: row.note ?? undefined,
    } as ProductForm);
    setOpen(true);
  };

  const submit = async () => {
    const values = await form.validateFields();
    try {
      if (editing) {
        await catalogApi.updateProduct(editing.id, values);
        message.success('商品已更新');
      } else {
        await catalogApi.createProduct(values);
        message.success('商品已创建');
      }
      setOpen(false);
      load();
    } catch (err) {
      message.error((err as Error).message);
    }
  };

  const toggleStatus = async (row: any) => {
    try {
      const next = row.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
      await catalogApi.setProductStatus(row.id, next);
      message.success(next === 'INACTIVE' ? '已停用（历史单据关联保留）' : '已启用');
      load();
    } catch (err) {
      message.error((err as Error).message);
    }
  };

  const doImport = async (file: File) => {
    setImporting(true);
    try {
      const content = await file.text();
      const res = await catalogApi.importProducts({ fileName: file.name, content });
      setImportResult(res);
      load();
    } catch (err) {
      const e = err as Error & { details?: any };
      if (e.details) setImportResult({ status: 'FAILED', errors: e.details });
      modal.error({ title: '导入未执行', content: e.message });
    } finally {
      setImporting(false);
    }
  };

  const weightUnits = [
    { value: 'JIN', label: '斤' },
    { value: 'KG', label: '公斤' },
  ];

  return (
    <div className="page">
      <h2 className="page-title">商品</h2>
      <div className="page-sub">维护商品档案；已有业务记录的商品建议停用而不是删除，历史关联会保留</div>

      <Card size="small" style={{ marginBottom: 12 }}>
        <Space wrap>
          <Input.Search
            placeholder="名称 / 编号 / 条码"
            allowClear
            style={{ width: 240 }}
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            onSearch={() => {
              setPage(1);
              load();
            }}
          />
          <Select
            allowClear
            placeholder="分类"
            style={{ width: 140 }}
            value={categoryId}
            onChange={(v) => {
              setCategoryId(v);
              setPage(1);
            }}
            options={categories.map((c) => ({ value: c.id, label: c.name }))}
          />
          <Select
            allowClear
            placeholder="类型"
            style={{ width: 120 }}
            value={kind}
            onChange={(v) => {
              setKind(v);
              setPage(1);
            }}
            options={[
              { value: 'WEIGHT', label: '称重' },
              { value: 'PIECE', label: '计件' },
            ]}
          />
          <Select
            allowClear
            placeholder="状态"
            style={{ width: 120 }}
            value={status}
            onChange={(v) => {
              setStatus(v);
              setPage(1);
            }}
            options={[
              { value: 'ACTIVE', label: '启用' },
              { value: 'INACTIVE', label: '停用' },
            ]}
          />
          <Button onClick={load}>刷新</Button>
          {can('product.create') && (
            <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
              新增商品
            </Button>
          )}
          {can('product.import') && (
            <Button icon={<UploadOutlined />} onClick={() => setImportOpen(true)}>
              导入
            </Button>
          )}
          {can('product.export') && (
            <Space>
              <Button icon={<DownloadOutlined />} href={exportUrl.products(query)} target="_blank">
                导出商品
              </Button>
              <Button href={exportUrl.productTemplate()} target="_blank">
                下载导入模板
              </Button>
            </Space>
          )}
        </Space>
      </Card>

      <Card size="small">
        <Table
          rowKey="id"
          loading={loading}
          dataSource={rows}
          scroll={{ x: 1200 }}
          pagination={{
            current: page,
            pageSize,
            total,
            showSizeChanger: true,
            showTotal: (t) => `共 ${t} 条`,
            onChange: (p, ps) => {
              setPage(p);
              setPageSize(ps);
            },
          }}
          columns={[
            { title: '内部编号', dataIndex: 'sku', width: 110 },
            { title: '商品名称', dataIndex: 'name', width: 160 },
            { title: '条码', dataIndex: 'barcode', width: 130, render: (v) => v || '—' },
            { title: '分类', dataIndex: 'category_name', width: 100, render: (v) => v || '—' },
            {
              title: '类型',
              dataIndex: 'kind',
              width: 80,
              render: (v) => (v === 'WEIGHT' ? '称重' : '计件'),
            },
            {
              title: '计价单位',
              dataIndex: 'trade_unit',
              width: 90,
              render: (v) => unitLabel(v),
            },
            {
              title: '零售价',
              dataIndex: 'retail_price_cents',
              width: 110,
              align: 'right',
              render: (v: number, r: any) => `${money(v)} /${unitLabel(r.trade_unit)}`,
            },
            {
              title: '当前库存',
              key: 'stock',
              width: 120,
              align: 'right',
              render: (_: unknown, r: any) => (
                <span>
                  {qty(r.stock_qty_base ?? 0, r.trade_unit)} {unitLabel(r.trade_unit)}
                </span>
              ),
            },
            {
              title: '预警值',
              key: 'alert',
              width: 110,
              align: 'right',
              render: (_: unknown, r: any) =>
                r.alert_qty_base > 0 ? `${qty(r.alert_qty_base, r.trade_unit)} ${unitLabel(r.trade_unit)}` : '—',
            },
            {
              title: '状态',
              dataIndex: 'status',
              width: 90,
              render: (v) => (v === 'ACTIVE' ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>),
            },
            {
              title: '操作',
              key: 'op',
              width: 150,
              fixed: 'right',
              render: (_: unknown, r: any) => (
                <Space size={4}>
                  {can('product.update') && <Typography.Link onClick={() => openEdit(r)}>编辑</Typography.Link>}
                  {can('product.deactivate') && (
                    <Popconfirm
                      title={r.status === 'ACTIVE' ? '停用后不能再用于新的单据，历史记录保留。确认停用？' : '确认启用该商品？'}
                      onConfirm={() => toggleStatus(r)}
                    >
                      <Typography.Link>{r.status === 'ACTIVE' ? '停用' : '启用'}</Typography.Link>
                    </Popconfirm>
                  )}
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Drawer
        title={editing ? `编辑商品 · ${editing.name}` : '新增商品'}
        width={520}
        open={open}
        onClose={() => setOpen(false)}
        destroyOnHidden
        extra={
          <Space>
            <Button onClick={() => setOpen(false)}>取消</Button>
            <Button type="primary" onClick={submit}>
              保存
            </Button>
          </Space>
        }
      >
        <Form form={form} layout="vertical" requiredMark>
          <Form.Item label="商品名称" name="name" rules={[{ required: true, message: '请输入商品名称' }]}>
            <Input placeholder="例如 红富士苹果" ref={alertRef} />
          </Form.Item>
          <Form.Item label="内部编号" name="sku" rules={[{ required: true, message: '请输入内部编号' }]} extra="商户内唯一，停用商品的历史关联会保留">
            <Input placeholder="例如 F001" disabled={!!editing} />
          </Form.Item>
          <Form.Item label="条码（可选）" name="barcode">
            <Input placeholder="扫码枪使用的条码" />
          </Form.Item>
          <Form.Item label="分类" name="categoryId">
            <Select allowClear placeholder="选择分类" options={categories.map((c) => ({ value: c.id, label: c.name }))} />
          </Form.Item>
          <Form.Item label="商品类型" name="kind" rules={[{ required: true }]}>
            <Select
              options={[
                { value: 'WEIGHT', label: '称重商品' },
                { value: 'PIECE', label: '计件商品' },
              ]}
              onChange={(v) => {
                const units = v === 'WEIGHT' ? ['JIN', 'KG'] : ['PCS'];
                form.setFieldsValue({ allowedUnits: units, tradeUnit: v === 'WEIGHT' ? 'JIN' : 'PCS', alertUnit: v === 'WEIGHT' ? 'JIN' : 'PCS' });
              }}
            />
          </Form.Item>
          <Form.Item label="允许使用的交易单位" name="allowedUnits" rules={[{ required: true, message: '至少选择一个单位' }]}>
            <Select
              mode="multiple"
              options={kindValue === 'PIECE' ? [{ value: 'PCS', label: '件' }] : weightUnits}
            />
          </Form.Item>
          <Form.Item label="计价单位（零售价单位）" name="tradeUnit" rules={[{ required: true }]}>
            <Select options={kindValue === 'PIECE' ? [{ value: 'PCS', label: '件' }] : weightUnits} />
          </Form.Item>
          <Form.Item label="零售价（元 / 计价单位）" name="retailPrice" rules={[{ required: true, message: '请输入零售价' }]}>
            <InputNumber min={0} step={0.1} precision={2} style={{ width: '100%' }} />
          </Form.Item>
          <Space size={8} align="start">
            <Form.Item label="库存预警值" name="alertQty">
              <InputNumber min={0} step={1} style={{ width: 160 }} />
            </Form.Item>
            <Form.Item label="预警单位" name="alertUnit">
              <Select style={{ width: 120 }} options={kindValue === 'PIECE' ? [{ value: 'PCS', label: '件' }] : weightUnits} />
            </Form.Item>
          </Space>
          <Form.Item label="备注" name="note">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Drawer>

      <Modal
        title="导入商品"
        open={importOpen}
        onCancel={() => {
          setImportOpen(false);
          setImportResult(null);
        }}
        footer={null}
        width={640}
        destroyOnHidden
      >
        <Space direction="vertical" style={{ width: '100%' }} size={12}>
          <Alert
            type="info"
            showIcon
            message="导入前会逐行校验格式、单位与必填字段。任一行有错则整份文件都不会写入，不会产生部分数据；相同内容的文件不会重复导入成功。"
          />
          <Upload beforeUpload={(file) => { void doImport(file as File); return false; }} accept=".csv,text/csv" maxCount={1}>
            <Button icon={<UploadOutlined />} loading={importing}>
              选择 CSV 文件
            </Button>
          </Upload>
          <Typography.Link href={exportUrl.productTemplate()} target="_blank">
            下载商品导入模板
          </Typography.Link>
          {importResult && (
            <div>
              <Alert
                type={importResult.status === 'SUCCESS' ? 'success' : 'error'}
                showIcon
                message={
                  importResult.status === 'SUCCESS'
                    ? `导入完成：共 ${importResult.totalRows} 行，成功 ${importResult.successRows} 行`
                    : `导入未执行：共 ${importResult.totalRows} 行，其中 ${importResult.failedRows} 行有问题`
                }
              />
              {importResult.errors?.length > 0 && (
                <Table
                  size="small"
                  style={{ marginTop: 8 }}
                  rowKey={(_, i) => String(i)}
                  pagination={{ pageSize: 8 }}
                  dataSource={importResult.errors}
                  columns={[
                    { title: '行号', dataIndex: 'row', width: 70 },
                    { title: '字段', dataIndex: 'column', width: 100, render: (v) => v || '—' },
                    { title: '内容', dataIndex: 'value', width: 120, render: (v) => v || '—' },
                    { title: '原因', dataIndex: 'message' },
                  ]}
                />
              )}
            </div>
          )}
        </Space>
      </Modal>
    </div>
  );
}
