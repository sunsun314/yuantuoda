"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/button";
import {
  DEMO_ACCOUNTS,
  readDemoUser,
  writeDemoUser,
  type DemoUser,
} from "@/components/demo-user";
import { login } from "@/lib/actions/auth";

export default function LoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [currentUser, setCurrentUser] = useState<DemoUser | null>(null);

  useEffect(() => {
    setCurrentUser(readDemoUser());
  }, []);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");

    if (!username.trim() || !password) {
      setError("请输入账号和密码");
      return;
    }

    setSubmitting(true);
    login({ username: username.trim(), password })
      .then((result) => {
        if (!result.ok) {
          setError(result.error);
          return;
        }
        writeDemoUser({
          id: result.data.id,
          username: result.data.username,
          name: result.data.displayName,
          role: result.data.role,
        });
        router.push("/");
      })
      .catch(() => setError("登录失败，请稍后重试"))
      .finally(() => setSubmitting(false));
  };

  const fillAccount = (account: (typeof DEMO_ACCOUNTS)[number]) => {
    setUsername(account.username);
    setPassword(account.password);
    setError("");
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-surface px-6 py-10">
      <div className="grid w-full max-w-[1040px] items-center gap-10 lg:grid-cols-[1.05fr_0.95fr]">
        <div className="hidden lg:block">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-md bg-brand text-[18px] font-semibold text-white">
              标
            </span>
            <div>
              <div className="text-[18px] font-semibold leading-6 text-ink">投标作业系统</div>
              <div className="text-[12px] tracking-wide text-ink-faint">BID OPS · DEMO v0.2</div>
            </div>
          </div>

          <h2 className="mt-10 text-[26px] font-semibold leading-9 text-ink">
            一个标从进来到投出去
            <br />
            在同一个系统里走完
          </h2>
          <p className="mt-3 max-w-md text-[14px] leading-7 text-ink-muted">
            标讯解析、商机流转、供应商匹配、询价比价、报价文件与操作日志，用真实页面演示完整作业链路。
          </p>

          <div className="mt-8 grid max-w-md grid-cols-3 gap-3">
            {[
              { title: "标讯解析", desc: "字段与原文对照" },
              { title: "商机流转", desc: "阶段与门禁" },
              { title: "询价比价", desc: "统一落地成本" },
            ].map((item) => (
              <div key={item.title} className="rounded-card border border-line bg-white px-3 py-3">
                <div className="text-[13px] font-medium text-ink">{item.title}</div>
                <div className="mt-1 text-[11px] leading-4 text-ink-muted">{item.desc}</div>
              </div>
            ))}
          </div>

          <p className="mt-8 text-[12px] text-ink-faint">
            演示环境 · 数据为种子数据 · 不做真实鉴权
          </p>
        </div>

        <div className="card w-full p-7">
          <div className="flex items-center gap-2 lg:hidden">
            <span className="flex h-8 w-8 items-center justify-center rounded-md bg-brand text-[15px] font-semibold text-white">
              标
            </span>
            <span className="text-[15px] font-semibold text-ink">投标作业系统 Demo</span>
          </div>

          <h1 className="mt-1 text-[20px] font-semibold leading-7 text-ink">登录演示环境</h1>
          <p className="mt-1 text-[13px] leading-5 text-ink-muted">
            使用演示账号进入，页面状态与操作会保留在本地。
          </p>

          {currentUser ? (
            <div className="mt-4 rounded-md border border-brand/20 bg-brand-soft px-3 py-2 text-[12px] leading-5 text-brand">
              当前本地已登录为 {currentUser.name}，可直接登录覆盖。
            </div>
          ) : null}

          <form className="mt-5 space-y-4" onSubmit={submit} noValidate>
            <label className="block">
              <span className="mb-1.5 block text-[13px] font-medium text-ink">账号</span>
              <input
                className="input h-10"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="demo"
                autoComplete="username"
                disabled={submitting}
              />
            </label>

            <label className="block">
              <span className="mb-1.5 block text-[13px] font-medium text-ink">密码</span>
              <input
                className="input h-10"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="demo123"
                autoComplete="current-password"
                disabled={submitting}
              />
            </label>

            {error ? (
              <div
                role="alert"
                className="rounded-md border border-status-danger/20 bg-status-danger/5 px-3 py-2 text-[13px] leading-5 text-status-danger"
              >
                {error}
              </div>
            ) : null}

            <Button type="submit" className="h-10 w-full" disabled={submitting}>
              {submitting ? "登录中…" : "登录"}
            </Button>
          </form>

          <div className="mt-6 border-t border-line pt-4">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-medium text-ink-muted">演示账号</span>
              <span className="text-[11px] text-ink-faint">点击填入</span>
            </div>
            <div className="mt-2 space-y-2">
              {DEMO_ACCOUNTS.map((account) => (
                <button
                  key={account.username}
                  type="button"
                  onClick={() => fillAccount(account)}
                  className="flex w-full items-center justify-between rounded-md border border-line bg-white px-3 py-2 text-left transition-colors hover:border-brand hover:bg-brand-soft/40"
                >
                  <span>
                    <span className="block text-[13px] font-medium text-ink">
                      {account.username} / {account.password}
                    </span>
                    <span className="block text-[11px] text-ink-muted">
                      {account.name} · {account.roleLabel}
                    </span>
                  </span>
                  <span className="text-[12px] text-brand">填入</span>
                </button>
              ))}
            </div>
          </div>

          <p className="mt-5 text-[11px] leading-5 text-ink-faint">
            本 Demo 不做真实鉴权，仅用于演示流程；密码统一为 demo123。
          </p>
        </div>
      </div>
    </div>
  );
}
