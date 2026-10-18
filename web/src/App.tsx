import { useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Alert, Avatar, Button, Dropdown, Layout, Menu, Space, Tag } from 'antd';
import {
  AppstoreOutlined,
  DashboardOutlined,
  ExportOutlined,
  FileTextOutlined,
  LogoutOutlined,
  ReconciliationOutlined,
  SettingOutlined,
  ShopOutlined,
  TeamOutlined,
  TransactionOutlined,
} from '@ant-design/icons';
import { AuthProvider, ROLE_LABEL, useAuth } from './store/auth';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Products from './pages/Products';
import Suppliers from './pages/Suppliers';
import Purchases from './pages/Purchases';
import Sales from './pages/Sales';
import Inventory from './pages/Inventory';
import Reports from './pages/Reports';
import Staff from './pages/Staff';
import SettingsPage from './pages/Settings';

const { Header, Sider, Content } = Layout;

function Shell() {
  const { user, logout, can, ready } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const readOnly = !!user?.readOnly;

  if (!ready) return <div style={{ padding: 40 }}>加载中…</div>;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;

  const menuItems = [
    { key: '/dashboard', icon: <DashboardOutlined />, label: '经营首页' },
    { key: '/products', icon: <AppstoreOutlined />, label: '商品' },
    { key: '/suppliers', icon: <ShopOutlined />, label: '供应商' },
    { key: '/purchases', icon: <ReconciliationOutlined />, label: '采购' },
    { key: '/sales', icon: <TransactionOutlined />, label: '销售' },
    { key: '/inventory', icon: <ExportOutlined />, label: '库存' },
    ...(can('dashboard.profit') ? [{ key: '/reports', icon: <FileTextOutlined />, label: '报表' }] : []),
    ...(can('staff.view') || can('settings.manage')
      ? [{ key: '/staff', icon: <TeamOutlined />, label: '员工与设置' }]
      : []),
  ];

  const selected = menuItems.find((m) => location.pathname.startsWith(m.key))?.key ?? '/dashboard';

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Sider collapsible collapsed={collapsed} onCollapse={setCollapsed} theme="light" width={190}>
        <div style={{ padding: '16px 16px 8px', fontWeight: 600, fontSize: 15, whiteSpace: 'nowrap', overflow: 'hidden' }}>
          🍎 鲜果工作台
        </div>
        <Menu
          mode="inline"
          selectedKeys={[selected]}
          items={menuItems}
          onClick={({ key }) => navigate(key)}
          style={{ borderInlineEnd: 'none' }}
        />
      </Sider>
      <Layout>
        <Header
          style={{
            background: '#fff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingInline: 20,
            borderBottom: '1px solid #f0f0f0',
          }}
        >
          <Space size={8}>
            <span style={{ fontWeight: 600 }}>{user.merchantName}</span>
            <Tag color="blue">编号 {user.merchantCode}</Tag>
            {user.isDemo && <Tag color="orange">演示数据</Tag>}
            {readOnly && <Tag color="green">只读演示</Tag>}
          </Space>
          {readOnly ? (
            <Tag color="green" style={{ marginRight: 4 }}>
              只读访客
            </Tag>
          ) : (
            <Dropdown
              menu={{
                items: [
                  { key: 'role', label: `${user.displayName}（${ROLE_LABEL[user.role] ?? user.role}）`, disabled: true },
                  { key: 'logout', icon: <LogoutOutlined />, label: '退出登录' },
                ],
                onClick: async ({ key }) => {
                  if (key === 'logout') {
                    await logout();
                    navigate('/login');
                  }
                },
              }}
            >
              <Button type="text" icon={<Avatar size={26} style={{ backgroundColor: '#2f8f4e' }}>{user.displayName.slice(0, 1)}</Avatar>} />
            </Dropdown>
          )}
        </Header>
        <Content>
          {user.isDemo && (
            <div style={{ padding: '12px 20px 0' }}>
              <Alert
                className="demo-banner"
                type="warning"
                showIcon
                message={
                  readOnly
                    ? '演示模式（只读）：所有新增、修改、删除等操作均已禁用，仅供浏览。'
                    : '当前登录的是演示商户，数据仅用于试用与演示，与正式商户数据相互隔离。'
                }
              />
            </div>
          )}
          <Routes>
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/products" element={<Products />} />
            <Route path="/suppliers" element={<Suppliers />} />
            <Route path="/purchases" element={<Purchases />} />
            <Route path="/sales" element={<Sales />} />
            <Route path="/inventory" element={<Inventory />} />
            <Route path="/reports" element={<Reports />} />
            <Route path="/staff" element={<Staff />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
        </Content>
      </Layout>
    </Layout>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/*" element={<Shell />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
