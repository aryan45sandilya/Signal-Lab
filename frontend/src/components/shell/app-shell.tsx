"use client";

import clsx from "clsx";
import { AnimatePresence, motion } from "motion/react";
import { Bell, Command, Database, Menu, Search, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { post } from "@/lib/api";
import { relTime } from "@/lib/format";
import { useApi } from "@/lib/use-api";
import type { NotificationItem } from "@/lib/types";
import { EASE, ErrorState, KeyHint, Popover, Select, Tag } from "@/components/ui/primitives";
import { CommandPalette } from "./command-palette";
import { NAV } from "./nav";
import { useWorkspace, WorkspaceProvider } from "./workspace-context";

export function Logo({ dark = false, className }: { dark?: boolean; className?: string }) {
  return (
    <span className={clsx("inline-flex items-center gap-2", className)}>
      <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden>
        <rect x="0.5" y="0.5" width="21" height="21" fill="none" stroke={dark ? "#f2f0e8" : "#111111"} />
        {[3, 6, 9, 12, 15, 18].map((x, i) => (
          <rect key={x} x={x} y={18 - [4, 6, 9, 7, 12, 15][i]} width="1.6" height={[4, 6, 9, 7, 12, 15][i]} fill={i > 3 ? "#b45e43" : dark ? "#f2f0e8" : "#111111"} />
        ))}
      </svg>
      <span className={clsx("font-display text-[21px] leading-none tracking-[-0.01em]", dark ? "text-slate-ink" : "text-ink")}>SignalLab</span>
    </span>
  );
}

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const path = usePathname();
  const active = NAV.slice().sort((a, b) => b.href.length - a.href.length).find((n) => (n.href === "/app" ? path === "/app" : path.startsWith(n.href)));
  return (
    <nav aria-label="Workspace" className="flex flex-col gap-0.5">
      {NAV.map((n) => {
        const on = active?.href === n.href;
        const Icon = n.icon;
        return (
          <Link key={n.href} href={n.href} onClick={onNavigate} aria-current={on ? "page" : undefined} className={clsx("group relative flex h-9 items-center gap-3 px-3 text-[13.5px] transition-colors duration-200", on ? "text-slate-ink" : "text-slate-muted hover:text-slate-ink")}>
            {on && <motion.span layoutId="nav-indicator" className="absolute inset-0 bg-slate-3" transition={{ duration: 0.3, ease: EASE }} />}
            {on && <motion.span layoutId="nav-bar" className="absolute inset-y-1.5 left-0 w-[2px] bg-terra" transition={{ duration: 0.3, ease: EASE }} />}
            <Icon className="relative size-4 shrink-0" strokeWidth={1.6} aria-hidden />
            <span className="relative flex-1 font-medium">{n.label}</span>
            <span className="num relative text-[10px] text-slate-muted/70">{n.index}</span>
          </Link>
        );
      })}
    </nav>
  );
}

function Notifications() {
  const { info, reload } = useWorkspace();
  const { data, reload: reloadList } = useApi<NotificationItem[]>("/notifications", { pollMs: 15000 });
  const unread = info?.unread_notifications ?? 0;
  return (
    <Popover
      label={`Notifications, ${unread} unread`}
      trigger={() => (
        <span className="relative flex size-9 items-center justify-center text-ink-2 transition-colors hover:bg-paper-2 hover:text-ink">
          <Bell className="size-4" strokeWidth={1.7} />
          {unread > 0 && <span className="num absolute right-1 top-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-terra px-0.5 text-[9px] text-paper">{unread}</span>}
        </span>
      )}
    >
      {(close) => (
        <div className="w-80">
          <div className="flex items-center justify-between border-b border-rule px-4 py-2.5">
            <span className="text-[12px] font-semibold">Activity</span>
            <button
              className="text-[11.5px] text-muted hover:text-ink"
              onClick={async () => {
                await post("/notifications/read");
                reload();
                reloadList();
              }}
            >
              Mark all read
            </button>
          </div>
          <ul className="scroll-quiet max-h-96 overflow-y-auto">
            {(data ?? []).length === 0 && <li className="px-4 py-6 text-[12.5px] text-muted">No activity yet. Training and scoring jobs report here.</li>}
            {(data ?? []).map((n) => (
              <li key={n.id} className="border-b border-rule/70 last:border-0">
                <Link href={n.link ?? "#"} onClick={close} className="flex gap-2.5 px-4 py-2.5 hover:bg-paper-2">
                  <span className={clsx("mt-1.5 size-1.5 shrink-0 rounded-full", n.kind === "error" ? "bg-terra" : n.kind === "success" ? "bg-sage" : "bg-ochre", n.read && "opacity-30")} />
                  <span className="min-w-0">
                    <span className="block text-[12.5px] font-medium leading-snug text-ink">{n.title}</span>
                    {n.body && <span className="block truncate text-[11.5px] text-muted">{n.body}</span>}
                    <span className="num block text-[10.5px] text-muted">{relTime(n.created_at)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Popover>
  );
}

function Header({ onOpenMenu, onOpenPalette }: { onOpenMenu: () => void; onOpenPalette: () => void }) {
  const { info, dataset, setDatasetId } = useWorkspace();
  const am = info?.active_model;
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-rule bg-paper/92 px-4 backdrop-blur sm:px-6">
      <button className="-ml-1 p-1.5 text-ink lg:hidden" onClick={onOpenMenu} aria-label="Open navigation">
        <Menu className="size-5" />
      </button>
      <div className="hidden min-w-0 items-center gap-2 text-[12.5px] text-muted md:flex">
        <span className="truncate font-medium text-ink">{info?.workspace.name ?? "Workspace"}</span>
        <span>/</span>
      </div>
      <div className="flex min-w-0 items-center gap-2">
        <Database className="hidden size-3.5 shrink-0 text-muted sm:block" aria-hidden />
        {info && info.datasets.length > 0 ? (
          <Select
            ariaLabel="Active dataset"
            value={String(dataset?.id ?? "")}
            onChange={(v) => setDatasetId(Number(v))}
            options={info.datasets.map((d) => ({ value: String(d.id), label: d.name }))}
            className="h-8 max-w-[11rem] border-transparent bg-transparent font-medium hover:border-rule-strong sm:max-w-[16rem]"
          />
        ) : (
          <span className="text-[12.5px] text-muted">No dataset</span>
        )}
      </div>
      <div className="ml-auto flex items-center gap-1 sm:gap-2">
        <button onClick={onOpenPalette} className="hidden h-8 items-center gap-2 whitespace-nowrap border border-rule-strong px-2.5 text-[12px] text-muted transition-colors hover:border-ink hover:text-ink lg:inline-flex" aria-label="Open command palette">
          <Search className="size-3.5" /> Jump to…
          <span className="ml-3 flex gap-0.5">
            <KeyHint>
              <Command className="size-2.5" />
            </KeyHint>
            <KeyHint>K</KeyHint>
          </span>
        </button>
        <Link href="/app/models" className="hidden items-center gap-2 whitespace-nowrap px-2 text-[12px] sm:flex" title="Active model used for predictions">
          <span className="hidden text-muted lg:inline">Active model</span>
          {am ? <Tag tone="dark">{am.label}</Tag> : <Tag>None</Tag>}
        </Link>
        <Notifications />
        <div className="flex size-8 items-center justify-center rounded-full bg-slate text-[11px] font-semibold text-slate-ink" title={info ? `${info.user.display_name} · ${info.user.email}` : undefined} aria-label="User profile">
          {info?.user.display_name.split(" ").map((w) => w[0]).join("").slice(0, 2) ?? "··"}
        </div>
      </div>
    </header>
  );
}

function ShellInner({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState(false);
  const [palette, setPalette] = useState(false);
  const { error, reload, info } = useWorkspace();
  const path = usePathname();
  const router = useRouter();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((p) => !p);
        return;
      }
      const t = e.target as HTMLElement;
      if (e.altKey && !e.metaKey && !e.ctrlKey && /^[1-7]$/.test(e.key) && !(t.tagName === "INPUT" || t.tagName === "TEXTAREA")) {
        const n = NAV.find((x) => x.key === e.key);
        if (n) router.push(n.href);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[15.5rem_1fr]">
      <aside className="ledger-dark sticky top-0 hidden h-dvh flex-col bg-slate px-3 py-5 lg:flex">
        <Link href="/" className="mb-8 px-3">
          <Logo dark />
        </Link>
        <div className="num mb-2 px-3 text-[10px] uppercase tracking-[0.16em] text-slate-muted/70">Workspace</div>
        <Sidebar />
        <div className="mt-auto px-3 text-[11px] leading-relaxed text-slate-muted">
          <div className="mb-1 flex items-center gap-1.5">
            <KeyHint>Alt</KeyHint>
            <KeyHint>1–7</KeyHint> <span className="ml-1">jump</span>
          </div>
          Model attributions describe what the model learned. They are not evidence of cause.
        </div>
      </aside>
      <AnimatePresence>
        {menu && (
          <div className="fixed inset-0 z-50 lg:hidden">
            <motion.div className="absolute inset-0 bg-slate/40" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setMenu(false)} />
            <motion.aside initial={{ x: -280 }} animate={{ x: 0 }} exit={{ x: -280 }} transition={{ duration: 0.28, ease: EASE }} className="absolute inset-y-0 left-0 w-72 bg-slate px-3 py-5">
              <div className="mb-8 flex items-center justify-between px-3">
                <Logo dark />
                <button onClick={() => setMenu(false)} aria-label="Close navigation" className="text-slate-muted">
                  <X className="size-5" />
                </button>
              </div>
              <Sidebar onNavigate={() => setMenu(false)} />
            </motion.aside>
          </div>
        )}
      </AnimatePresence>
      <div className="min-w-0">
        <Header onOpenMenu={() => setMenu(true)} onOpenPalette={() => setPalette(true)} />
        {error && (
          <div className="px-4 pt-4 sm:px-8">
            <ErrorState error={error} onRetry={reload} />
          </div>
        )}
        <AnimatePresence mode="wait">
          <motion.main key={`${path}|${info?.workspace.currency ?? ""}`} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.25, ease: EASE }} className="mx-auto w-full max-w-[1320px] px-4 pb-24 pt-8 sm:px-8 lg:pt-10">
            {children}
          </motion.main>
        </AnimatePresence>
      </div>
      <CommandPalette open={palette} onClose={() => setPalette(false)} />
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <WorkspaceProvider>
      <ShellInner>{children}</ShellInner>
    </WorkspaceProvider>
  );
}
