import { useEffect, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Card,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
  Upload,
} from 'antd';
import { PlusOutlined, UploadOutlined } from '@ant-design/icons';
import { authApi, catalogApi, exportUrl, settingsApi, staffApi } from '../api';
import { ROLE_LABEL, useAuth } from '../store/auth';
import { dateText } from '../utils/format';

export default function Staff() {
  const { user, can } = useAuth();
  const [tab, setTab] = useState('staff');
  return (
    <div className="page">
      <h2 className="page-title">员工与设置</h2>
      <div className="page-sub">账号、角色权限、商户信息与数据导入导出</div>
      <Card size="small">
        <Tabs
          activeKey={tab}
          onChange={setTab}
          items={[
            ...(can('staff.view') ? [{ key: 'staff', label: '员工账号', children: <StaffList /> }] : []),
            { key: 'perm', label: '权限说明', children: <PermissionMatrix /> },
            ...(can('settings.manage') ? [{ key: 'settings', label: '商户设置', children: <MerchantSettings /> }] : []),
            ...(can('product.import') ? [{ key: 'import', label: '数据导入导出', children: <ImportPanel /> }] : []),
            { key: 'pwd', label: '修改我的密码', children: <ChangePassword /> },
          ]}
        />
      </Card>
      {user && (
        <div style={{ marginTop: 8, color: '#8c8c8c', fontSize: 12 }}>
          当前登录：{user.displayName}（{ROLE_LABEL[user.role]}）· {user.merchantName}
        </div>
      )}
    </div>
  );
}

function StaffList() {
  const { can, user } = useAuth();
  const { message } = App.useApp();
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm();
  const [pwdOpen, setPwdOpen] = useState(false);
  const [pwdId, setPwdId] = useState<string>('');
  const [pwdForm] = Form.useForm();

  const load = async () => {
    setLoading(true);
    try {
      setRows(await staffApi.list());
    } catch (err) {
      message.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  return (
    <Space direction="vertical" style={{ width: '100%' }} size={12}>
      <Space>
        {can('staff.manage') && (
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              form.resetFields();
              setOpen(true);
            }}
          >
            新增员工
          </Button>
        )}
        <Typography.Text type="secondary">提示：停用员工不会删除其历史操作记录。</Typography.Text>
      </Space>
      <Table
        rowKey="id"
        loading={loading}
        dataSource={rows}
        pagination={false}
        columns={[
          { title: '账号', dataIndex: 'username', width: 160 },
          { title: '姓名', dataIndex: 'display_name', width: 160 },
          {
            title: '角色',
            dataIndex: 'role',
            width: 140,
            render: (v: string, r: any) =>
              can('staff.manage') && r.role !== 'OWNER' ? (
                <Select
                  value={v}
                  style={{ width: 100 }}
                  options={[
                    { value: 'MANAGER', label: '店长' },
                    { value: 'CLERK', label: '店员' },
                  ]}
                  onChange={async (nv) => {
                    await staffApi.update(r.id, { role: nv });
                    message.success('角色已更新');
                    load();
                  }}
                />
              ) : (
                <Tag color={v === 'OWNER' ? 'green' : v === 'MANAGER' ? 'blue' : 'default'}>{ROLE_LABEL[v] ?? v}</Tag>
              ),
          },
          {
            title: '状态',
            dataIndex: 'status',
            width: 100,
            render: (v: string) => (v === 'ACTIVE' ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>),
          },
          {
            title: '操作',
            key: 'op',
            width: 200,
            render: (_: unknown, r: any) => (
              <Space size={4}>
                {can('staff.manage') && r.id !== user?.id && r.status === 'ACTIVE' && (
                  <Typography.Link
                    onClick={async () => {
                      await staffApi.update(r.id, { status: 'INACTIVE' });
                      message.success('已停用');
                      load();
                    }}
                  >
                    停用
                  </Typography.Link>
                )}
                {can('staff.manage') && r.status === 'INACTIVE' && (
                  <Typography.Link
                    onClick={async () => {
                      await staffApi.update(r.id, { status: 'ACTIVE' });
                      message.success('已启用');
                      load();
                    }}
                  >
                    启用
                  </Typography.Link>
                )}
                {can('staff.manage') && (
                  <Typography.Link
                    onClick={() => {
                      setPwdId(r.id);
                      pwdForm.resetFields();
                      setPwdOpen(true);
                    }}
                  >
                    重置密码
                  </Typography.Link>
                )}
              </Space>
            ),
          },
        ]}
      />

      <Modal title="新增员工" open={open} onCancel={() => setOpen(false)} destroyOnHidden onOk={async () => {
        const values = await form.validateFields();
        try {
          await staffApi.create(values);
          message.success('员工已创建');
          setOpen(false);
          load();
        } catch (err) {
          message.error((err as Error).message);
        }
      }}>
        <Form form={form} layout="vertical" requiredMark>
          <Form.Item label="账号" name="username" rules={[{ required: true, message: '请输入账号' }]} extra="字母、数字、下划线，3-32 位">
            <Input />
          </Form.Item>
          <Form.Item label="姓名" name="displayName" rules={[{ required: true, message: '请输入姓名' }]}>
            <Input />
          </Form.Item>
          <Form.Item label="角色" name="role" rules={[{ required: true }]}>
            <Select options={[
              { value: 'MANAGER', label: '店长（日常经营 + 纠错）' },
              { value: 'CLERK', label: '店员（执行销售与日常登记）' },
            ]} />
          </Form.Item>
          <Form.Item label="初始密码" name="password" rules={[{ required: true, message: '请输入初始密码' }]} extra="至少 8 位，不能全是数字">
            <Input.Password />
          </Form.Item>
        </Form>
      </Modal>

      <Modal title="重置密码" open={pwdOpen} onCancel={() => setPwdOpen(false)} destroyOnHidden onOk={async () => {
        const values = await pwdForm.validateFields();
        await staffApi.resetPassword(pwdId, values.newPassword);
        message.success('密码已重置');
        setPwdOpen(false);
      }}>
        <Form form={pwdForm} layout="vertical">
          <Form.Item label="新密码" name="newPassword" rules={[{ required: true, message: '请输入新密码' }]} extra="至少 8 位，不能全是数字">
            <Input.Password />
          </Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}

function PermissionMatrix() {
  const [data, setData] = useState<any>(null);
  useEffect(() => {
    authApi.roles().then(setData).catch(() => undefined);
  }, []);
  if (!data) return <div>加载中…</div>;
  return (
    <Space direction="vertical" style={{ width: '100%' }} size={12}>
      <Alert type="info" showIcon message="权限在后端校验；页面上隐藏按钮只是为了操作方便，不构成安全边界。所有业务数据都按商户隔离。" />
      <Table
        rowKey="key"
        pagination={false}
        dataSource={data.permissions}
        scroll={{ x: 600 }}
        columns={[
          { title: '权限', dataIndex: 'label', width: 200 },
          { title: '权限代码', dataIndex: 'key', width: 200 },
          ...data.roles.map((r: any) => ({
            title: r.label,
            key: r.key,
            width: 90,
            align: 'center' as const,
            render: (_: unknown, row: any) => (r.permissions.includes(row.key) ? <Tag color="green">✓</Tag> : <Tag>—</Tag>),
          })),
        ]}
      />
    </Space>
  );
}

function MerchantSettings() {
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [data, setData] = useState<any>(null);

  useEffect(() => {
    settingsApi.get().then((d) => {
      setData(d);
      form.setFieldsValue({ name: d.name, contact: d.contact, phone: d.phone, allowNegativeStock: d.settings?.allowNegativeStock === true });
    });
  }, [form]);

  return (
    <Form
      form={form}
      layout="vertical"
      style={{ maxWidth: 520 }}
      onFinish={async (values) => {
        try {
          await settingsApi.update({
            name: values.name,
            contact: values.contact,
            phone: values.phone,
            settings: { allowNegativeStock: values.allowNegativeStock === true },
          });
          message.success('已保存');
        } catch (err) {
          message.error((err as Error).message);
        }
      }}
    >
      <Form.Item label="商户名称" name="name" rules={[{ required: true }]}>
        <Input />
      </Form.Item>
      <Form.Item label="联系人" name="contact">
        <Input />
      </Form.Item>
      <Form.Item label="联系电话" name="phone">
        <Input />
      </Form.Item>
      <Form.Item label="允许负库存" name="allowNegativeStock" valuePropName="checked" extra="默认关闭。开启后销售/报损可以超过当前库存，可能造成成本口径异常，仅在特殊情况下临时开启。">
        <input type="checkbox" />
      </Form.Item>
      {data && (
        <Form.Item label="商户编号">
          <Input value={data.code} readOnly />
        </Form.Item>
      )}
      <Button type="primary" htmlType="submit">
        保存
      </Button>
    </Form>
  );
}

function ImportPanel() {
  const { message, modal } = App.useApp();
  const [jobs, setJobs] = useState<any[]>([]);
  const [result, setResult] = useState<any>(null);

  const load = () => catalogApi.importJobs().then(setJobs).catch(() => undefined);
  useEffect(() => {
    load();
  }, []);

  const doImport = async (file: File) => {
    try {
      const content = await file.text();
      const res = await catalogApi.importOpeningStock({ fileName: file.name, content });
      setResult(res);
      load();
    } catch (err) {
      const e = err as Error & { details?: any };
      if (e.details) setResult({ status: 'FAILED', errors: e.details });
      modal.error({ title: '期初库存导入未执行', content: e.message });
    }
  };

  return (
    <Space direction="vertical" style={{ width: '100%' }} size={12}>
      <Alert
        type="warning"
        showIcon
        message="期初库存只用于初始化：商品当前库存不为 0 时会拒绝导入，请改用盘点调整。相同内容的文件不会重复导入成功，避免库存被重复累加。"
      />
      <Space wrap>
        <Typography.Link href={exportUrl.openingTemplate()} target="_blank">
          下载期初库存导入模板
        </Typography.Link>
        <Typography.Link href={exportUrl.productTemplate()} target="_blank">
          下载商品导入模板
        </Typography.Link>
      </Space>
      <Upload beforeUpload={(file) => { void doImport(file as File); return false; }} accept=".csv,text/csv" maxCount={1}>
        <Button icon={<UploadOutlined />}>选择期初库存 CSV</Button>
      </Upload>
      {result && (
        <Alert
          type={result.status === 'SUCCESS' ? 'success' : 'error'}
          showIcon
          message={
            result.status === 'SUCCESS'
              ? `导入完成：共 ${result.totalRows} 行，成功 ${result.successRows} 行`
              : `导入未执行：${result.failedRows} 行有问题`
          }
        />
      )}
      {result?.errors?.length > 0 && (
        <Table
          size="small"
          rowKey={(_, i) => String(i)}
          pagination={{ pageSize: 8 }}
          dataSource={result.errors}
          columns={[
            { title: '行号', dataIndex: 'row', width: 70 },
            { title: '字段', dataIndex: 'column', width: 110, render: (v) => v || '—' },
            { title: '内容', dataIndex: 'value', width: 120, render: (v) => v || '—' },
            { title: '原因', dataIndex: 'message' },
          ]}
        />
      )}
      <div style={{ fontWeight: 600, marginTop: 8 }}>导入记录</div>
      <Table
        size="small"
        rowKey="id"
        pagination={false}
        dataSource={jobs}
        columns={[
          { title: '时间', dataIndex: 'created_at', width: 170, render: (v: string) => dateText(v) },
          { title: '类型', dataIndex: 'type', width: 140, render: (v: string) => (v === 'PRODUCT' ? '商品' : '期初库存') },
          { title: '文件', dataIndex: 'file_name', render: (v) => v || '—' },
          { title: '结果', dataIndex: 'status', width: 100, render: (v: string) => (v === 'SUCCESS' ? <Tag color="green">成功</Tag> : <Tag color="red">失败</Tag>) },
          { title: '成功 / 总行数', key: 'rows', width: 120, render: (_: unknown, r: any) => `${r.success_rows} / ${r.total_rows}` },
        ]}
      />
    </Space>
  );
}

function ChangePassword() {
  const { message } = App.useApp();
  const [form] = Form.useForm();
  return (
    <Form
      form={form}
      layout="vertical"
      style={{ maxWidth: 420 }}
      onFinish={async (values) => {
        try {
          await authApi.changePassword(values);
          message.success('密码已修改');
          form.resetFields();
        } catch (err) {
          message.error((err as Error).message);
        }
      }}
    >
      <Form.Item label="原密码" name="oldPassword" rules={[{ required: true, message: '请输入原密码' }]}>
        <Input.Password />
      </Form.Item>
      <Form.Item label="新密码" name="newPassword" rules={[{ required: true, message: '请输入新密码' }]} extra="至少 8 位，不能全是数字">
        <Input.Password />
      </Form.Item>
      <Button type="primary" htmlType="submit">
        修改密码
      </Button>
    </Form>
  );
}
