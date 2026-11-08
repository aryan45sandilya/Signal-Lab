"use client";

import { motion } from "motion/react";
import { useMemo, useState } from "react";
import { EASE } from "@/components/ui/primitives";
import { int, pct, RISK_COLOR, RISK_LABEL, riskOf, RISKS } from "@/lib/format";
import type { Thresholds } from "@/lib/types";
import { FloatingTip, TipCard, useMeasure } from "./core";

/**
 * The SignalLab signature: a fine-grained probability spectrum.
 * Every bar is a 2-point probability bin of real predictions, tinted by the
 * configured risk band, with threshold rules and a band ledger underneath.
 */
export function RiskSpectrum({ histogram, thresholds, height = 220, dark = false, showLedger = true, label = "customers" }: { histogram: number[]; thresholds: Thresholds; height?: number; dark?: boolean; showLedger?: boolean; label?: string }) {
  const [ref, width] = useMeasure<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const n = histogram.length;
  const total = histogram.reduce((a, b) => a + b, 0) || 1;
  const max = Math.max(...histogram, 1);
  const padTop = 22;
  const padBottom = 22;
  const innerH = height - padTop - padBottom;
  const bw = width / n;
  const ink = dark ? "#f2f0e8" : "#111111";
  const muted = dark ? "#a6a99d" : "#5c5c5a";
  const rule = dark ? "rgba(242,240,232,0.14)" : "#d8d6cc";

  const bands = useMemo(
    () =>
      RISKS.map((r) => {
        let count = 0;
        histogram.forEach((c, i) => {
          if (riskOf((i + 0.5) / n, thresholds) === r) count += c;
        });
        return { risk: r, count, share: count / total };
      }),
    [histogram, thresholds, n, total],
  );

  return (
    <div>
      <div ref={ref} className="relative w-full" style={{ height }} onMouseLeave={() => setHover(null)}>
        {width > 0 && (
          <svg width={width} height={height} role="img" aria-label={`Distribution of predicted churn probability across ${int(total)} ${label}`}>
            {[0.25, 0.5, 0.75, 1].map((f) => (
              <line key={f} x1={0} x2={width} y1={padTop + innerH * (1 - f)} y2={padTop + innerH * (1 - f)} stroke={rule} strokeDasharray="2 4" />
            ))}
            {histogram.map((c, i) => {
              const h = (c / max) * innerH;
              const r = riskOf((i + 0.5) / n, thresholds);
              return (
                <motion.rect
                  key={i}
                  x={i * bw + 0.75}
                  width={Math.max(bw - 1.5, 1)}
                  y={padTop + innerH - h}
                  height={h}
                  fill={RISK_COLOR[r]}
                  opacity={hover === null || hover === i ? 1 : 0.45}
                  initial={{ scaleY: 0 }}
                  animate={{ scaleY: 1 }}
                  style={{ transformOrigin: `0px ${padTop + innerH}px`, transformBox: "view-box" }}
                  transition={{ duration: 0.55, delay: 0.1 + i * 0.008, ease: EASE }}
                  onMouseEnter={() => setHover(i)}
                />
              );
            })}
            {/* hit areas for empty bins */}
            {histogram.map((_, i) => (
              <rect key={`h${i}`} x={i * bw} width={bw} y={padTop} height={innerH} fill="transparent" onMouseEnter={() => setHover(i)} />
            ))}
            <line x1={0} x2={width} y1={padTop + innerH} y2={padTop + innerH} stroke={ink} strokeWidth={1} />
            {(["medium", "high", "critical"] as const).map((k) => {
              const x = thresholds[k] * width;
              return (
                <g key={k}>
                  <line x1={x} x2={x} y1={6} y2={padTop + innerH} stroke={ink} strokeWidth={1} strokeDasharray="1 3" />
                  <text x={x + 4} y={14} fill={ink} fontSize={10.5} fontFamily="var(--font-body)">
                    {Math.round(thresholds[k] * 100)}%
                  </text>
                </g>
              );
            })}
            {[0, 0.2, 0.4, 0.6, 0.8, 1].map((t) => (
              <text key={t} x={Math.min(Math.max(t * width, 0), width)} y={height - 5} fill={muted} fontSize={10.5} fontFamily="var(--font-body)" textAnchor={t === 0 ? "start" : t === 1 ? "end" : "middle"}>
                {Math.round(t * 100)}%
              </text>
            ))}
          </svg>
        )}
        {hover !== null && width > 0 && (
          <FloatingTip x={(hover + 0.5) * bw} y={padTop} containerWidth={width}>
            <TipCard
              title={`Probability ${hover * (100 / n)}–${(hover + 1) * (100 / n)}%`}
              rows={[
                { label: label[0].toUpperCase() + label.slice(1), value: int(histogram[hover]) },
                { label: "Share of total", value: pct(histogram[hover] / total) },
                { label: "Band", value: RISK_LABEL[riskOf((hover + 0.5) / n, thresholds)], color: RISK_COLOR[riskOf((hover + 0.5) / n, thresholds)] },
              ]}
            />
          </FloatingTip>
        )}
      </div>
      {showLedger && (
        <div className="mt-3 grid grid-cols-4" style={{ color: ink }}>
          {bands.map((b, i) => (
            <motion.div key={b.risk} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.5 + i * 0.06, duration: 0.3 }} className="border-t-2 pr-2 pt-2" style={{ borderColor: RISK_COLOR[b.risk] }}>
              <div className="text-[10.5px] uppercase tracking-[0.12em]" style={{ color: muted }}>
                {RISK_LABEL[b.risk]}
              </div>
              <div className="num mt-0.5 text-[17px] font-medium">{int(b.count)}</div>
              <div className="num text-[11px]" style={{ color: muted }}>
                {pct(b.share)}
              </div>
            </motion.div>
          ))}
        </div>
      )}
    </div>
  );
}
