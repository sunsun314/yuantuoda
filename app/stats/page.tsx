import { redirect } from "next/navigation";

/** 统计面板暂时下线；旧页面已归档到 app/_archive/stats。 */
export default function StatsPage() {
  redirect("/");
}
