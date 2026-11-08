"use client";

import { motion } from "motion/react";
import { useMemo, useState } from "react";
import { EASE } from "@/components/ui/primitives";
import { pct, signed } from "@/lib/format";
import type { Contribution, GlobalExplanation, Importance } from "@/lib/types";
import { CHART, FloatingTip, TipCard, useMeasure } from "./core";

const fmtValue = (v: string | number | null) => (v == null ? "missing" : typeof v === "number" ? (Number.isInteger(v) ? String(v) : v.toFixed(2)) : v);

/** SHAP waterfall: base value → each feature's additive contribution → model output. */
export function Waterfall({ contributions, base, output, space, maxRows = 10, baseProb, finalProb }: { contributions: Contribution[]; base: number; output: number; space: "log_odds" | "probability"; maxRows?: number; baseProb: number; finalProb: number }) {
  const [ref, width] = useMeasure<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const rows = useMemo(() => {
    const top = contributions.slice(0, maxRows);
    const rest = contributions.slice(maxRows);
    const restSum = rest.reduce((a, r) => a + r.contribution, 0);
    const list = top.map((r) => ({ ...r, label: r.feature, other: false }));
    if (rest.length) list.push({ feature: "__other", value: null, contribution: restSum, label: `${rest.length} other features`, other: true });
    const out: ((typeof list)[number] & { start: number; end: number })[] = [];
    let cum = base;
    for (const r of list) {
      const start = cum;
      cum += r.contribution;
      out.push({ ...r, start, end: cum });
    }
    return out;
  }, [contributions, base, maxRows]);
  const lo = Math.min(base, output, ...rows.map((r) => Math.min(r.start, r.end)));
  const hi = Math.max(base, output, ...rows.map((r) => Math.max(r.start, r.end)));
  const pad = (hi - lo) * 0.08 || 0.1;
  const labelW = Math.min(210, Math.max(130, width * 0.36));
  const plotW = Math.max(width - labelW - 64, 60);
  const sx = (v: number) => labelW + ((v - (lo - pad)) / (hi - lo + 2 * pad)) * plotW;
  const rowH = 26;
  const h = (rows.length + 2) * rowH + 24;
  const unit = space === "log_odds" ? "log-odds" : "probability";

  return (
    <div ref={ref} className="relative w-full" onMouseLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={h} role="img" aria-label="Feature contribution waterfall">
          <line x1={sx(base)} x2={sx(base)} y1={rowH * 0.5} y2={h - 22} stroke={CHART.ruleStrong} strokeDasharray="2 3" />
          <text x={labelW - 10} y={rowH * 0.5 + 12} textAnchor="end" fontSize={12} fill={CHART.muted}>
            Baseline (average customer)
          </text>
          <text x={sx(base) > width - 110 ? sx(base) - 6 : sx(base) + 6} textAnchor={sx(base) > width - 110 ? "end" : "start"} y={rowH * 0.5 + 12} fontSize={11} fill={CHART.ink} fontFamily={CHART.font}>
            {base.toFixed(3)} · {pct(baseProb)}
          </text>
          {rows.map((r, i) => {
            const y = (i + 1) * rowH + 6;
            const x0 = sx(Math.min(r.start, r.end));
            const w = Math.max(Math.abs(sx(r.end) - sx(r.start)), 1.5);
            const up = r.contribution > 0;
            const color = up ? CHART.terra : CHART.sage;
            return (
              <g key={r.label} onMouseEnter={() => setHover(i)} opacity={hover === null || hover === i ? 1 : 0.5}>
                <rect x={0} y={y - 4} width={width} height={rowH} fill={hover === i ? CHART.paper2 : "transparent"} />
                <text x={labelW - 10} y={y + 13} textAnchor="end" fontSize={12} fill={r.other ? CHART.muted : CHART.ink}>
                  {r.other ? r.label : <>
                    <tspan>{r.label.length > 16 ? r.label.slice(0, 15) + "…" : r.label}</tspan>
                    <tspan fill={CHART.muted} fontFamily={CHART.font} fontSize={10.5}>{` = ${String(fmtValue(r.value)).slice(0, 14)}`}</tspan>
                  </>}
                </text>
                <motion.rect
                  y={y + 2}
                  height={rowH - 12}
                  fill={color}
                  initial={{ x: sx(r.start), width: 0 }}
                  animate={{ x: x0, width: w }}
                  transition={{ duration: 0.45, delay: 0.15 + i * 0.05, ease: EASE }}
                />
                {i < rows.length - 1 && <line x1={sx(r.end)} x2={sx(r.end)} y1={y + rowH - 10} y2={y + rowH + 2} stroke={CHART.ruleStrong} />}
                <motion.text initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.3 + i * 0.05 }} x={up ? x0 + w + 5 : x0 - 5} y={y + 13} textAnchor={up ? "start" : "end"} fontSize={11} fill={color} fontFamily={CHART.font}>
                  {signed(r.contribution)}
                </motion.text>
              </g>
            );
          })}
          <line x1={sx(output)} x2={sx(output)} y1={(rows.length + 1) * rowH} y2={h - 22} stroke={CHART.ink} />
          <text x={labelW - 10} y={(rows.length + 1) * rowH + 18} textAnchor="end" fontSize={12} fontWeight={600} fill={CHART.ink}>
            Model output
          </text>
          <text x={sx(output) > width - 110 ? sx(output) - 6 : sx(output) + 6} textAnchor={sx(output) > width - 110 ? "end" : "start"} y={(rows.length + 1) * rowH + 18} fontSize={11} fontWeight={600} fill={CHART.ink} fontFamily={CHART.font}>
            {output.toFixed(3)} · {pct(finalProb)}
          </text>
          <text x={labelW} y={h - 4} fontSize={10.5} fill={CHART.muted} fontFamily={CHART.font}>
            {(lo - pad).toFixed(2)}
          </text>
          <text x={labelW + plotW} y={h - 4} fontSize={10.5} fill={CHART.muted} textAnchor="end" fontFamily={CHART.font}>
            {(hi + pad).toFixed(2)} {unit}
          </text>
        </svg>
      )}
      {hover !== null && rows[hover] && (
        <FloatingTip x={sx(rows[hover].end)} y={(hover + 1) * rowH} containerWidth={width}>
          <TipCard
            title={rows[hover].label}
            rows={[
              ...(rows[hover].other ? [] : [{ label: "Customer value", value: fmtValue(rows[hover].value) }]),
              { label: `Contribution (${unit})`, value: signed(rows[hover].contribution), color: rows[hover].contribution > 0 ? CHART.terra : CHART.sage },
              { label: "Running total", value: rows[hover].end.toFixed(3) },
            ]}
            note={rows[hover].contribution > 0 ? "Pushes this prediction toward churn relative to the baseline." : "Pulls this prediction away from churn relative to the baseline."}
          />
        </FloatingTip>
      )}
    </div>
  );
}

/** Mean |SHAP| ranking with signed direction share. */
export function ImportanceBars({ items, max = 12, unit }: { items: Importance[]; max?: number; unit: string }) {
  const top = items.slice(0, max);
  const peak = Math.max(...top.map((t) => t.mean_abs), 1e-9);
  return (
    <ol className="flex flex-col">
      {top.map((t, i) => (
        <li key={t.feature} className="group grid grid-cols-[minmax(0,10rem)_1fr_4.5rem] items-center gap-3 border-b border-rule/70 py-[7px] last:border-0 sm:grid-cols-[minmax(0,13rem)_1fr_5rem]">
          <span className="truncate text-[13px] text-ink" title={t.feature}>
            <span className="num mr-2 text-[11px] text-muted">{String(i + 1).padStart(2, "0")}</span>
            {t.feature}
          </span>
          <span className="relative h-3">
            <motion.span className="absolute inset-y-0 left-0 bg-ink group-hover:bg-terra" initial={{ width: 0 }} animate={{ width: `${(t.mean_abs / peak) * 100}%` }} transition={{ duration: 0.5, delay: i * 0.035, ease: EASE }} />
          </span>
          <span className="num text-right text-[12px] text-ink-2" title={`Mean |SHAP| in ${unit}`}>
            {t.mean_abs.toFixed(3)}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** SHAP summary (beeswarm) with deterministic vertical jitter; colour encodes feature value rank. */
export function Beeswarm({ data, maxFeatures = 10, unit }: { data: GlobalExplanation["beeswarm"]; maxFeatures?: number; unit: string }) {
  const [ref, width] = useMeasure<HTMLDivElement>();
  const [hover, setHover] = useState<{ f: number; p: number } | null>(null);
  const feats = data.slice(0, maxFeatures);
  const all = feats.flatMap((f) => f.points.map((p) => p.shap));
  const ext = Math.max(Math.abs(Math.min(...all)), Math.abs(Math.max(...all)), 1e-6) * 1.05;
  const labelW = Math.min(170, Math.max(110, width * 0.28));
  const plotW = Math.max(width - labelW - 16, 60);
  const sx = (v: number) => labelW + ((v + ext) / (2 * ext)) * plotW;
  const rowH = 30;
  const h = feats.length * rowH + 28;
  const colorFor = (level: number | null) => {
    if (level == null) return CHART.muted;
    // sage (low value) → ochre → terra (high value)
    const stops = [
      [117, 129, 108],
      [209, 179, 107],
      [180, 94, 67],
    ];
    const t = Math.min(Math.max(level, 0), 1) * 2;
    const [a, b] = t < 1 ? [stops[0], stops[1]] : [stops[1], stops[2]];
    const u = t < 1 ? t : t - 1;
    return `rgb(${a.map((c, i) => Math.round(c + (b[i] - c) * u)).join(",")})`;
  };
  const jitter = (i: number) => {
    const x = Math.sin(i * 12.9898) * 43758.5453;
    return (x - Math.floor(x) - 0.5) * (rowH - 12);
  };
  return (
    <div ref={ref} className="relative w-full" onMouseLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={h} role="img" aria-label="SHAP summary plot">
          <line x1={sx(0)} x2={sx(0)} y1={0} y2={h - 22} stroke={CHART.ink} strokeWidth={1} />
          {feats.map((f, fi) => {
            const cy = fi * rowH + rowH / 2;
            return (
              <g key={f.feature}>
                <line x1={labelW} x2={labelW + plotW} y1={cy} y2={cy} stroke={CHART.rule} strokeDasharray="1 3" />
                <text x={labelW - 10} y={cy + 4} textAnchor="end" fontSize={12} fill={CHART.ink}>
                  {f.feature.length > 20 ? f.feature.slice(0, 19) + "…" : f.feature}
                </text>
                {f.points.map((p, pi) => (
                  <motion.circle
                    key={pi}
                    cx={sx(p.shap)}
                    cy={cy + jitter(pi + fi * 1000)}
                    r={hover && hover.f === fi && hover.p === pi ? 4 : 2.2}
                    fill={f.kind === "numeric" ? colorFor(p.level) : CHART.ink}
                    fillOpacity={f.kind === "numeric" ? 0.85 : 0.35}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ duration: 0.4, delay: 0.1 + fi * 0.06 }}
                    onMouseEnter={() => setHover({ f: fi, p: pi })}
                  />
                ))}
              </g>
            );
          })}
          <text x={labelW} y={h - 6} fontSize={10.5} fill={CHART.muted} fontFamily={CHART.font}>
            ← lowers risk
          </text>
          <text x={labelW + plotW} y={h - 6} fontSize={10.5} fill={CHART.muted} textAnchor="end" fontFamily={CHART.font}>
            raises risk → ({unit})
          </text>
        </svg>
      )}
      {hover && feats[hover.f] && (
        <FloatingTip x={sx(feats[hover.f].points[hover.p].shap)} y={hover.f * rowH} containerWidth={width}>
          <TipCard
            title={feats[hover.f].feature}
            rows={[
              { label: "Feature value", value: fmtValue(feats[hover.f].points[hover.p].value) },
              { label: `SHAP (${unit})`, value: signed(feats[hover.f].points[hover.p].shap) },
              ...(feats[hover.f].points[hover.p].level != null ? [{ label: "Value percentile", value: pct(feats[hover.f].points[hover.p].level) }] : []),
            ]}
          />
        </FloatingTip>
      )}
    </div>
  );
}

export function ValueScale() {
  return (
    <div className="flex items-center gap-2 text-[11px] text-muted">
      <span>Low value</span>
      <span className="h-1.5 w-20" style={{ background: "linear-gradient(90deg,#75816c,#d1b36b,#b45e43)" }} />
      <span>High value</span>
      <span className="ml-2 inline-block size-2 rounded-full bg-ink/40" /> <span>Categorical</span>
    </div>
  );
}
