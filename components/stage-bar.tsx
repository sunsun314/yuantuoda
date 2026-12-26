import { cn } from "@/components/cn";
import { StatusTag } from "@/components/status-tag";

const STEPS = [
  { key: "NEW", label: "立项", match: ["NEW"] },
  { key: "SHORTLISTED", label: "供应商匹配", match: ["SHORTLISTED"] },
  { key: "SOURCING", label: "询价", match: ["SOURCING"] },
  { key: "QUOTED", label: "待定商", match: ["QUOTED"] },
  { key: "SUPPLIER_SELECTED", label: "定商", match: ["SUPPLIER_SELECTED"] },
  { key: "VERIFIED", label: "核实", match: ["VERIFIED"] },
  { key: "PRICED", label: "投递", match: ["PRICED", "DOC_READY"] },
  { key: "SUBMITTED", label: "完成", match: ["SUBMITTED"] },
] as const;

const TERMINAL = new Set(["WON", "LOST", "ABANDONED", "FAILED"]);

export function StageBar({ stage }: { stage: string }) {
  const foundIndex = STEPS.findIndex((step) =>
    (step.match as readonly string[]).includes(stage),
  );
  const isTerminal = TERMINAL.has(stage);
  const currentIndex = isTerminal ? STEPS.length - 1 : foundIndex === -1 ? 0 : foundIndex;
  const isLost = isTerminal && stage !== "WON";

  return (
    <div className="card px-5 py-4">
      <div className="flex items-center justify-between">
        <span className="text-[13px] font-medium text-ink">阶段进度</span>
        <StatusTag kind="stage" value={stage} />
      </div>

      <ol className="mt-4 flex w-full items-start">
        {STEPS.map((step, index) => {
          const done = index < currentIndex || (isTerminal && !isLost);
          const current = index === currentIndex && !isTerminal;
          const terminalCurrent = isTerminal && index === currentIndex;

          return (
            <li
              key={step.key}
              className={cn("flex items-start", index === STEPS.length - 1 ? "flex-none" : "flex-1")}
            >
              <div className="flex w-[4.75rem] shrink-0 flex-col items-center gap-1.5">
                <span
                  className={cn(
                    "flex h-[18px] w-[18px] items-center justify-center rounded-full border-2",
                    done && !terminalCurrent
                      ? "border-brand bg-brand text-white"
                      : current
                        ? "border-brand bg-white"
                        : terminalCurrent && isLost
                          ? "border-status-danger bg-white"
                          : terminalCurrent
                            ? "border-status-ok bg-status-ok text-white"
                            : "border-line bg-white",
                  )}
                >
                  {done && !terminalCurrent ? (
                    <svg width="9" height="9" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                      <path
                        d="m2.5 6.2 2.2 2.2 4.8-5"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  ) : current ? (
                    <span className="h-2 w-2 rounded-full bg-brand" />
                  ) : terminalCurrent && isLost ? (
                    <span className="h-2 w-2 rounded-full bg-status-danger" />
                  ) : null}
                </span>
                <span
                  className={cn(
                    "whitespace-nowrap text-[12px] leading-4",
                    current || terminalCurrent
                      ? "font-medium text-ink"
                      : done
                        ? "text-ink-muted"
                        : "text-ink-faint",
                  )}
                >
                  {step.label}
                </span>
              </div>

              {index < STEPS.length - 1 ? (
                <span
                  className={cn(
                    "mx-1 mt-2 h-px flex-1",
                    index < currentIndex || (isTerminal && !isLost) ? "bg-brand" : "bg-line",
                  )}
                />
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
