import { useEffect, useMemo, useRef, useState } from 'react';
import { Select, Spin } from 'antd';
import { catalogApi } from '../api';
import { unitLabel } from '../utils/format';

interface Props {
  value?: string;
  onChange?: (value: string, product?: any) => void;
  placeholder?: string;
  disabled?: boolean;
  style?: React.CSSProperties;
  /** 只显示启用的商品 */
  activeOnly?: boolean;
}

/** 商品搜索选择器：支持按名称/编号/条码远程搜索，并保留已选中商品的显示信息 */
export default function ProductSelect({ value, onChange, placeholder, disabled, style, activeOnly = true }: Props) {
  const [options, setOptions] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState('');
  const cache = useRef(new Map<string, any>());

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await catalogApi.products({
          keyword: keyword || undefined,
          status: activeOnly ? 'ACTIVE' : undefined,
          pageSize: 20,
        });
        if (cancelled) return;
        res.rows.forEach((r: any) => cache.current.set(r.id, r));
        setOptions(res.rows);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [keyword, activeOnly]);

  const merged = useMemo(() => {
    const list = [...options];
    if (value && !list.some((o) => o.id === value)) {
      const cached = cache.current.get(value);
      if (cached) list.unshift(cached);
    }
    return list;
  }, [options, value]);

  return (
    <Select
      showSearch
      allowClear
      disabled={disabled}
      style={style}
      placeholder={placeholder ?? '搜索商品名称 / 编号 / 条码'}
      filterOption={false}
      loading={loading}
      value={value}
      onSearch={(v) => setKeyword(v)}
      onChange={(v, opt: any) => {
        onChange?.(v, cache.current.get(v) ?? opt);
      }}
      notFoundContent={loading ? <Spin size="small" /> : '没有匹配的商品'}
      options={merged.map((p) => ({
        value: p.id,
        label: `${p.name}（${p.sku}）· ${p.kind === 'WEIGHT' ? '称重' : '计件'} · ${unitLabel(p.trade_unit)}`,
      }))}
    />
  );
}
