"use client";

import clsx from "clsx";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { EASE } from "@/components/ui/primitives";

export const CHART = {
  ink: "#111111",
  muted: "#5c5c5a",
  rule: "#d8d6cc",
  ruleStrong: "#c4c1b5",
  paper: "#f5f3ed",
  paper2: "#eae8df",
  terra: "#b45e43",
  sage: "#75816c",
  ochre: "#d1b36b",
  ochreDeep: "#a5843a",
  slate: "#242923",
  critical: "#842b22",
  medium: "#c09a45",
  series: ["#111111", "#b45e43", "#75816c", "#a5843a"],
  font: "var(--font-body), system-ui, sans-serif",
};

export const axisProps = {
  stroke: CHART.ruleStrong,
  tick: { fill: CHART.muted, fontSize: 11, fontFamily: CHART.font },
  tickLine: false,
  axisLine: { stroke: CHART.ruleStrong },
} as const;

export function useMeasure<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

export function ChartFrame({ title, subtitle, legend, children, footnote, className, actions }: { title: ReactNode; subtitle?: ReactNode; legend?: ReactNode; children: ReactNode; footnote?: ReactNode; className?: string; actions?: ReactNode }) {
  return (
    <figure className={clsx("flex min-w-0 flex-col", className)}>
      <figcaption className="mb-3 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <div className="text-[14px] font-semibold tracking-[-0.005em] text-ink">{title}</div>
          {subtitle && <div className="mt-0.5 text-[12.5px] leading-snug text-muted">{subtitle}</div>}
        </div>
        <div className="flex items-center gap-3">
          {legend}
          {actions}
        </div>
      </figcaption>
      <div className="min-w-0 flex-1">{children}</div>
      {footnote && <div className="mt-2 text-[11.5px] leading-snug text-muted">{footnote}</div>}
    </figure>
  );
}

export function Legend({ items, onToggle, hidden }: { items: { key: string; label: string; color: string; dashed?: boolean }[]; onToggle?: (k: string) => void; hidden?: Set<string> }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
      {items.map((i) => {
        const off = hidden?.has(i.key);
        const Comp = onToggle ? "button" : "span";
        return (
          <Comp key={i.key} {...(onToggle ? { onClick: () => onToggle(i.key), "aria-pressed": !off } : {})} className={clsx("inline-flex items-center gap-1.5 text-[11.5px] text-ink-2 transition-opacity", off && "opacity-35", onToggle && "hover:text-ink")}>
            {i.dashed ? <span className="inline-block w-3.5 border-t-[1.5px] border-dashed" style={{ borderColor: i.color }} /> : <span className="inline-block h-2 w-2.5" style={{ background: i.color }} />}
            {i.label}
          </Comp>
        );
      })}
    </div>
  );
}

/** Editorial tooltip shell shared by Recharts custom content and hand-built SVG charts. */
export function TipCard({ title, rows, note }: { title: ReactNode; rows: { label: string; value: ReactNode; color?: string }[]; note?: ReactNode }) {
  return (
    <div className="pointer-events-none min-w-44 max-w-72 border border-slate bg-slate px-3 py-2.5 text-slate-ink shadow-[0_12px_30px_-12px_rgba(0,0,0,0.5)]">
      <div className="mb-1.5 text-[12px] font-semibold">{title}</div>
      <div className="flex flex-col gap-1">
        {rows.map((r) => (
          <div key={r.label} className="flex items-center justify-between gap-4 text-[11.5px]">
            <span className="flex items-center gap-1.5 text-slate-muted">
              {r.color && <span className="inline-block size-2" style={{ background: r.color }} />}
              {r.label}
            </span>
            <span className="num text-slate-ink">{r.value}</span>
          </div>
        ))}
      </div>
      {note && <div className="mt-2 border-t border-slate-3 pt-1.5 text-[11px] leading-snug text-slate-muted">{note}</div>}
    </div>
  );
}

/** Positioned tooltip for custom SVG charts. */
export function FloatingTip({ x, y, containerWidth, children }: { x: number; y: number; containerWidth: number; children: ReactNode }) {
  const flip = x > containerWidth - 220;
  return (
    <AnimatePresence>
      <motion.div
        key="tip"
        initial={{ opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.15, ease: EASE }}
        className="pointer-events-none absolute z-20"
        style={{ left: flip ? undefined : x + 12, right: flip ? containerWidth - x + 12 : undefined, top: Math.max(0, y - 10) }}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}

// Minimal structural type for Recharts' custom tooltip `content` props (stable across v2/v3).
export interface RTooltipProps {
  active?: boolean;
  label?: string | number;
  payload?: readonly { name?: string | number; value?: unknown; color?: string; dataKey?: unknown; payload?: unknown }[];
}
