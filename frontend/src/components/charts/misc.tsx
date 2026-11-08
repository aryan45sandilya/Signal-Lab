"use client";

import clsx from "clsx";
import { motion } from "motion/react";
import { useState } from "react";
import { EASE } from "@/components/ui/primitives";
import { int, pct } from "@/lib/format";
import type { HistogramData } from "@/lib/types";
import { CHART, FloatingTip, TipCard, useMeasure } from "./core";

/** Horizontal comparison bars: one row per segment with a population reference rule. */
export function SegmentBars({ rows, reference, referenceLabel, valueLabel, format = pct, color = CHART.terra, secondary }: {
  rows: { label: string; value: number; n: number; secondary?: number | null }[];
  reference?: number | null;
  referenceLabel?: string;
  valueLabel: string;
  format?: (v: number) => string;
  color?: string;
  secondary?: { label: string; color: string };
}) {
  const max = Math.max(...rows.map((r) => Math.max(r.value, r.secondary ?? 0)), reference ?? 0, 1e-9) * 1.1;
  const [hover, setHover] = useState<number | null>(null);
  return (
    <div className="relative">
      {reference != null && (
        <div className="pointer-events-none absolute inset-y-0 z-10 hidden sm:block" style={{ left: `calc(11rem + (100% - 15.5rem) * ${reference / max})` }}>
          <div className="h-full border-l border-dashed border-ink/60" />
          <div className="num absolute -top-4 -translate-x-1/2 whitespace-nowrap text-[10px] text-ink-2">{referenceLabel}</div>
        </div>
      )}
      <ul className="flex flex-col pt-3">
        {rows.map((r, i) => (
          <li key={r.label} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} className={clsx("grid grid-cols-[7rem_1fr_4rem] items-center gap-3 border-b border-rule/70 py-2 transition-colors last:border-0 sm:grid-cols-[11rem_1fr_4.5rem]", hover === i && "bg-paper-2/60")}>
            <div className="min-w-0">
              <div className="truncate text-[13px] text-ink" title={r.label}>
                {r.label}
              </div>
              <div className="num text-[10.5px] text-muted">n = {int(r.n)}</div>
            </div>
            <div className="relative flex h-full flex-col justify-center gap-1">
              <motion.div className="h-2.5" style={{ background: color }} initial={{ width: 0 }} animate={{ width: `${(r.value / max) * 100}%` }} transition={{ duration: 0.5, delay: i * 0.04, ease: EASE }} />
              {secondary && r.secondary != null && (
                <motion.div className="h-1" style={{ background: secondary.color }} initial={{ width: 0 }} animate={{ width: `${(r.secondary / max) * 100}%` }} transition={{ duration: 0.5, delay: 0.1 + i * 0.04, ease: EASE }} />
              )}
            </div>
            <div className="num text-right text-[12.5px] text-ink">{format(r.value)}</div>
          </li>
        ))}
      </ul>
      <div className="mt-2 flex flex-wrap gap-4 text-[11px] text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2 w-3" style={{ background: color }} />
          {valueLabel}
        </span>
        {secondary && (
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-1 w-3" style={{ background: secondary.color }} />
            {secondary.label}
          </span>
        )}
      </div>
    </div>
  );
}

/** Feature distribution histogram (numeric bins or discrete values). */
export function Histogram({ data, height = 160, color = CHART.ink }: { data: HistogramData; height?: number; color?: string }) {
  const [ref, width] = useMeasure<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const counts = data.counts;
  const labels = data.discrete
    ? (data.values ?? []).map((v) => (Number.isInteger(v) ? String(v) : v.toFixed(2)))
    : counts.map((_, i) => `${(data.edges?.[i] ?? 0).toFixed(1)}–${(data.edges?.[i + 1] ?? 0).toFixed(1)}`);
  const max = Math.max(...counts, 1);
  const total = counts.reduce((a, b) => a + b, 0) || 1;
  const bw = width / Math.max(counts.length, 1);
  const pad = 18;
  return (
    <div ref={ref} className="relative w-full" style={{ height }} onMouseLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label="Feature distribution">
          {counts.map((c, i) => {
            const h = (c / max) * (height - pad - 4);
            return (
              <motion.rect key={`${i}-${c}`} x={i * bw + 1} width={Math.max(bw - 2, 1)} y={height - pad - h} height={h} fill={hover === i ? CHART.terra : color} initial={{ scaleY: 0 }} animate={{ scaleY: 1 }} style={{ transformOrigin: `0px ${height - pad}px`, transformBox: "view-box" }} transition={{ duration: 0.45, delay: i * 0.012, ease: EASE }} onMouseEnter={() => setHover(i)} />
            );
          })}
          <line x1={0} x2={width} y1={height - pad} y2={height - pad} stroke={CHART.ink} />
          <text x={0} y={height - 4} fontSize={10.5} fill={CHART.muted} fontFamily={CHART.font}>
            {labels[0]?.split("–")[0]}
          </text>
          <text x={width} y={height - 4} fontSize={10.5} fill={CHART.muted} textAnchor="end" fontFamily={CHART.font}>
            {data.discrete ? labels[labels.length - 1] : labels[labels.length - 1]?.split("–")[1]}
          </text>
        </svg>
      )}
      {hover !== null && (
        <FloatingTip x={(hover + 0.5) * bw} y={10} containerWidth={width}>
          <TipCard title={labels[hover]} rows={[{ label: "Rows", value: int(counts[hover]) }, { label: "Share", value: pct(counts[hover] / total) }]} />
        </FloatingTip>
      )}
    </div>
  );
}

/** Confusion matrix as a 2×2 editorial grid. */
export function ConfusionMatrix({ cm, threshold }: { cm: { tp: number; fp: number; tn: number; fn: number }; threshold: number }) {
  const total = cm.tp + cm.fp + cm.tn + cm.fn || 1;
  const cells = [
    { k: "tn", label: "True negative", v: cm.tn, hint: "Correctly predicted to stay", tone: "sage" },
    { k: "fp", label: "False positive", v: cm.fp, hint: "Flagged, but stayed", tone: "ochre" },
    { k: "fn", label: "False negative", v: cm.fn, hint: "Missed churner", tone: "terra" },
    { k: "tp", label: "True positive", v: cm.tp, hint: "Churner correctly flagged", tone: "ink" },
  ];
  const max = Math.max(cm.tp, cm.fp, cm.tn, cm.fn, 1);
  const tone: Record<string, string> = { sage: "117,129,108", ochre: "209,179,107", terra: "180,94,67", ink: "17,17,17" };
  return (
    <div>
      <div className="grid grid-cols-[2rem_1fr_1fr] grid-rows-[1.5rem_1fr_1fr] gap-px text-[11px]">
        <div />
        <div className="self-end pb-1 text-center uppercase tracking-[0.1em] text-muted">Predicted stay</div>
        <div className="self-end pb-1 text-center uppercase tracking-[0.1em] text-muted">Predicted churn</div>
        {[0, 1].map((row) => (
          <div key={`r${row}`} className="contents">
            <div className="flex items-center justify-center">
              <span className="-rotate-90 whitespace-nowrap uppercase tracking-[0.1em] text-muted">{row === 0 ? "Stayed" : "Churned"}</span>
            </div>
            {cells.slice(row * 2, row * 2 + 2).map((c) => (
              <motion.div key={c.k} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.35 }} className="flex aspect-[1.6] flex-col justify-between p-3" style={{ background: `rgba(${tone[c.tone]},${0.08 + (c.v / max) * 0.32})` }}>
                <div className="text-[11.5px] font-semibold text-ink">{c.label}</div>
                <div>
                  <div className="num text-[24px] font-medium leading-none text-ink">{int(c.v)}</div>
                  <div className="num mt-1 text-[11px] text-ink-2">{pct(c.v / total)}</div>
                  <div className="mt-0.5 text-[11px] text-muted">{c.hint}</div>
                </div>
              </motion.div>
            ))}
          </div>
        ))}
      </div>
      <div className="num mt-2 text-[11px] text-muted">Decision threshold {threshold.toFixed(2)} · held-out test set · n = {int(total)}</div>
    </div>
  );
}

/** Correlation heatmap for numeric features. */
export function Heatmap({ columns, matrix }: { columns: string[]; matrix: (number | null)[][] }) {
  const [ref, width] = useMeasure<HTMLDivElement>();
  const [hover, setHover] = useState<[number, number] | null>(null);
  const n = columns.length;
  const labelW = Math.min(150, width * 0.35);
  const cell = Math.max(Math.min((width - labelW) / n, 56), 18);
  const color = (v: number | null) => {
    if (v == null) return CHART.paper2;
    const a = Math.min(Math.abs(v), 1);
    return v >= 0 ? `rgba(180,94,67,${0.08 + a * 0.85})` : `rgba(117,129,108,${0.08 + a * 0.85})`;
  };
  return (
    <div ref={ref} className="relative w-full" onMouseLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={labelW + n * cell} height={n * cell + 4} role="img" aria-label="Correlation matrix">
          {columns.map((c, i) => (
            <text key={c} x={labelW - 8} y={i * cell + cell / 2 + 4} textAnchor="end" fontSize={11.5} fill={CHART.ink}>
              {c.length > 20 ? c.slice(0, 19) + "…" : c}
            </text>
          ))}
          {matrix.map((row, i) =>
            row.map((v, j) => (
              <g key={`${i}-${j}`} onMouseEnter={() => setHover([i, j])}>
                <rect x={labelW + j * cell} y={i * cell} width={cell - 2} height={cell - 2} fill={color(v)} stroke={hover && hover[0] === i && hover[1] === j ? CHART.ink : "none"} />
                {cell >= 34 && (
                  <text x={labelW + j * cell + cell / 2 - 1} y={i * cell + cell / 2 + 3} textAnchor="middle" fontSize={10} fill={Math.abs(v ?? 0) > 0.55 ? CHART.paper : CHART.ink} fontFamily={CHART.font}>
                    {v == null ? "–" : v.toFixed(2)}
                  </text>
                )}
              </g>
            )),
          )}
        </svg>
      )}
      {hover && (
        <FloatingTip x={labelW + hover[1] * cell + cell} y={hover[0] * cell} containerWidth={width}>
          <TipCard title={`${columns[hover[0]]} × ${columns[hover[1]]}`} rows={[{ label: "Pearson r", value: matrix[hover[0]][hover[1]]?.toFixed(3) ?? "—" }]} />
        </FloatingTip>
      )}
    </div>
  );
}
