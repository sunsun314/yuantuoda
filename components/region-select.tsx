"use client";

import { useMemo, useState } from "react";

import {
  REGION_TREE,
  citiesOfProvince,
  provinceCodeOfRegion,
  regionName,
} from "@/lib/dictionaries";

/** 省 / 市两级单选：value 可保存省级 xxx000 或地市级 xxxx00。 */
export function RegionSelect({
  value,
  onChange,
  disabled = false,
  emptyLabel = "未填写",
  className = "",
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  emptyLabel?: string;
  className?: string;
}) {
  const provinceCode = provinceCodeOfRegion(value);
  const cities = citiesOfProvince(provinceCode);
  const cityCode = value && !value.endsWith("0000") ? value : "";

  return (
    <div className={`grid grid-cols-2 gap-2 ${className}`}>
      <select
        className="select w-full"
        value={provinceCode}
        disabled={disabled}
        aria-label="省"
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">{emptyLabel}</option>
        {REGION_TREE.map((province) => (
          <option key={province.code} value={province.code}>
            {province.name}
          </option>
        ))}
      </select>
      <select
        className="select w-full"
        value={cityCode}
        disabled={disabled || !provinceCode || cities.length === 0}
        aria-label="市"
        onChange={(event) => onChange(event.target.value || provinceCode)}
      >
        <option value="">{cities.length > 0 ? "全省 / 不限城市" : "暂无下级城市"}</option>
        {cities.map((city) => (
          <option key={city.code} value={city.code}>
            {city.name}
          </option>
        ))}
      </select>
    </div>
  );
}

/** 省 / 市两级多选：用于供应商覆盖地区。 */
export function RegionMultiSelect({
  value,
  onChange,
  disabled = false,
  emptyHint = "暂未选择地区",
}: {
  value: string[];
  onChange: (value: string[]) => void;
  disabled?: boolean;
  emptyHint?: string;
}) {
  const [provinceCode, setProvinceCode] = useState("");
  const [cityCode, setCityCode] = useState("");
  const cities = useMemo(() => citiesOfProvince(provinceCode), [provinceCode]);
  const nextCode = cityCode || provinceCode;
  const exists = nextCode ? value.includes(nextCode) : false;

  const addRegion = () => {
    if (!nextCode || exists) return;
    onChange([...value, nextCode]);
    setCityCode("");
  };

  return (
    <div className="space-y-2 rounded-md border border-line px-2.5 py-2">
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-2">
        <select
          className="select h-8 w-full text-[12px]"
          value={provinceCode}
          disabled={disabled}
          aria-label="选择省份"
          onChange={(event) => {
            setProvinceCode(event.target.value);
            setCityCode("");
          }}
        >
          <option value="">选择省份</option>
          {REGION_TREE.map((province) => (
            <option key={province.code} value={province.code}>
              {province.name}
            </option>
          ))}
        </select>
        <select
          className="select h-8 w-full text-[12px]"
          value={cityCode}
          disabled={disabled || !provinceCode || cities.length === 0}
          aria-label="选择城市"
          onChange={(event) => setCityCode(event.target.value)}
        >
          <option value="">{cities.length > 0 ? "全省 / 不限城市" : "暂无下级城市"}</option>
          {cities.map((city) => (
            <option key={city.code} value={city.code}>
              {city.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={disabled || !nextCode || exists}
          onClick={addRegion}
          className="inline-flex h-8 items-center justify-center rounded-md border border-line bg-white px-3 text-[12px] font-medium text-brand transition-colors hover:border-brand disabled:cursor-not-allowed disabled:text-ink-faint"
        >
          添加
        </button>
      </div>
      {value.length === 0 ? (
        <span className="block text-[12px] text-ink-faint">{emptyHint}</span>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {value.map((code) => (
            <span
              key={code}
              className="inline-flex h-6 items-center gap-1 rounded-full border border-brand bg-brand-soft px-2.5 text-[12px] leading-none text-brand"
            >
              {regionName(code) ?? code}
              <button
                type="button"
                disabled={disabled}
                aria-label={`移除 ${regionName(code) ?? code}`}
                onClick={() => onChange(value.filter((item) => item !== code))}
                className="ml-0.5 text-[12px] leading-none text-brand/70 hover:text-brand disabled:opacity-40"
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
