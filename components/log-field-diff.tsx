import type { OperationLogItem } from "@/components/app-types";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isScalar(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  );
}

export function hasScalarFieldDiff(log: OperationLogItem): boolean {
  const before = isPlainRecord(log.beforeJson) ? log.beforeJson : null;
  const after = isPlainRecord(log.afterJson) ? log.afterJson : null;
  if (!before && !after) return false;
  const keys = Array.from(
    new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]),
  );
  return (
    keys.length > 0 &&
    keys.every((key) => isScalar(before?.[key]) && isScalar(after?.[key]))
  );
}

export function LogFieldDiff({
  log,
  className,
}: {
  log: OperationLogItem;
  className?: string;
}) {
  const before = isPlainRecord(log.beforeJson) ? log.beforeJson : null;
  const after = isPlainRecord(log.afterJson) ? log.afterJson : null;
  if (!before && !after) return null;

  const keys = Array.from(
    new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]),
  );
  if (keys.length === 0) return null;
  if (!keys.every((key) => isScalar(before?.[key]) && isScalar(after?.[key]))) {
    return null;
  }

  return (
    <div
      className={
        className ??
        "mt-2 space-y-1 rounded-md bg-surface px-3 py-2 text-[11px] leading-5 text-ink-muted"
      }
    >
      {keys.map((key) => (
        <div key={key}>
          <span className="font-medium text-ink">{key}</span>
          <span>
            ：{String(before?.[key] ?? "（空）")} → {String(after?.[key] ?? "（空）")}
          </span>
        </div>
      ))}
    </div>
  );
}
