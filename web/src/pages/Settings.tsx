import { App, Card, Form, Input, Button, Space, Descriptions, Alert } from 'antd';
import { useEffect, useState } from 'react';
import { settingsApi } from '../api';
import { useAuth } from '../store/auth';
import { ROLE_LABEL } from '../store/auth';

export default function SettingsPage() {
  const { user, can } = useAuth();
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [data, setData] = useState<any>(null);

  useEffect(() => {
    settingsApi.get().then((d) => {
      setData(d);
      form.setFieldsValue({ name: d.name, contact: d.contact, phone: d.phone });
    });
  }, [form]);

  return (
    <div className="page">
      <h2 className="page-title">商户设置</h2>
      <Card size="small" style={{ maxWidth: 720 }}>
        <Space direction="vertical" style={{ width: '100%' }} size={16}>
          <Descriptions size="small" column={2} bordered>
            <Descriptions.Item label="商户编号">{data?.code ?? '—'}</Descriptions.Item>
            <Descriptions.Item label="当前账号">{user ? `${user.displayName}（${ROLE_LABEL[user.role]}）` : '—'}</Descriptions.Item>
          </Descriptions>
          {!can('settings.manage') && <Alert type="info" showIcon message="只有老板可以修改商户信息。" />}
          <Form
            form={form}
            layout="vertical"
            disabled={!can('settings.manage')}
            onFinish={async (values) => {
              try {
                await settingsApi.update(values);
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
            <Button type="primary" htmlType="submit" disabled={!can('settings.manage')}>
              保存
            </Button>
          </Form>
        </Space>
      </Card>
    </div>
  );
}
