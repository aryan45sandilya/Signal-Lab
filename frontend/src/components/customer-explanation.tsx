"use client";

import { motion } from "motion/react";
import { Waterfall } from "@/components/charts/explain";
import { EASE, ErrorState, Eyebrow, Notice, Skeleton } from "@/components/ui/primitives";
import { pct, signed } from "@/lib/format";
import { useApi } from "@/lib/use-api";
import type { Contribution, Explanation } from "@/lib/types";

const fmt = (v: Contribution["value"]) => (v == null ? "missing" : typeof v === "number" ? (Number.isInteger(v) ? String(v) : v.toFixed(2)) : v);

export function CustomerExplanation({ customerId, batchId, maxRows = 10 }: { customerId: string; batchId?: number; maxRows?: number }) {
  const { data, error, loading, reload } = useApi<Explanation>(`/customers/${encodeURIComponent(customerId)}/explanation`, { query: { batch_id: batchId } });
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading || !data) {
    return (
      <div className="flex flex-col gap-2" aria-busy="true" aria-label="Computing explanation">
        {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-5" />)}
        <div className="num text-[11px] text-muted">Computing SHAP values for this customer…</div>
      </div>
    );
  }
  const unit = data.output_space === "log_odds" ? "log-odds" : "probability";
  return (
    <div>
      <div className="grid grid-cols-3 gap-4 border-y border-rule py-4">
        <div><div className="text-[10.5px] uppercase tracking-[0.1em] text-muted">Baseline</div><div className="num text-[18px]">{pct(data.base_probability)}</div><div className="text-[11px] text-muted">average model output</div></div>
        <div><div className="text-[10.5px] uppercase tracking-[0.1em] text-muted">Net contribution</div><div className="num text-[18px]">{signed(data.model_output - data.base_value)}</div><div className="text-[11px] text-muted">{unit}</div></div>
        <div><div className="text-[10.5px] uppercase tracking-[0.1em] text-muted">Final probability</div><div className="num text-[18px] text-terra">{pct(data.reconstructed_probability)}</div><div className="text-[11px] text-muted">served: {pct(data.predicted_probability)}</div></div>
      </div>
      <div className="mt-5">
        <Waterfall contributions={data.contributions} base={data.base_value} output={data.model_output} space={data.output_space} maxRows={maxRows} baseProb={data.base_probability} finalProb={data.reconstructed_probability} />
      </div>
      <div className="mt-6 grid gap-6 sm:grid-cols-2">
        <FactorList title="Factors increasing risk" items={data.increasing} tone="terra" />
        <FactorList title="Factors reducing risk" items={data.decreasing} tone="sage" />
      </div>
      <div className="mt-6">
        <Notice title="Attribution, not causation">
          These values show how much each input moved <em>this model&apos;s</em> output for this customer, compared with an average customer ({data.model.label}, {data.output_space === "log_odds" ? "contributions in log-odds, so they add up before the logistic transform" : "contributions in probability units"}). They do not show that a feature causes churn, or that changing it would change the outcome.
        </Notice>
      </div>
    </div>
  );
}

function FactorList({ title, items, tone }: { title: string; items: Contribution[]; tone: "terra" | "sage" }) {
  return (
    <div>
      <Eyebrow className="mb-2">{title}</Eyebrow>
      {items.length === 0 ? <div className="text-[12.5px] text-muted">None.</div> : (
        <ul className="flex flex-col">
          {items.slice(0, 6).map((c, i) => (
            <motion.li key={c.feature} initial={{ opacity: 0, x: -4 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.2 + i * 0.05, ease: EASE }} className="flex items-baseline justify-between gap-3 border-b border-rule/70 py-1.5 text-[12.5px]">
              <span className="min-w-0 truncate"><span className="text-ink">{c.feature}</span> <span className="num text-muted">= {fmt(c.value)}</span></span>
              <span className={`num shrink-0 ${tone === "terra" ? "text-terra" : "text-sage-deep"}`}>{signed(c.contribution)}</span>
            </motion.li>
          ))}
        </ul>
      )}
    </div>
  );
}
