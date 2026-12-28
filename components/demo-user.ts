// Demo 登录态只存在 localStorage，不做真实鉴权。

export const DEMO_USER_STORAGE_KEY = "bidops.demo.user";

export type DemoUser = {
  id: string;
  username: string;
  name: string;
  role: "BIDDER" | "MANAGER" | string;
};

export const DEFAULT_DEMO_USER: DemoUser = {
  id: "1",
  username: "demo",
  name: "张伟",
  role: "BIDDER",
};

export const DEMO_ACCOUNTS: Array<{
  id: string;
  username: string;
  password: string;
  name: string;
  role: DemoUser["role"];
  roleLabel: string;
}> = [
  { id: "1", username: "demo", password: "demo123", name: "张伟", role: "BIDDER", roleLabel: "业务员" },
  { id: "2", username: "manager", password: "demo123", name: "李静", role: "MANAGER", roleLabel: "部门负责人" },
  { id: "3", username: "bidlead", password: "demo123", name: "王专家", role: "BID_LEAD", roleLabel: "投标负责人" },
];

export const ROLE_LABELS: Record<string, string> = {
  BIDDER: "业务员",
  SOURCING: "寻源",
  BID_LEAD: "投标负责人",
  MANAGER: "部门负责人",
  ADMIN: "管理员",
};

export function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role;
}

/** 核实只给投标负责人和管理角色，业务员不进入这一页。 */
export function canViewCostModule(role: string | null | undefined): boolean {
  return role === "BID_LEAD" || role === "MANAGER" || role === "ADMIN";
}

/** 核价/立项审批及审批后调整：部门负责人覆盖投标负责人权限。 */
export function canApproveBid(role: string | null | undefined): boolean {
  return role === "BID_LEAD" || role === "MANAGER" || role === "ADMIN";
}

/** AI 复盘建议：普通业务员不可见，其他角色可见。 */
export function canViewBidReviewAdvice(role: string | null | undefined): boolean {
  return Boolean(role) && role !== "BIDDER";
}

export function readDemoUser(): DemoUser | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(DEMO_USER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DemoUser>;
    if (!parsed.username || !parsed.name || !parsed.role) return null;
    return {
      id: parsed.id ?? (parsed.username === "manager" ? "2" : "1"),
      username: parsed.username,
      name: parsed.name,
      role: parsed.role,
    };
  } catch {
    return null;
  }
}

export function writeDemoUser(user: DemoUser): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(DEMO_USER_STORAGE_KEY, JSON.stringify(user));
}

export function clearDemoUser(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(DEMO_USER_STORAGE_KEY);
}
