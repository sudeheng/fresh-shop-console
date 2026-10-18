import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Card, Col, DatePicker, Row, Segmented, Space, Table, Tag, Tooltip, Typography } from 'antd';
import dayjs from 'dayjs';
import { Bar, BarChart, CartesianGrid, Legend, Line, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from 'recharts';
import { analyticsApi } from '../api';
import { useAuth } from '../store/auth';
import { money, qtyWithUnit, today, daysAgoText, unitLabel } from '../utils/format';

const PRESETS: { label: string; days: number }[] = [
  { label: '今天', days: 0 },
  { label: '近 7 天', days: 6 },
  { label: '近 30 天', days: 29 },
];

export default function Dashboard() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [preset, setPreset] = useState('近 7 天');
  const [range, setRange] = useState<[string, string]>([daysAgoText(6), today()]);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await analyticsApi.dashboard(range[0], range[1]);
      setData(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range[0], range[1]]);

  const trend = useMemo(
    () =>
      (data?.trend ?? []).map((t: any) => ({
        date: String(t.date).slice(5),
        销售额: t.salesCents / 100,
        毛利: t.profitCents / 100,
        损耗: t.lossCents / 100,
      })),
    [data]
  );

  const showProfit = can('dashboard.profit');

  const card = (title: string, value: string, extra?: string, tip?: string, color?: string) => (
    <Col span={6}>
      <Card className="metric-card" size="small" loading={loading}>
        <div className="metric-label">
          {title}
          {tip && (
            <Tooltip title={tip}>
              <span style={{ marginLeft: 4, color: '#bfbfbf' }}>ⓘ</span>
            </Tooltip>
          )}
        </div>
        <div className="metric-value" style={{ color }}>
          {value}
        </div>
        {extra && <div className="metric-extra">{extra}</div>}
      </Card>
    </Col>
  );

  return (
    <div className="page">
      <h2 className="page-title">经营首页</h2>
      <div className="page-sub">
        统计区间 {range[0]} ~ {range[1]}，数据来自实际业务单据；金额口径见各指标说明
      </div>

      <Space wrap style={{ marginBottom: 12 }}>
        <Segmented
          value={preset}
          options={PRESETS.map((p) => p.label)}
          onChange={(v) => {
            const p = PRESETS.find((x) => x.label === v)!;
            setPreset(String(v));
            setRange([daysAgoText(p.days), today()]);
          }}
        />
        <DatePicker.RangePicker
          value={[dayjs(range[0]), dayjs(range[1])]}
          onChange={(dates) => {
            if (dates?.[0] && dates?.[1]) {
              setPreset('自定义');
              setRange([dates[0].format('YYYY-MM-DD'), dates[1].format('YYYY-MM-DD')]);
            }
          }}
          allowClear={false}
        />
      </Space>

      {error && <Alert type="error" showIcon message={error} style={{ marginBottom: 12 }} />}
      {data?.dataQuality?.costMissing && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message={`区间内有 ${data.dataQuality.costMissingCount} 条库存流水缺少成本数据，相关成本按“不完整”处理，不会默认按 0 计入毛利。`}
        />
      )}

      <Row gutter={[12, 12]}>
        {card('销售额', money(data?.sales.salesAmountCents), `原价 ${money(data?.sales.grossAmountCents)}｜${data?.sales.orderCount ?? 0} 单`, '已扣除优惠的成交金额（未扣退货）')}
        {card('优惠', money(data?.sales.discountCents), '行优惠 + 整单优惠', '区间内销售单录入的优惠合计')}
        {card('退款', money(data?.refund.refundCents), '人工登记退款金额', '仅代表登记结果，不等于支付渠道已核实到账')}
        {card('销售净额', money(data?.sales.netSalesCents), `已扣退货冲回 ${money(data?.sales.returnedAmountCents)}`, '销售额 - 退货/仅退款冲回的货款')}
        {showProfit && card('销售成本', money(data?.sales.costCents), '移动加权平均成本', '已售商品结转成本，已扣除退货冲回')}
        {showProfit && card('销售毛利', money(data?.sales.grossProfitCents), '销售净额 - 销售成本', undefined, '#c0392b')}
        {showProfit && card('损耗成本', money(data?.loss.amountCents), `${data?.loss.orderCount ?? 0} 张报损单`, '报损 + 退货报废 + 盘点盘亏，单独展示不并入销售成本')}
        {showProfit && (
          <Col span={6}>
            <Card className="metric-card" size="small" loading={loading}>
              <div className="metric-label">
                毛利减损耗
                <Tooltip title="销售毛利 - 损耗成本。第一版不含租金、人工、水电等费用核算，此数值不是净利润，请勿当作净利润使用。">
                  <span style={{ marginLeft: 4, color: '#bfbfbf' }}>ⓘ</span>
                </Tooltip>
              </div>
              <div className="metric-value" style={{ color: '#c0392b' }}>
                {money(data?.sales.profitAfterLossCents)}
              </div>
              <div className="metric-extra">
                <Tag color="default" style={{ marginInlineEnd: 0 }}>非净利润（未扣费用）</Tag>
              </div>
            </Card>
          </Col>
        )}
        {card('库存账面成本', money(data?.stock.valueCents), `${data?.stock.kinds ?? 0} 个商品有库存`, '按当前移动加权平均成本计算的库存价值')}
        {card('人工登记实收', money(data?.payment.netPaidCents), `收款 ${money(data?.payment.paidCents)} - 退款 ${money(data?.payment.refundPaidCents)}`, '人工登记的收款与退款，不代表系统已核实到账')}
      </Row>

      <Row gutter={[12, 12]} style={{ marginTop: 12 }}>
        <Col span={16}>
          <Card title="销售与毛利趋势" size="small" loading={loading}>
            {trend.length === 0 ? (
              <div style={{ padding: 24, textAlign: 'center', color: '#bfbfbf' }}>区间内暂无销售数据</div>
            ) : (
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={trend} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="date" tick={{ fontSize: 12 }} />
                  <YAxis tick={{ fontSize: 12 }} width={60} />
                  <ChartTooltip formatter={(v: number) => `¥${Number(v).toFixed(2)}`} />
                  <Legend />
                  <Bar dataKey="销售额" fill="#2f8f4e" />
                  {showProfit && <Bar dataKey="毛利" fill="#f5a623" />}
                  {showProfit && <Bar dataKey="损耗" fill="#d9534f" />}
                </BarChart>
              </ResponsiveContainer>
            )}
          </Card>
        </Col>
        <Col span={8}>
          <Card
            title="待处理事项"
            size="small"
            loading={loading}
            extra={<Typography.Link onClick={() => navigate('/inventory?lowOnly=1')}>查看库存</Typography.Link>}
          >
            <Space direction="vertical" style={{ width: '100%' }} size={8}>
              {(data?.todos ?? []).map((t: any) => (
                <Card
                  key={t.key}
                  size="small"
                  hoverable={t.count > 0}
                  onClick={() => t.count > 0 && navigate(t.link)}
                  style={{ background: t.count > 0 ? '#fffbe6' : '#fafafa' }}
                >
                  <Space>
                    <Tag color={t.count > 0 ? 'orange' : 'default'}>{t.count}</Tag>
                    <span>{t.label}</span>
                  </Space>
                </Card>
              ))}
            </Space>
          </Card>
        </Col>
      </Row>

      <Card
        title="低库存商品"
        size="small"
        style={{ marginTop: 12 }}
        loading={loading}
        extra={<Typography.Link onClick={() => navigate('/inventory?lowOnly=1')}>去库存页处理</Typography.Link>}
      >
        <Table
          size="small"
          rowKey="product_id"
          dataSource={data?.lowStock ?? []}
          pagination={false}
          locale={{ emptyText: '没有低于预警值的商品' }}
          columns={[
            { title: '商品', dataIndex: 'name' },
            { title: '编号', dataIndex: 'sku' },
            {
              title: '当前库存',
              key: 'qty',
              render: (_: unknown, r: any) => qtyWithUnit(r.qty_base, r.trade_unit),
            },
            {
              title: '预警值',
              key: 'alert',
              render: (_: unknown, r: any) => qtyWithUnit(r.alert_qty_base, r.trade_unit),
            },
            {
              title: '触发依据',
              key: 'reason',
              render: (_: unknown, r: any) => (
                <span style={{ color: '#8c8c8c' }}>
                  库存 {qtyWithUnit(r.qty_base, r.trade_unit)} ≤ 预警 {qtyWithUnit(r.alert_qty_base, r.trade_unit)}
                </span>
              ),
            },
            {
              title: '操作',
              key: 'op',
              width: 120,
              render: (_: unknown, r: any) => (
                <Typography.Link onClick={() => navigate(`/products?keyword=${encodeURIComponent(r.name)}`)}>
                  查看商品
                </Typography.Link>
              ),
            },
          ]}
        />
      </Card>
    </div>
  );
}
