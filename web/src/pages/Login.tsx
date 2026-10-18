import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { App, Button, Card, Form, Input, Typography } from 'antd';
import { LockOutlined, ShopOutlined, UserOutlined } from '@ant-design/icons';
import { useAuth } from '../store/auth';

export default function Login() {
  const { login, user } = useAuth();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);

  const onFinish = async (values: { merchantCode: string; username: string; password: string }) => {
    setLoading(true);
    try {
      await login(values.merchantCode.trim().toUpperCase(), values.username.trim(), values.password);
      message.success('登录成功');
      navigate('/dashboard', { replace: true });
    } catch (err) {
      message.error((err as Error).message || '登录失败');
    } finally {
      setLoading(false);
    }
  };

  if (user) {
    return <Navigate to="/dashboard" replace />;
  }

  return (
    <div className="login-wrap">
      <Card className="login-card" title={<span>🍎 鲜果工作台</span>}>
        <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
          线下商户运营管理工作台 · 电脑浏览器使用
        </Typography.Paragraph>
        <Form layout="vertical" onFinish={onFinish} initialValues={{ merchantCode: 'DEMO01', username: 'boss' }} requiredMark={false}>
          <Form.Item
            label="商户编号"
            name="merchantCode"
            rules={[{ required: true, message: '请输入商户编号' }]}
          >
            <Input prefix={<ShopOutlined />} placeholder="例如 DEMO01" autoComplete="off" autoFocus />
          </Form.Item>
          <Form.Item label="账号" name="username" rules={[{ required: true, message: '请输入账号' }]}>
            <Input prefix={<UserOutlined />} placeholder="账号" autoComplete="username" />
          </Form.Item>
          <Form.Item label="密码" name="password" rules={[{ required: true, message: '请输入密码' }]}>
            <Input.Password prefix={<LockOutlined />} placeholder="密码" autoComplete="current-password" />
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={loading}>
            登录
          </Button>
        </Form>
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 16, marginBottom: 0 }}>
          演示账号：商户编号 DEMO01，账号 boss / manager / clerk，密码 Demo@1234
        </Typography.Paragraph>
      </Card>
    </div>
  );
}
