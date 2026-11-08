"use client";

import clsx from "clsx";
import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { axisProps, CHART, ChartFrame, Legend, TipCard, type RTooltipProps } from "@/components/charts/core";
import { SegmentBars } from "@/components/charts/misc";
import { useWorkspace } from "@/components/shell/workspace-context";
import { GeneratePredictions } from "@/components/ui/actions";
import { EASE, EmptyState, ErrorState, Eyebrow, Field, Figure, inputCls, LinkButton, Notice, PageHeader, Section, Segmented, Skeleton } from "@/components/ui/primitives";
import { ApiError, post } from "@/lib/api";
import { compactMoney, currencySymbol, dateTime, int, money, pct, RISK_COLOR, RISK_LABEL } from "@/lib/format";
import { useApi } from "@/lib/use-api";
import type { Insights, ScenarioPoint, ScenarioResult, Segment } from "@/lib/types";

export default function InsightsPage() {
  const { data, error, loading, reload } = useApi<Insights>("/insights");
  const { dataset, info } = useWorkspace();
  if (error?.code === "no_predictions") {
    return (
      <div>
        <Head />
        <div className="mt-8"><EmptyState title="Score customers to see business impact" body="Revenue exposure and retention scenarios are calculated from real predictions, so run the active model over a dataset first." action={info?.active_model ? <GeneratePredictions datasetId={dataset?.id ?? null} /> : <LinkButton href="/app/models" variant="primary">Activate a model</LinkButton>} /></div>
      </div>
    );
  }
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading || !data) return <div><Head /><Skeleton className="mt-8 h-24" /><Skeleton className="mt-6 h-96" /></div>;
  const t = data.totals;
  return (
    <div>
      <Head meta={[{ label: "Batch", value: `#${data.batch.id}` }, { label: "Model", value: data.batch.model_label }, { label: "Scored", value: dateTime(data.batch.completed_at) }]} />
      <div className="grid grid-cols-2 gap-y-6 border-b border-rule py-7 md:grid-cols-5">
        <Figure label="Customers at risk" value={int(t.at_risk)} sub={`≥ ${Math.round(data.thresholds.high * 100)}% probability`} tone="terra" />
        <Figure label="Expected churners" value={int(Math.round(t.expected_churners))} sub="Σ probabilities, whole base" />
        <Figure label="Monthly revenue" value={compactMoney(t.monthly_revenue)} sub={data.roles.monthly_charges ? `Σ ${data.roles.monthly_charges}` : "not mapped"} />
        <Figure label="Revenue at risk / mo" value={compactMoney(t.expected_monthly_loss)} sub="Σ charge × probability" />
        <Figure label="High-risk revenue / mo" value={compactMoney(t.high_risk_monthly_revenue)} sub="Billed to high + critical customers" />
      </div>
      {data.calibration_note && <div className="mt-6"><Notice title="How far to trust expected values">{data.calibration_note}</Notice></div>}

      <Section kicker="Exposure" title="Where the risk sits" description="Mean predicted churn probability per segment. The thin bar is the observed churn rate where outcome labels exist.">
        <div className="grid gap-x-12 gap-y-10 lg:grid-cols-2">
          <SegChart title="Risk by contract type" rows={data.by_contract} role={data.roles.contract} />
          <SegChart title="Risk by tenure" rows={data.by_tenure} role={data.roles.tenure} suffix=" months" />
          <SegChart title="Risk by payment method" rows={data.by_payment} role={data.roles.payment_method} />
          <SegChart title="Risk by monthly charges" rows={data.by_monthly} role={data.roles.monthly_charges} prefix={currencySymbol()} />
        </div>
      </Section>

      <Section kicker="Segments" title="Potential retention segments" description="Risk band crossed with contract type, ranked by expected monthly revenue loss. Low-risk segments are omitted.">
        <div className="scroll-quiet overflow-x-auto">
          <table className="w-full min-w-[40rem] text-[13px]">
            <thead><tr className="border-b border-ink text-left text-[10.5px] uppercase tracking-[0.1em] text-muted"><th className="py-2 font-medium">Segment</th><th className="py-2 text-right font-medium">Customers</th><th className="py-2 text-right font-medium">Mean prob.</th><th className="py-2 text-right font-medium">Expected churners</th><th className="py-2 text-right font-medium">Billed / mo</th><th className="py-2 text-right font-medium">Expected loss / mo</th></tr></thead>
            <tbody>
              {data.retention_segments.map((s, i) => (
                <motion.tr key={s.segment} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: i * 0.03 }} className="border-b border-rule/70 hover:bg-paper-2/60">
                  <td className="py-2"><span className="mr-2 inline-block size-2" style={{ background: RISK_COLOR[s.risk] }} />{s.segment}</td>
                  <td className="num py-2 text-right">{int(s.n)}</td>
                  <td className="num py-2 text-right">{pct(s.mean_probability)}</td>
                  <td className="num py-2 text-right">{s.expected_churners.toFixed(0)}</td>
                  <td className="num py-2 text-right">{money(s.monthly_revenue)}</td>
                  <td className="num py-2 text-right font-medium">{money(s.expected_monthly_loss)}</td>
                </motion.tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
      <Scenario batchId={data.batch.id} hasMonthly={data.has_monthly_charges} high={data.thresholds.high} />
    </div>
  );
}

function Head({ meta = [] }: { meta?: { label: string; value: React.ReactNode }[] }) {
  return <PageHeader index="07 — Business Insights" title="Business Insights" description="Translate churn probabilities into revenue exposure and test retention scenarios. Every assumption is visible and adjustable." meta={meta} />;
}

function SegChart({ title, rows, role, prefix = "", suffix = "" }: { title: string; rows: Segment[]; role?: string; prefix?: string; suffix?: string }) {
  if (!role || rows.length === 0) return <ChartFrame title={title}><Notice>Map a {title.replace("Risk by ", "")} column in Data Studio.</Notice></ChartFrame>;
  const hasObs = rows.some((r) => r.observed_rate != null);
  return (
    <ChartFrame title={title} subtitle={`Column: ${role}`}>
      <SegmentBars rows={rows.map((r) => ({ label: `${prefix}${r.segment}${suffix}`, value: r.mean_probability, n: r.n, secondary: r.observed_rate }))} valueLabel="Mean predicted probability" secondary={hasObs ? { label: "Observed churn rate", color: CHART.ink } : undefined} />
    </ChartFrame>
  );
}

function ScenarioTip({ active, payload }: RTooltipProps) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload as ScenarioPoint;
  return <TipCard title={`Target ≥ ${pct(p.threshold, 0)}`} rows={[{ label: "Customers targeted", value: int(p.targeted) }, { label: "Retained value", value: money(p.retained_value), color: CHART.sage }, { label: "Campaign cost", value: money(p.campaign_cost), color: CHART.terra }, { label: "Net value", value: money(p.net_value), color: CHART.ink }]} note="Hypothetical expected value under the stated assumptions." />;
}

function Scenario({ batchId, hasMonthly, high }: { batchId: number; hasMonthly: boolean; high: number }) {
  const [threshold, setThreshold] = useState(high);
  const [cost, setCost] = useState(25);
  const [success, setSuccess] = useState(0.25);
  const [mode, setMode] = useState<"monthly_x_months" | "flat">(hasMonthly ? "monthly_x_months" : "flat");
  const [months, setMonths] = useState(12);
  const [flat, setFlat] = useState(500);
  const [res, setRes] = useState<ScenarioResult | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  useEffect(() => {
    const t = setTimeout(async () => {
      try {
        setRes(await post<ScenarioResult>("/insights/scenario", { batch_id: batchId, target_threshold: threshold, cost_per_customer: cost, success_rate: success, value_mode: mode, months_retained: months, flat_value: flat }));
        setError(null);
      } catch (e) {
        setError(e as ApiError);
      }
    }, 200);
    return () => clearTimeout(t);
  }, [batchId, threshold, cost, success, mode, months, flat]);
  const r = res?.result;
  return (
    <Section kicker="Scenario" title="Retention campaign scenario" description="Estimate what contacting at-risk customers could be worth. These are hypothetical expected values, not realised revenue.">
      <div className="grid gap-10 lg:grid-cols-[19rem_1fr]">
        <div className="flex flex-col gap-5 border-r-0 border-rule lg:border-r lg:pr-8">
          <Eyebrow>Assumptions</Eyebrow>
          <Field label={`Target customers with probability ≥ ${pct(threshold, 0)}`} htmlFor="sc-t"><input id="sc-t" type="range" className="range w-full" min={0.05} max={0.95} step={0.05} value={threshold} onChange={(e) => setThreshold(Number(e.target.value))} /></Field>
          <Field label={`Campaign cost per customer (${currencySymbol()})`} htmlFor="sc-c"><input id="sc-c" type="number" min={0} className={clsx(inputCls, "num")} value={cost} onChange={(e) => setCost(Math.max(0, Number(e.target.value)))} /></Field>
          <Field label={`Assumed retention success rate · ${pct(success, 0)}`} hint="Share of would-be churners the campaign retains. Measure it with a holdout group before relying on it." htmlFor="sc-s"><input id="sc-s" type="range" className="range w-full" min={0} max={1} step={0.05} value={success} onChange={(e) => setSuccess(Number(e.target.value))} /></Field>
          <Field label="Value of a retained customer">
            <Segmented layoutId="sc-mode" size="sm" value={mode} onChange={setMode} options={[...(hasMonthly ? [{ value: "monthly_x_months" as const, label: "Monthly × months" }] : []), { value: "flat" as const, label: "Flat CLV" }]} />
          </Field>
          {mode === "monthly_x_months" ? (
            <Field label="Months of revenue retained" htmlFor="sc-m" hint="Each customer's own monthly charge × this many months."><input id="sc-m" type="number" min={0} max={120} className={clsx(inputCls, "num")} value={months} onChange={(e) => setMonths(Number(e.target.value))} /></Field>
          ) : (
            <Field label={`Estimated customer lifetime value (${currencySymbol()})`} htmlFor="sc-f"><input id="sc-f" type="number" min={0} className={clsx(inputCls, "num")} value={flat} onChange={(e) => setFlat(Number(e.target.value))} /></Field>
          )}
        </div>
        <div className="min-w-0">
          {error && <ErrorState error={error} compact />}
          {!res && !error && <Skeleton className="h-72" />}
          {r && res && (
            <>
              <div className="grid grid-cols-2 gap-y-5 md:grid-cols-4">
                <Figure label="Customers targeted" value={int(r.targeted)} sub={`${r.expected_churners.toFixed(0)} expected churners among them`} />
                <Figure label="Expected retained" value={r.expected_saved.toFixed(0)} sub="customers (expected value)" />
                <Figure label="Campaign cost" value={compactMoney(r.campaign_cost)} />
                <Figure label="Net expected value" value={<span className={r.net_value < 0 ? "text-terra" : "text-sage-deep"}>{compactMoney(r.net_value)}</span>} sub={r.roi != null ? `ROI ${pct(r.roi, 0)}` : undefined} />
              </div>
              <div className="mt-8">
                <ChartFrame title="Net value across targeting thresholds" subtitle={`Under your assumptions, net expected value peaks at a threshold of ${pct(res.best_threshold, 0)}.`} legend={<Legend items={[{ key: "n", label: "Net value", color: CHART.ink }, { key: "v", label: "Retained value", color: CHART.sage }, { key: "c", label: "Cost", color: CHART.terra, dashed: true }]} />}>
                  <div className="h-64">
                    <ResponsiveContainer>
                      <ComposedChart data={res.sweep} margin={{ top: 8, right: 8, bottom: 0, left: 4 }}>
                        <CartesianGrid stroke={CHART.rule} strokeDasharray="2 4" vertical={false} />
                        <XAxis dataKey="threshold" {...axisProps} tickFormatter={(v: number) => `${Math.round(v * 100)}%`} />
                        <YAxis {...axisProps} tickFormatter={(v: number) => compactMoney(v)} width={56} />
                        <ReferenceLine y={0} stroke={CHART.ink} />
                        <ReferenceLine x={res.sweep.reduce((a, b) => (Math.abs(b.threshold - threshold) < Math.abs(a.threshold - threshold) ? b : a)).threshold} stroke={CHART.ochreDeep} strokeDasharray="3 3" />
                        <Tooltip content={<ScenarioTip />} />
                        <Area dataKey="retained_value" stroke={CHART.sage} fill={CHART.sage} fillOpacity={0.12} strokeWidth={1.5} animationDuration={700} />
                        <Line dataKey="campaign_cost" stroke={CHART.terra} strokeDasharray="5 4" dot={false} strokeWidth={1.5} animationDuration={700} />
                        <Line dataKey="net_value" stroke={CHART.ink} dot={false} strokeWidth={2.2} animationDuration={900} />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                </ChartFrame>
              </div>
              <motion.dl initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ ease: EASE }} className="num mt-6 grid gap-x-6 gap-y-1.5 border-t border-rule pt-4 text-[11.5px] sm:grid-cols-[10rem_1fr]">
                {Object.entries(res.formulas).map(([k, v]) => (
                  <div key={k} className="contents"><dt className="text-muted">{k.replace(/_/g, " ")}</dt><dd className="text-ink-2">{v}</dd></div>
                ))}
              </motion.dl>
              <div className="mt-4"><Notice tone="ochre" title="Hypothetical">{res.disclaimer} {RISK_LABEL.high}-risk targeting assumes the model&apos;s probabilities are calibrated; check the calibration curve in the Model Laboratory.</Notice></div>
            </>
          )}
        </div>
      </div>
    </Section>
  );
}
