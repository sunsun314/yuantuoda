import type { BidReviewOutcome } from "./types";

export const BID_REVIEW_OPTIONS: Array<{
  value: BidReviewOutcome;
  label: string;
}> = [
  { value: "SUCCESS", label: "成功" },
  { value: "FAILED", label: "失败" },
  { value: "EXCEPTION", label: "异常" },
];

export function bidReviewLabel(outcome: string): string {
  return (
    BID_REVIEW_OPTIONS.find((option) => option.value === outcome)?.label ??
    outcome
  );
}
