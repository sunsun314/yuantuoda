import type { OrgDailyStatPoint } from "@/lib/types";

const SERIES = [
  { key: "bids", label: "完成投标", color: "#2563eb" },
  { key: "quotes", label: "回收报价", color: "#16a34a" },
  { key: "followed", label: "新增跟进", color: "#f59e0b" },
] as const;

export type MetricKey = "bids" | "quotes" | "followed";

export function DailyLineChart({
  points,
  metrics,
}: {
  points: OrgDailyStatPoint[];
  metrics?: MetricKey[];
}) {
  const seriesList =
    metrics && metrics.length > 0
      ? SERIES.filter((series) => metrics.includes(series.key))
      : SERIES;
  const width = 760;
  const height = 280;
  const margin = { top: 20, right: 24, bottom: 36, left: 40 };
  const innerWidth = width - margin.left - margin.right;
  const innerHeight = height - margin.top - margin.bottom;

  const rawMax = Math.max(
    1,
    ...points.flatMap((point) => seriesList.map((series) => point[series.key])),
  );
  const yMax = Math.max(4, Math.ceil(rawMax / 2) * 2);

  const x = (index: number) =>
    points.length <= 1
      ? margin.left + innerWidth / 2
      : margin.left + (index / (points.length - 1)) * innerWidth;
  const y = (value: number) =>
    margin.top + innerHeight - (value / yMax) * innerHeight;

  const yTicks = [0, Math.round(yMax / 2), yMax].filter(
    (value, index, list) => list.indexOf(value) === index,
  );
  const labelStep = points.length <= 7 ? 1 : points.length <= 14 ? 2 : 5;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-4 text-[11px] text-ink-muted">
        {seriesList.map((series) => (
          <span key={series.key} className="inline-flex items-center gap-1.5">
            <span
              className="inline-block h-2 w-2 rounded-full"
              style={{ backgroundColor: series.color }}
            />
            {series.label}
          </span>
        ))}
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="mt-2 h-auto w-full"
        role="img"
        aria-label={`每日${seriesList.map((series) => series.label).join("、")}折线图`}
      >
        {yTicks.map((tick) => (
          <g key={tick}>
            <line
              x1={margin.left}
              x2={width - margin.right}
              y1={y(tick)}
              y2={y(tick)}
              stroke="#e5e7eb"
              strokeDasharray="4 4"
            />
            <text
              x={margin.left - 8}
              y={y(tick) + 4}
              textAnchor="end"
              fontSize="10"
              fill="#9ca3af"
            >
              {tick}
            </text>
          </g>
        ))}

        {points.map((point, index) => {
          const showLabel =
            index % labelStep === 0 || index === points.length - 1;
          if (!showLabel) return null;
          return (
            <text
              key={`x-${point.date}`}
              x={x(index)}
              y={height - 12}
              textAnchor="middle"
              fontSize="10"
              fill="#9ca3af"
            >
              {point.date.slice(5)}
            </text>
          );
        })}

        {seriesList.map((series) => {
          const coords = points
            .map((point, index) => `${x(index)},${y(point[series.key])}`)
            .join(" ");
          return (
            <g key={series.key}>
              <polyline
                points={coords}
                fill="none"
                stroke={series.color}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {points.map((point, index) =>
                point[series.key] > 0 ? (
                  <circle
                    key={`${series.key}-${point.date}`}
                    cx={x(index)}
                    cy={y(point[series.key])}
                    r={3}
                    fill="#fff"
                    stroke={series.color}
                    strokeWidth={2}
                  >
                    <title>
                      {point.date} · {series.label} {point[series.key]}
                    </title>
                  </circle>
                ) : null,
              )}
            </g>
          );
        })}

        <line
          x1={margin.left}
          x2={width - margin.right}
          y1={margin.top + innerHeight}
          y2={margin.top + innerHeight}
          stroke="#d1d5db"
        />
      </svg>
    </div>
  );
}
