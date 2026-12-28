"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ApprovalConfirmations,
  ApprovalCorrectionButton,
} from "@/components/approval-correction-dialog";
import { ApprovalRawInfoPanel } from "@/components/approval-raw-info";
import { LeadQuoteAdjustDialog } from "@/components/lead-quote-adjust-dialog";
import { ReopenApprovalDialog } from "@/components/reopen-approval-dialog";
import { Button, buttonClass } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { canApproveBid, readDemoUser, type DemoUser } from "@/components/demo-user";
import { formatDateTime } from "@/components/format";
import { Money } from "@/components/money";
import { MarginAdviceCard } from "@/components/margin-advice-card";
import { StatusTag } from "@/components/status-tag";
import {
  fetchCost,
  persistCost,
  submitCostApproval,
  toCostSheet,
} from "@/components/cost-data";
import type {
  ApprovalRawInfo,
  OpportunityDetail,
} from "@/lib/types";
import type { CostSheet, SaveCostInput } from "@/components/cost-types";
import { SupplierPhotoGapDialog } from "@/components/supplier-photo-gap-dialog";
import { SubmitApprovalConfirmDialog } from "@/components/submit-approval-confirm-dialog";
import { useToast } from "@/components/toast";
import { Tooltip } from "@/components/tooltip";
import { approveApproval } from "@/lib/actions/approval";
import { getOpportunity } from "@/lib/actions/opportunity";
import { listQuotes } from "@/lib/actions/quote";
import { isModuleUnlocked, moduleLockHint } from "@/lib/flow";
import { generateMarginAdvice, getMarginAdvice } from "@/lib/actions/margin-advice";
import type { MarginAdvice } from "@/lib/margin-advice";

/** 阶段达到「已定价」后，最终确认卡必然已签署（用于 signedAt 缺失时兜底） */
const SIGNED_STAGES = ["PRICED", "DOC_READY", "SUBMITTED", "WON", "LOST"];

interface OpportunityBrief {
  title: string | null;
  stage: string;
  selectedSupplierName: string | null;
  groupedInquiry: boolean;
}

interface FormState {
  goodsCost: string;
  freightCost: string;
  taxCost: string;
  otherCost: string;
  /** 百分数，如 12 表示 12% */
  marginPercent: string;
}

type FieldKey = keyof FormState;

const FIELDS: Array<{
  key: FieldKey;
  label: string;
  hint?: string;
  suffix: string;
  step: string;
}> = [
  { key: "goodsCost", label: "货值", hint: "按当前选择的细项合计", suffix: "元", step: "0.01" },
  { key: "freightCost", label: "运费", hint: "含送货运费", suffix: "元", step: "0.01" },
  { key: "taxCost", label: "税费", hint: "增值税及附加", suffix: "元", step: "0.01" },
  { key: "otherCost", label: "其他费用", hint: "包装、装卸、检测等", suffix: "元", step: "0.01" },
  { key: "marginPercent", label: "目标毛利率", hint: "0–90，建议 8–15", suffix: "%", step: "0.1" },
];

const EMPTY_FORM: FormState = {
  goodsCost: "",
  freightCost: "",
  taxCost: "",
  otherCost: "",
  marginPercent: "",
};

function amountText(value: string): number | null {
  if (value.trim() === "") return 0;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return null;
  return parsed;
}

function costToForm(cost: CostSheet): FormState {
  return {
    goodsCost: String(cost.goodsCost),
    freightCost: String(cost.freightCost),
    taxCost: String(cost.taxCost),
    otherCost: String(cost.otherCost),
    marginPercent: String(Math.round(cost.targetMargin * 10000) / 100),
  };
}

function validate(form: FormState): Partial<Record<FieldKey, string>> {
  const errors: Partial<Record<FieldKey, string>> = {};
  for (const field of FIELDS) {
    const raw = form[field.key].trim();
    if (raw === "") continue;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) {
      errors[field.key] = "请输入数字";
      continue;
    }
    if (parsed < 0) {
      errors[field.key] = "不能为负数";
      continue;
    }
    if (field.key === "marginPercent" && parsed > 90) {
      errors[field.key] = "毛利率需在 0–90% 之间";
    }
  }
  return errors;
}

function toNumber(value: string): number {
  const parsed = amountText(value);
  return parsed === null ? 0 : Math.max(parsed, 0);
}

function rawInfoFromDetail(
  detail: OpportunityDetail,
  cost: CostSheet | null,
  allQuotes: Array<{
    id: string;
    supplierId: string;
    supplierName: string;
    quotedTotal: number;
    finalCost: number;
    goodsCost: number;
    freightCost: number;
    taxCost: number;
    otherCost: number;
    taxIncluded?: boolean | null;
    status: string;
    isSelected: boolean;
    items: Array<{
      lineNo: number;
      name: string;
      spec: string;
      unit: string;
      qty: number;
      unitPrice: number;
      taxFactoryPrice?: number | null;
      taxFreightFee?: number | null;
      taxArrivalPrice?: number | null;
      taxIncluded?: boolean | null;
      taxRate: number | null;
      amount: number;
      remark: string;
      brand?: string;
      deliveryDate?: string;
      groupName?: string | null;
    }>;
  }> = [],
): ApprovalRawInfo {
  const fields: Record<string, string> = {};
  for (const [key, value] of Object.entries(detail.parsed?.fields ?? {})) {
    if (value === null || value === undefined || value === "") continue;
    fields[key] = String(value);
  }
  const material = detail.materialTable;
  const productColumns =
    material?.columns ?? ["序号", "产品名称", "规格型号", "单位", "数量", "备注"];
  const productRows = material
    ? material.rows.slice(0, 500)
    : detail.requirements.slice(0, 500).map((line) => [
        String(line.lineNo),
        line.name,
        line.spec || "",
        line.unit || "",
        String(line.qty ?? 0),
        line.remark || "",
      ]);
  const groups = detail.groupSelections.map((item) => ({
    groupName: item.groupName,
    supplierName: item.supplierName,
    amount: item.amount,
  }));
  const supplierName =
    groups.length > 0
      ? [...new Set(groups.map((item) => item.supplierName))].join("、")
      : detail.selectedQuote?.supplierName ?? null;
  const quote =
    detail.selectedQuote || groups.length > 0
      ? {
          supplierName,
          groups,
          items: (detail.selectedQuote?.items ?? []).map((item) => ({
            lineNo: item.lineNo,
            name: item.name,
            spec: item.spec,
            unit: item.unit,
            qty: item.qty,
            unitPrice: item.unitPrice,
            taxFactoryPrice: item.taxFactoryPrice,
            taxFreightFee: item.taxFreightFee,
            taxArrivalPrice: item.taxArrivalPrice,
            taxIncluded: item.taxIncluded,
            taxRate: item.taxRate,
            amount: item.amount,
            remark: item.remark,
            brand: item.brand,
            deliveryDate: item.deliveryDate,
            groupName: item.groupName ?? null,
          })),
        }
      : null;
  const selectedGroupNames = new Map<string, string[]>();
  for (const selection of detail.groupSelections) {
    const list = selectedGroupNames.get(selection.quoteId) ?? [];
    list.push(selection.groupName);
    selectedGroupNames.set(selection.quoteId, list);
  }
  const selectedIds = new Set<string>([
    ...detail.groupSelections.map((item) => item.quoteId),
    ...(detail.selectedQuoteId ? [detail.selectedQuoteId] : []),
  ]);
  const quotes = allQuotes
    .filter((item) => item.status !== "DRAFT")
    .map((item) => ({
      id: item.id,
      supplierId: item.supplierId,
      supplierName: item.supplierName,
      quotedTotal: item.quotedTotal,
      finalCost: item.finalCost,
      goodsCost: item.goodsCost,
      freightCost: item.freightCost,
      taxCost: item.taxCost,
      otherCost: item.otherCost,
      taxIncluded: item.taxIncluded ?? null,
      status: item.status,
      isSelected: selectedIds.has(item.id) || item.isSelected,
      selectedGroups: selectedGroupNames.get(item.id) ?? [],
      submittedForReview: false,
      items: item.items.map((line) => ({
        lineNo: line.lineNo,
        name: line.name,
        spec: line.spec,
        unit: line.unit,
        qty: line.qty,
        unitPrice: line.unitPrice,
        taxFactoryPrice: line.taxFactoryPrice,
        taxFreightFee: line.taxFreightFee,
        taxArrivalPrice: line.taxArrivalPrice,
        taxIncluded: line.taxIncluded,
        taxRate: line.taxRate,
        amount: line.amount,
        remark: line.remark,
        brand: line.brand,
        deliveryDate: line.deliveryDate,
        groupName: line.groupName ?? null,
      })),
    }));
  return {
    tender: {
      title: detail.title,
      purchaser: detail.purchaser,
      tenderCode: detail.tenderCode,
      projectCode: detail.projectCode,
      regionName: detail.regionName,
      categoryName: detail.categoryName,
      publishAt: detail.publishAt,
      bidDeadline: detail.bidDeadline,
      fields,
      productColumns,
      productRows,
      files: detail.files.map((file) => ({
        name: file.name,
        path: file.path,
        size: file.size,
      })),
    },
    quote,
    quotes,
    price: cost
      ? {
          goodsCost: cost.goodsCost,
          freightCost: cost.freightCost,
          taxCost: cost.taxCost,
          otherCost: cost.otherCost,
          landedCost: cost.landedCost,
          targetMargin: cost.targetMargin,
          suggestedPrice: cost.suggestedPrice,
        }
      : null,
  };
}

interface SelectedDetailRow {
  key: string;
  groupName: string;
  name: string;
  spec: string;
  unit: string;
  qty: number;
  taxFactoryPrice: number | null;
  taxFreightFee: number | null;
  unitPrice: number;
  amount: number;
  supplierName: string;
}

/** 从当前选定报价/物料组组合中提取细项，用于最终确认卡展示。 */
function selectedDetailRows(detail: OpportunityDetail): SelectedDetailRow[] {
  const selected = detail.selectedQuote;
  if (!selected) return [];
  const selectionByGroupId = new Map(
    detail.groupSelections.map((item) => [item.groupId, item]),
  );
  const selectionByGroupName = new Map(
    detail.groupSelections.map((item) => [item.groupName, item]),
  );
  const rows = selected.items.map((item, index): SelectedDetailRow => {
    const selection =
      (item.groupId ? selectionByGroupId.get(item.groupId) : undefined) ??
      (item.groupName ? selectionByGroupName.get(item.groupName) : undefined);
    const qty = Number.isFinite(item.qty) ? item.qty : 0;
    const unitPrice = Number.isFinite(item.unitPrice) ? item.unitPrice : 0;
    const amount = Number.isFinite(item.amount)
      ? item.amount
      : Math.round(qty * unitPrice * 100) / 100;
    return {
      key: `${item.groupId ?? item.groupName ?? "all"}-${item.lineNo}-${index}`,
      groupName: item.groupName ?? selection?.groupName ?? "",
      name: item.name,
      spec: item.spec,
      unit: item.unit,
      qty,
      taxFactoryPrice:
        item.taxFactoryPrice === null || item.taxFactoryPrice === undefined
          ? null
          : Number(item.taxFactoryPrice),
      taxFreightFee:
        item.taxFreightFee === null || item.taxFreightFee === undefined
          ? null
          : Number(item.taxFreightFee),
      unitPrice,
      amount,
      supplierName:
        selection?.supplierName ?? selected.supplierName ?? "未记录供应商",
    };
  });
  if (rows.length > 0) return rows;
  return detail.groupSelections.map((selection, index) => ({
    key: `group-${selection.groupId}-${index}`,
    groupName: selection.groupName,
    name: selection.groupName,
    spec: "",
    unit: "",
    qty: 0,
    taxFactoryPrice: null,
    taxFreightFee: null,
    unitPrice: 0,
    amount: selection.amount,
    supplierName: selection.supplierName,
  }));
}

function SkeletonBlock() {
  return (
    <div className="space-y-3">
      <div className="h-4 w-32 animate-pulse rounded bg-line" />
      <div className="grid grid-cols-2 gap-3">
        {Array.from({ length: 5 }).map((_, index) => (
          <div key={index} className="space-y-2">
            <div className="h-3 w-16 animate-pulse rounded bg-line" />
            <div className="h-9 animate-pulse rounded-md bg-line" />
          </div>
        ))}
      </div>
      <div className="h-16 animate-pulse rounded-card bg-line/70" />
    </div>
  );
}

export default function CostPage() {
  const params = useParams<{ id: string }>();
  const id = Array.isArray(params?.id) ? params.id[0] : (params?.id ?? "");
  const router = useRouter();
  const { show } = useToast();

  const [cost, setCost] = useState<CostSheet | null>(null);
  const [opportunity, setOpportunity] = useState<OpportunityBrief | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [saving, setSaving] = useState(false);
  const [signing, setSigning] = useState(false);
  const [touched, setTouched] = useState<Partial<Record<FieldKey, boolean>>>({});
  const [approvalSubmitted, setApprovalSubmitted] = useState(false);
  const [currentUser, setCurrentUser] = useState<DemoUser | null>(null);
  const [approvalBusy, setApprovalBusy] = useState(false);
  const [missingSuppliers, setMissingSuppliers] = useState<Array<{ id: string; name: string }>>([]);
  const [supplierConfirmed, setSupplierConfirmed] = useState(false);
  const [productConfirmed, setProductConfirmed] = useState(false);
  const [submitConfirmOpen, setSubmitConfirmOpen] = useState(false);
  const [marginAdvice, setMarginAdvice] = useState<MarginAdvice | null>(null);
  const [marginAdviceLoading, setMarginAdviceLoading] = useState(false);
  const [rawInfoDetail, setRawInfoDetail] = useState<ApprovalRawInfo | null>(null);
  const [selectedRows, setSelectedRows] = useState<SelectedDetailRow[]>([]);
  const [quoteAdjustOpen, setQuoteAdjustOpen] = useState(false);
  const [reopenOpen, setReopenOpen] = useState(false);

  useEffect(() => {
    setCurrentUser(readDemoUser());
  }, []);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);

    Promise.all([
      fetchCost({ opportunityId: id }),
      getOpportunity({ id }).catch(() => null),
      listQuotes({ opportunityId: id }).catch(() => null),
    ])
      .then(([costResult, opportunityResult, quotesResult]) => {
        if (!alive) return;

        if (costResult.ok) {
          const next = toCostSheet(costResult.data, id);
          setCost(next);
          setForm(costToForm(next));
          setApprovalSubmitted(Boolean(next.pendingApprovalId));
        } else {
          setCost(null);
          setError(costResult.error);
        }

        if (opportunityResult && opportunityResult.ok) {
          const detail = opportunityResult.data;
          const allQuotes =
            quotesResult && quotesResult.ok ? quotesResult.data : [];
          setRawInfoDetail(rawInfoFromDetail(detail, null, allQuotes));
          setSelectedRows(selectedDetailRows(detail));
          setOpportunity({
            title: detail.title,
            stage: detail.stage,
            selectedSupplierName: detail.selectedQuote?.supplierName ?? null,
            groupedInquiry: (detail.inquiryGroups?.length ?? 0) > 0,
          });
        }
      })
      .catch(() => {
        if (alive) {
          setCost(null);
          setError("最终确认卡加载失败，请稍后重试");
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [id, reloadToken]);

  const reload = useCallback(() => setReloadToken((token) => token + 1), []);

  const signed = Boolean(
    cost?.signedAt || (opportunity && SIGNED_STAGES.includes(opportunity.stage)),
  );
  const rawInfoWithPrice = useMemo<ApprovalRawInfo | null>(() => {
    if (!rawInfoDetail) return null;
    const reviewSubmitted = Boolean(
      approvalSubmitted ||
        cost?.signedAt ||
        (opportunity &&
          ["VERIFIED", ...SIGNED_STAGES].includes(opportunity.stage)),
    );
    return {
      ...rawInfoDetail,
      quotes: rawInfoDetail.quotes.map((quote) => ({
        ...quote,
        submittedForReview: reviewSubmitted,
      })),
      price: cost
        ? {
            goodsCost: cost.goodsCost,
            freightCost: cost.freightCost,
            taxCost: cost.taxCost,
            otherCost: cost.otherCost,
            landedCost: cost.landedCost,
            targetMargin: cost.targetMargin,
            suggestedPrice: cost.suggestedPrice,
          }
        : rawInfoDetail.price,
    };
  }, [approvalSubmitted, cost, opportunity, rawInfoDetail]);

  const errors = validate(form);
  const hasErrors = Object.keys(errors).length > 0;

  // 实时计算：落地成本 + 建议报价
  const computed = useMemo(() => {
    const goods = toNumber(form.goodsCost);
    const freight = toNumber(form.freightCost);
    const tax = toNumber(form.taxCost);
    const other = toNumber(form.otherCost);
    const landed = goods + freight + tax + other;
    const marginPct = Math.min(Math.max(toNumber(form.marginPercent), 0), 90);
    const margin = marginPct / 100;
    const suggested = margin >= 0.9 ? landed / 0.1 : landed / (1 - margin);
    return {
      goods,
      freight,
      tax,
      other,
      landed: Math.round(landed * 100) / 100,
      margin,
      marginPct,
      suggested: Math.round(suggested * 100) / 100,
    };
  }, [form]);

  // 是否有未保存修改（用于签署前置校验）
  const dirty = useMemo(() => {
    if (!cost) return false;
    const savedMarginPct = Math.round(cost.targetMargin * 10000) / 100;
    return (
      toNumber(form.goodsCost) !== cost.goodsCost ||
      toNumber(form.freightCost) !== cost.freightCost ||
      toNumber(form.taxCost) !== cost.taxCost ||
      toNumber(form.otherCost) !== cost.otherCost ||
      computed.marginPct !== savedMarginPct
    );
  }, [computed.marginPct, cost, form]);

  const setField = useCallback((key: FieldKey, value: string) => {
    setForm((current) => ({ ...current, [key]: value }));
  }, []);

  const saveCostForm = useCallback(
    async (silent = false): Promise<boolean> => {
      setTouched({ goodsCost: true, freightCost: true, taxCost: true, otherCost: true, marginPercent: true });
      if (hasErrors) {
        if (!silent) show("请先修正表单中的错误再保存", "error");
        return false;
      }

      const payload: SaveCostInput = {
        opportunityId: id,
        goodsCost: toNumber(form.goodsCost),
        freightCost: toNumber(form.freightCost),
        taxCost: toNumber(form.taxCost),
        otherCost: toNumber(form.otherCost),
        targetMargin: computed.margin,
      };

      setSaving(true);
      try {
        const result = await persistCost(payload);
        if (result.ok) {
          setCost((current) => {
            const next = toCostSheet(result.data, id);
            return current
              ? {
                  ...current,
                  ...next,
                  supplierId: next.supplierId ?? current.supplierId,
                  supplierName: next.supplierName ?? current.supplierName,
                  quoteId: next.quoteId ?? current.quoteId,
                }
              : next;
          });
          setForm(costToForm(toCostSheet(result.data, id)));
          setTouched({});
          if (!silent) show("最终确认卡已保存");
          router.refresh();
          return true;
        }
        show(result.error, "error");
        return false;
      } catch {
        show("最终确认卡保存失败，请稍后重试", "error");
        return false;
      } finally {
        setSaving(false);
      }
    },
    [computed.margin, form, hasErrors, id, router, show],
  );

  const handleSave = useCallback(async () => {
    await saveCostForm(false);
  }, [saveCostForm]);

  const handleSign = useCallback(async () => {
    if (!cost) return;
    if (hasErrors) {
      show("请先修正表单中的错误再提交", "error");
      return;
    }

    setSigning(true);
    try {
      // 未落库或有改动时，先保存当前表单再提交，避免核价用的是旧数据。
      if (!cost.persisted || dirty) {
        const saved = await saveCostForm(true);
        if (!saved) return;
      }

      const user = readDemoUser();
      const result = await submitCostApproval({
        opportunityId: id,
        actorId: user?.id,
      });
      if (result.ok) {
        setMissingSuppliers([]);
        setApprovalSubmitted(true);
        setOpportunity((current) =>
          current ? { ...current, stage: result.data.stage } : current,
        );
        show("已提交核价审批");
        router.refresh();
        reload();
      } else if (result.code === "MISSING_SUPPLIER_PHOTOS" && result.missingSuppliers?.length) {
        setMissingSuppliers(result.missingSuppliers);
      } else {
        show(result.error, "error");
      }
    } catch {
      show("提交核价审批失败，请稍后重试", "error");
    } finally {
      setSigning(false);
    }
  }, [computed.landed, computed.suggested, cost, dirty, hasErrors, id, opportunity, reload, router, saveCostForm, show]);

  const isApprover = canApproveBid(currentUser?.role);
  const isBidLead =
    currentUser?.role === "BID_LEAD" || currentUser?.role === "ADMIN";
  const locked = Boolean(signed || approvalSubmitted);

  const refreshMarginAdvice = useCallback(async () => {
    setMarginAdviceLoading(true);
    try {
      const generated = await generateMarginAdvice({
        opportunityId: id,
        actorId: readDemoUser()?.id,
      });
      if (generated.ok) setMarginAdvice(generated.data);
      else show(generated.error, "error");
    } catch {
      show("毛利率推荐失败，请稍后重试", "error");
    } finally {
      setMarginAdviceLoading(false);
    }
  }, [id, show]);

  useEffect(() => {
    if (!id || loading || !currentUser) return;
    let alive = true;
    setMarginAdviceLoading(true);
    getMarginAdvice({ opportunityId: id })
      .then(async (cached) => {
        if (!alive) return;
        if (cached.ok && cached.data) {
          setMarginAdvice(cached.data);
          return;
        }
        const generated = await generateMarginAdvice({
          opportunityId: id,
          actorId: readDemoUser()?.id,
        });
        if (!alive) return;
        if (generated.ok) setMarginAdvice(generated.data);
      })
      .catch(() => {
        if (alive) show("毛利率推荐失败，请稍后重试", "error");
      })
      .finally(() => {
        if (alive) setMarginAdviceLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [
    approvalSubmitted,
    currentUser,
    id,
    isApprover,
    loading,
    show,
    signed,
  ]);

  const approvalChecksReady = supplierConfirmed && productConfirmed;

  const handleApproveApproval = useCallback(async () => {
    if (!cost?.pendingApprovalId) return;
    if (!supplierConfirmed || !productConfirmed) {
      show("请先完成供应商确认和产品一致性确认", "error");
      return;
    }
    const user = readDemoUser();
    if (!user) {
      show("请先登录后再审批", "error");
      return;
    }
    const confirmed = window.confirm(
      "确认通过本次最终核价？通过后会锁定投标价并进入「投递」。",
    );
    if (!confirmed) return;

    setApprovalBusy(true);
    try {
      const result = await approveApproval({
        approvalId: cost.pendingApprovalId,
        actorId: user.id,
      });
      if (result.ok) {
        show("核价已通过");
        router.refresh();
        reload();
      } else {
        show(result.error, "error");
      }
    } catch {
      show("审批失败，请稍后重试", "error");
    } finally {
      setApprovalBusy(false);
    }
  }, [cost?.pendingApprovalId, productConfirmed, reload, router, show, supplierConfirmed]);

  // ------------------------------------------------------------
  // 三态
  // ------------------------------------------------------------

  if (loading) {
    return (
      <div className="grid grid-cols-3 gap-4">
        <section className="card col-span-2 px-5 py-4">
          <SkeletonBlock />
        </section>
        <aside className="card px-5 py-4">
          <SkeletonBlock />
        </aside>
      </div>
    );
  }

  if (error) {
    return (
      <div className="card">
        <ErrorState
          title="最终确认卡加载失败"
          description={error}
          action={
            <>
              <Button variant="secondary" onClick={reload}>
                重试
              </Button>
              <Link href={`/opportunities/${id}`} className={buttonClass({ variant: "ghost" })}>
                返回立项
              </Link>
            </>
          }
        />
      </div>
    );
  }

  if (!cost || !cost.supplierId) {
    return (
      <div className="card">
        <EmptyState
          title="还没有完成定商"
          description="请先在定商页查看推荐并选择供应商组合，完成后再进入核实。"
          action={
            <Link href={`/opportunities/${id}/selection`} className={buttonClass()}>
              去定商
            </Link>
          }
        />
      </div>
    );
  }

  const supplierName =
    cost.supplierName ?? opportunity?.selectedSupplierName ?? "未记录供应商名称";
  const stage = opportunity?.stage ?? (signed ? "PRICED" : "SUPPLIER_SELECTED");
  return (
    <>
      {/* 顶部摘要：供应商 / 阶段 / 签署状态 */}
      <section className="card mb-4 flex flex-wrap items-start justify-between gap-3 px-5 py-3.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <StatusTag kind="stage" value={stage} />
            <span className="text-[13px] font-medium text-ink">
              {supplierName}
            </span>
            {signed ? (
              <span className="inline-flex h-6 items-center gap-1 rounded-md bg-status-ok/10 px-2 text-[12px] font-medium leading-none text-status-ok">
                <span className="h-1.5 w-1.5 rounded-full bg-status-ok" />
                最终确认卡已签署
              </span>
            ) : approvalSubmitted ? (
              <span className="inline-flex h-6 items-center gap-1 rounded-md bg-status-warn/10 px-2 text-[12px] font-medium leading-none text-status-warn">
                <span className="h-1.5 w-1.5 rounded-full bg-status-warn" />
                待核价审批
              </span>
            ) : (
              <span className="inline-flex h-6 items-center gap-1 rounded-md bg-status-warn/10 px-2 text-[12px] font-medium leading-none text-status-warn">
                <span className="h-1.5 w-1.5 rounded-full bg-status-warn" />
                待签署
              </span>
            )}
          </div>

        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {isApprover && signed && (stage === "PRICED" || stage === "DOC_READY") ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setReopenOpen(true)}
              disabled={saving || signing || approvalBusy}
            >
              修改审批结果
            </Button>
          ) : null}
          <Button variant="secondary" size="sm" onClick={reload} disabled={saving || signing}>
            刷新
          </Button>
          {isModuleUnlocked("documents", { stage }) ? (
            <Link
              href={`/opportunities/${id}/documents`}
              className={buttonClass({ variant: "secondary", size: "sm" })}
            >
              去投递
            </Link>
          ) : (
            <Tooltip content={moduleLockHint("documents", { stage })}>
              <span className="inline-flex">
                <Button variant="secondary" size="sm" disabled>
                  去投递
                </Button>
              </span>
            </Tooltip>
          )}
        </div>
      </section>

      <div className="space-y-4">
        {/* 表单 */}
        <section className="card px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-semibold text-ink">
                {approvalSubmitted && isApprover ? "核价审批" : "最终确认卡"}
              </h2>
              <p className="mt-0.5 text-[12px] leading-5 text-ink-muted">
                {signed
                  ? "已签署，金额只读；如需调整需重新签署。"
                  : approvalSubmitted && isApprover
                    ? "审批期间金额只读。通过后进入投递，也可以按更正后的成本直接通过。"
                    : "填写落地成本与目标毛利率，保存后可签署。"}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {signed && cost.signedAt ? (
                <span className="text-[12px] text-ink-muted">
                  签署于 <span className="tabular-nums text-ink">{formatDateTime(cost.signedAt)}</span>
                  <span className="mx-1 text-ink-faint">·</span>
                  {cost.signedBy ?? "当前用户"}
                </span>
              ) : null}
              {!signed && approvalSubmitted && isApprover && cost?.pendingApprovalId ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setQuoteAdjustOpen(true)}
                  disabled={approvalBusy || saving || signing}
                >
                  录入新报价并组合
                </Button>
              ) : null}
            </div>
          </div>

          {selectedRows.length > 0 ? (
            <div className="mt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-[13px] font-semibold text-ink">当前选择细项</h3>
                  <p className="mt-0.5 text-[12px] text-ink-muted">
                    共 {selectedRows.length} 项，细项合计{" "}
                    <Money
                      value={Math.round(
                        selectedRows.reduce((sum, row) => sum + row.amount, 0) * 100,
                      ) / 100}
                      className="text-[12px] font-medium text-ink"
                    />
                    ，货值按当前选择细项展示。
                  </p>
                </div>
              </div>
              <div className="mt-2 max-h-[280px] overflow-auto rounded-card border border-line bg-white">
                <table className="w-full min-w-[1080px] border-collapse text-left text-[12px]">
                  <thead className="sticky top-0 bg-surface text-ink-muted">
                    <tr>
                      <th className="px-2 py-1.5 font-medium">物料组</th>
                      <th className="px-2 py-1.5 font-medium">产品名称</th>
                      <th className="px-2 py-1.5 font-medium">规格型号</th>
                      <th className="px-2 py-1.5 font-medium">单位</th>
                      <th className="px-2 py-1.5 text-right font-medium">数量</th>
                      <th className="px-2 py-1.5 text-right font-medium">含税出厂</th>
                      <th className="px-2 py-1.5 text-right font-medium">含税运杂费</th>
                      <th className="px-2 py-1.5 text-right font-medium">含税到站价</th>
                      <th className="px-2 py-1.5 text-right font-medium">小计</th>
                      <th className="px-2 py-1.5 font-medium">供应商</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {selectedRows.map((row) => (
                      <tr key={row.key}>
                        <td className="px-2 py-1.5 text-ink-muted">
                          {row.groupName || "整单"}
                        </td>
                        <td className="px-2 py-1.5 text-ink">{row.name}</td>
                        <td className="px-2 py-1.5 text-ink-muted">
                          {row.spec || "—"}
                        </td>
                        <td className="px-2 py-1.5 text-ink-muted">
                          {row.unit || "—"}
                        </td>
                        <td className="px-2 py-1.5 text-right tabular-nums text-ink">
                          {row.qty}
                        </td>
                        <td className="px-2 py-1.5 text-right tabular-nums text-ink">
                          {row.taxFactoryPrice === null || !Number.isFinite(row.taxFactoryPrice) ? (
                            "—"
                          ) : (
                            <Money value={row.taxFactoryPrice} className="text-[12px] text-ink" />
                          )}
                        </td>
                        <td className="px-2 py-1.5 text-right tabular-nums text-ink">
                          {row.taxFreightFee === null || !Number.isFinite(row.taxFreightFee) ? (
                            "—"
                          ) : (
                            <Money value={row.taxFreightFee} className="text-[12px] text-ink" />
                          )}
                        </td>
                        <td className="px-2 py-1.5 text-right tabular-nums text-ink">
                          <Money value={row.unitPrice} className="text-[12px] text-ink" />
                        </td>
                        <td className="px-2 py-1.5 text-right tabular-nums text-ink">
                          <Money value={row.amount} className="text-[12px] text-ink" />
                        </td>
                        <td className="px-2 py-1.5 text-ink-muted">
                          {row.supplierName}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3">
            {FIELDS.map((field) => {
              const invalid = touched[field.key] && errors[field.key];
              const input = (
                <div>
                  <label
                    htmlFor={`cost-${field.key}`}
                    className="flex items-center justify-between text-[12px] font-medium text-ink"
                  >
                    <span>{field.label}</span>
                    <span className="font-normal text-ink-faint">{field.suffix}</span>
                  </label>
                  <div className="relative mt-1.5">
                    <input
                      id={`cost-${field.key}`}
                      type="number"
                      inputMode="decimal"
                      min={0}
                      max={field.key === "marginPercent" ? 90 : undefined}
                      step={field.step}
                      value={form[field.key]}
                      readOnly={locked}
                      disabled={saving || signing || approvalBusy || locked}
                      aria-invalid={invalid ? true : undefined}
                      onChange={(event) => setField(field.key, event.target.value)}
                      onBlur={() => {
                        setTouched((current) => ({ ...current, [field.key]: true }));
                        const parsed = Number(form[field.key]);
                        if (form[field.key].trim() !== "" && Number.isFinite(parsed) && parsed < 0) {
                          setField(field.key, "0");
                        }
                      }}
                      className={`input pr-10 tabular-nums ${
                        invalid ? "border-status-danger focus:border-status-danger" : ""
                      } ${signed ? "bg-surface text-ink-muted" : ""}`}
                    />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[12px] text-ink-faint">
                      {field.suffix}
                    </span>
                  </div>
                  {invalid ? (
                    <p className="mt-1 text-[11px] leading-4 text-status-danger">{errors[field.key]}</p>
                  ) : field.hint ? (
                    <p className="mt-1 text-[11px] leading-4 text-ink-faint">{field.hint}</p>
                  ) : null}
                </div>
              );
              if (field.key === "marginPercent") {
                return (
                  <div key={field.key} className="col-span-2 grid grid-cols-2 items-start gap-4">
                    {input}
                    <MarginAdviceCard
                      advice={marginAdvice}
                      loading={marginAdviceLoading}
                      locked={locked}
                      onApply={(percent) => setField("marginPercent", String(percent))}
                      onRefresh={() => void refreshMarginAdvice()}
                    />
                  </div>
                );
              }
              return <div key={field.key}>{input}</div>;
            })}
          </div>

          {/* 实时计算条 */}
          <div className="mt-4 grid grid-cols-3 gap-3 rounded-card border border-line bg-surface/60 px-4 py-3">
            <div>
              <p className="text-[12px] text-ink-muted">落地成本</p>
              <Money value={computed.landed} className="mt-1 block text-[18px] font-semibold text-ink" />
            </div>
            <div>
              <p className="text-[12px] text-ink-muted">目标毛利率</p>
              <p className="mt-1 text-[18px] font-semibold tabular-nums text-ink">
                {computed.marginPct.toFixed(1)}%
              </p>
            </div>
            <div>
              <p className="text-[12px] text-ink-muted">建议报价</p>
              <Money value={computed.suggested} className="mt-1 block text-[18px] font-semibold text-brand" />
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
            <p className="text-[12px] leading-5 text-ink-muted">
              {signed
                ? "修改金额需重新签署，重新签署会覆盖原签署记录。"
                : approvalSubmitted
                  ? isApprover
                    ? approvalChecksReady
                      ? "两项都已确认，可以审批通过。通过后锁定投标价并进入投递。"
                      : "请先确认供应商和产品一致性，两项都确认后才能审批通过。"
                    : "已提交核价，等待投标负责人或部门负责人审批；审批期间最终确认卡只读。"
                  : "保存只落库不推进阶段；提交核价并经审批后，才进入「投递」。"}
            </p>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                variant="secondary"
                onClick={handleSave}
                disabled={locked || saving || signing || approvalBusy}
              >
                {saving ? "保存中…" : "保存最终确认卡"}
              </Button>

              {signed ? (
                <Tooltip content="最终核价已通过，最终确认卡已签署">
                  <Button disabled>核价已通过</Button>
                </Tooltip>
              ) : approvalSubmitted && isApprover && cost?.pendingApprovalId ? (
                <>
                  <ApprovalConfirmations
                    supplierConfirmed={supplierConfirmed}
                    productConfirmed={productConfirmed}
                    onToggleSupplier={() => setSupplierConfirmed((current) => !current)}
                    onToggleProduct={() => setProductConfirmed((current) => !current)}
                  />
                  <ApprovalCorrectionButton
                    approvalId={cost.pendingApprovalId}
                    title={opportunity?.title ?? "当前商机"}
                    cost={{
                      goodsCost: cost.goodsCost,
                      freightCost: cost.freightCost,
                      taxCost: cost.taxCost,
                      otherCost: cost.otherCost,
                      targetMargin: cost.targetMargin,
                    }}
                    onSuccess={() => {
                      router.refresh();
                      reload();
                    }}
                  />
                  {approvalChecksReady ? (
                    <Button
                      onClick={handleApproveApproval}
                      disabled={approvalBusy || saving || signing}
                    >
                      {approvalBusy ? "处理中…" : "审批通过"}
                    </Button>
                  ) : (
                    <Tooltip content="请先完成供应商确认和产品一致性确认">
                      <span className="inline-flex">
                        <Button disabled>审批通过</Button>
                      </span>
                    </Tooltip>
                  )}
                </>
              ) : approvalSubmitted ? (
                <Tooltip content="等待审批">
                  <Button disabled>等待审批</Button>
                </Tooltip>
              ) : isBidLead ? (
                <Tooltip content="核价由业务员提交，由投标负责人或部门负责人审批">
                  <Button variant="secondary" disabled>
                    等待业务员提交核价
                  </Button>
                </Tooltip>
              ) : dirty ? (
                <Tooltip content="有未保存的修改，请先保存最终确认卡">
                  <Button disabled>提交核价审批</Button>
                </Tooltip>
              ) : hasErrors ? (
                <Tooltip content="表单存在错误项，请先修正">
                  <Button disabled>提交核价审批</Button>
                </Tooltip>
              ) : (
                <Button
                  onClick={() => setSubmitConfirmOpen(true)}
                  disabled={signing || saving}
                >
                  {signing ? "提交中…" : "提交核价审批"}
                </Button>
              )}
            </div>
          </div>

          {signed && cost.signedAt ? (
            <p className="mt-3 rounded-card border border-status-ok/30 bg-status-ok/5 px-3 py-2 text-[12px] leading-5 text-ink">
              已由 <span className="font-medium">{cost.signedBy ?? "当前用户"}</span> 于{" "}
              <span className="tabular-nums">{formatDateTime(cost.signedAt)}</span> 签署；
              后续可在「投递」中生成报价文件并完成投标。
            </p>
          ) : null}
        </section>

      </div>
      {rawInfoWithPrice ? (
        <div className="card mt-4 px-5 py-4">
          <ApprovalRawInfoPanel info={rawInfoWithPrice} />
        </div>
      ) : null}
      {reopenOpen ? (
        <ReopenApprovalDialog
          opportunityId={id}
          title={opportunity?.title ?? "当前商机"}
          cost={
            cost
              ? {
                  landedCost: cost.landedCost,
                  targetMargin: cost.targetMargin,
                  suggestedPrice: cost.suggestedPrice,
                }
              : null
          }
          onClose={() => setReopenOpen(false)}
          onApplied={() => {
            setSupplierConfirmed(false);
            setProductConfirmed(false);
            setReloadToken((token) => token + 1);
            router.refresh();
          }}
        />
      ) : null}
      {quoteAdjustOpen ? (
        <LeadQuoteAdjustDialog
          opportunityId={id}
          targetMargin={cost?.targetMargin ?? computed.margin}
          onClose={() => setQuoteAdjustOpen(false)}
          onApplied={() => {
            setSupplierConfirmed(false);
            setProductConfirmed(false);
            setReloadToken((token) => token + 1);
            router.refresh();
          }}
        />
      ) : null}
      <SubmitApprovalConfirmDialog
        open={submitConfirmOpen}
        supplierName={cost.supplierName ?? opportunity?.selectedSupplierName ?? "未记录供应商"}
        landedCost={computed.landed}
        suggestedPrice={computed.suggested}
        submitting={signing}
        onClose={() => {
          if (!signing) setSubmitConfirmOpen(false);
        }}
        onConfirm={() => {
          setSubmitConfirmOpen(false);
          void handleSign();
        }}
      />
      {missingSuppliers.length > 0 ? (
        <SupplierPhotoGapDialog
          suppliers={missingSuppliers}
          onClose={() => {
            if (signing) return;
            setMissingSuppliers([]);
          }}
          onSaved={() => handleSign()}
        />
      ) : null}
    </>
  );
}
