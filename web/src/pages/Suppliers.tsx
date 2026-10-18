import { useEffect, useState } from 'react';
import { App, Button, Card, Form, Input, Modal, Popconfirm, Space, Table, Typography } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { catalogApi } from '../api';
import { useAuth } from '../store/auth';

export default function Suppliers() {
  const { can } = useAuth();
  const { message } = App.useApp();
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<any | null>(null);
  const [form] = Form.useForm();

  const load = async () => {
    setLoading(true);
    try {
      setRows(await catalogApi.suppliers(keyword));
    } catch (err) {
      message.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = async () => {
    const values = await form.validateFields();
    try {
      if (editing) await catalogApi.updateSupplier(editing.id, values);
      else await catalogApi.createSupplier(values);
      message.success('已保存');
      setOpen(false);
      load();
    } catch (err) {
      message.error((err as Error).message);
    }
  };

  return (
    <div className="page">
      <h2 className="page-title">供应商</h2>
      <div className="page-sub">维护供应商资料；第一版不涉及账期与返利结算</div>

      <Card size="small" style={{ marginBottom: 12 }}>
        <Space wrap>
          <Input.Search placeholder="名称 / 联系人 / 电话" allowClear style={{ width: 240 }} value={keyword} onChange={(e) => setKeyword(e.target.value)} onSearch={load} />
          {can('supplier.create') && (
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => {
                setEditing(null);
                form.resetFields();
                setOpen(true);
              }}
            >
              新增供应商
            </Button>
          )}
        </Space>
      </Card>

      <Card size="small">
        <Table
          rowKey="id"
          loading={loading}
          dataSource={rows}
          pagination={{ pageSize: 20, showTotal: (t) => `共 ${t} 条` }}
          columns={[
            { title: '名称', dataIndex: 'name', width: 200 },
            { title: '联系人', dataIndex: 'contact', width: 120, render: (v) => v || '—' },
            { title: '电话', dataIndex: 'phone', width: 140, render: (v) => v || '—' },
            { title: '备注', dataIndex: 'note', render: (v) => v || '—' },
            {
              title: '操作',
              key: 'op',
              width: 140,
              render: (_: unknown, r: any) => (
                <Space size={4}>
                  {can('supplier.update') && (
                    <Typography.Link
                      onClick={() => {
                        setEditing(r);
                        form.setFieldsValue({ name: r.name, contact: r.contact, phone: r.phone, note: r.note });
                        setOpen(true);
                      }}
                    >
                      编辑
                    </Typography.Link>
                  )}
                  {can('supplier.update') && (
                    <Popconfirm title="停用后不会出现在新增单据的下拉里，历史采购记录保留。确认停用？" onConfirm={async () => {
                      await catalogApi.archiveSupplier(r.id);
                      message.success('已停用');
                      load();
                    }}>
                      <Typography.Link>停用</Typography.Link>
                    </Popconfirm>
                  )}
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Modal title={editing ? '编辑供应商' : '新增供应商'} open={open} onCancel={() => setOpen(false)} onOk={submit} destroyOnHidden>
        <Form form={form} layout="vertical" requiredMark>
          <Form.Item label="名称" name="name" rules={[{ required: true, message: '请输入供应商名称' }]}>
            <Input />
          </Form.Item>
          <Form.Item label="联系人" name="contact">
            <Input />
          </Form.Item>
          <Form.Item label="电话" name="phone">
            <Input />
          </Form.Item>
          <Form.Item label="备注" name="note">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
