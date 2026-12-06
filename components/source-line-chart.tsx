const COLORS: Record<string, string> = {
  crccep: "#16a34a",
  crecgec: "#2563eb",
  daqihui: "#f59e0b",
};

const FALLBACK_COLORS = [
  "#2563eb",
  "#16a34a",
  "#f59e0b",
  "#8b5cf6",
  "#0d9488",
  "#ef4444",
  "#64748b",
  "#db2777",
];

export interface LineSeries {
  key: string;
  label: string;
  counts: number[];
  color?: string;
  dashed?: boolean;
  showDots?: boolean;
}

export interface CrawlSourceSeries {
  source: string;
  label: string;
  counts: number[];
}

function colorOf(key: string, index: number, color?: string): string {
  return color ?? COLORS[key] ?? FALLBACK_COLORS[index % FALLBACK_COLORS.length];
}

export function MultiSeriesLineChart({
  dates,
  series,
  ariaLabel,
}: {
  dates: string[];
  series: LineSeries[];
  ariaLabel: string;
}) {
  const width = 760;
  const height = 280;
  const margin = { top: 20, right: 24, bottom: 36, left: 40 };
  const innerWidth = width - margin.left - margin.right;
  const innerHeight = height - margin.top - margin.bottom;

  const rawMax = Math.max(1, ...series.flatMap((item) => item.counts));
  const yMax = Math.max(4, Math.ceil(rawMax / 2) * 2);

  const x = (index: number) =>
    dates.length <= 1
      ? margin.left + innerWidth / 2
      : margin.left + (index / (dates.length - 1)) * innerWidth;
  const y = (value: number) =>
    margin.top + innerHeight - (value / yMax) * innerHeight;

  const yTicks = [0, Math.round(yMax / 2), yMax].filter(
    (value, index, list) => list.indexOf(value) === index,
  );
  const labelStep = dates.length <= 7 ? 1 : dates.length <= 14 ? 2 : 5;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3 text-[11px] text-ink-muted">
        {series.map((item, index) => (
          <span key={item.key} className="inline-flex items-center gap-1.5">
            <span
              className="inline-block h-2 w-2 rounded-full"
              style={{ backgroundColor: colorOf(item.key, index, item.color) }}
            />
            {item.label}
          </span>
        ))}
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="mt-2 h-auto w-full"
        role="img"
        aria-label={ariaLabel}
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

        {dates.map((date, index) => {
          const showLabel = index % labelStep === 0 || index === dates.length - 1;
          if (!showLabel) return null;
          return (
            <text
              key={`x-${date}`}
              x={x(index)}
              y={height - 12}
              textAnchor="middle"
              fontSize="10"
              fill="#9ca3af"
            >
              {date.slice(5)}
            </text>
          );
        })}

        {series.map((item, seriesIndex) => {
          const color = colorOf(item.key, seriesIndex, item.color);
          const coords = item.counts
            .map((count, index) => `${x(index)},${y(count)}`)
            .join(" ");
          return (
            <g key={item.key}>
              <polyline
                points={coords}
                fill="none"
                stroke={color}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeDasharray={item.dashed ? "6 4" : undefined}
              />
              {item.counts.map((count, index) =>
                item.showDots !== false && count > 0 ? (
                  <circle
                    key={`${item.key}-${dates[index]}`}
                    cx={x(index)}
                    cy={y(count)}
                    r={3}
                    fill="#fff"
                    stroke={color}
                    strokeWidth={2}
                  >
                    <title>
                      {dates[index]} · {item.label} {count}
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

export function SourceLineChart({
  dates,
  series,
}: {
  dates: string[];
  series: CrawlSourceSeries[];
}) {
  return (
    <MultiSeriesLineChart
      dates={dates}
      series={series.map((item) => ({
        key: item.source,
        label: item.label,
        counts: item.counts,
      }))}
      ariaLabel="每日爬虫新增标讯，按来源拆分的折线图"
    />
  );
}
