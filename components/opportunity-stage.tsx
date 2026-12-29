"use client";

import { usePathname } from "next/navigation";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { getOpportunity } from "@/lib/actions/opportunity";

export interface OpportunityWorkflowValue {
  stage: string;
  validQuoteCount: number;
  /** 是否已采用报价/供应商组合 */
  hasSelection: boolean;
  /** 路径刚切换、还没拿到最新阶段时为 true，避免先闪一下锁定态 */
  checking: boolean;
}

const OpportunityStageContext = createContext<OpportunityWorkflowValue>({
  stage: "NEW",
  validQuoteCount: 0,
  hasSelection: false,
  checking: false,
});

/**
 * 商机阶段上下文。
 * 布局不会在子路由切换时重新渲染，所以这里在 pathname 变化时重新拉一次阶段，
 * 保证「发送询价后进入报价页」「录入报价后解锁报价推荐」等场景立即生效。
 */
export function OpportunityStageProvider({
  id,
  initialStage,
  initialValidQuoteCount,
  initialHasSelection,
  children,
}: {
  id: string;
  initialStage: string;
  initialValidQuoteCount: number;
  initialHasSelection: boolean;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [state, setState] = useState({
    stage: initialStage,
    validQuoteCount: initialValidQuoteCount,
    hasSelection: initialHasSelection,
  });
  const [checkedPath, setCheckedPath] = useState(pathname);

  // router.refresh 后布局会传入新值
  useEffect(() => {
    setState({
      stage: initialStage,
      validQuoteCount: initialValidQuoteCount,
      hasSelection: initialHasSelection,
    });
  }, [initialStage, initialValidQuoteCount, initialHasSelection]);

  useEffect(() => {
    let alive = true;
    getOpportunity({ id })
      .then((result) => {
        if (!alive) return;
        if (result.ok) {
          setState({
            stage: result.data.stage,
            validQuoteCount: result.data.validQuoteCount,
            hasSelection: Boolean(result.data.selectedQuote),
          });
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (alive) setCheckedPath(pathname);
      });

    return () => {
      alive = false;
    };
  }, [id, pathname]);

  const value = useMemo<OpportunityWorkflowValue>(
    () => ({
      stage: state.stage,
      validQuoteCount: state.validQuoteCount,
      hasSelection: state.hasSelection,
      checking: pathname !== checkedPath,
    }),
    [
      checkedPath,
      pathname,
      state.hasSelection,
      state.stage,
      state.validQuoteCount,
    ],
  );

  return (
    <OpportunityStageContext.Provider value={value}>
      {children}
    </OpportunityStageContext.Provider>
  );
}

export function useOpportunityWorkflow(): OpportunityWorkflowValue {
  return useContext(OpportunityStageContext);
}
