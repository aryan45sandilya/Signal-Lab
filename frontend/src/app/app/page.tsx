"use client";

import clsx from "clsx";
import { motion } from "motion/react";
import { ArrowUpRight, Check } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { axisProps, CHART, ChartFrame, Legend, TipCard, type RTooltipProps } from "@/components/charts/core";
import { SegmentBars } from "@/components/charts/misc";
import { RiskSpectrum } from "@/components/charts/risk-spectrum";
import { useWorkspace } from "@/components/shell/workspace-context";
import { GeneratePredictions, LoadSample } from "@/components/ui/actions";
import { EASE, EmptyState, ErrorState, Eyebrow, Figure, LinkButton, Notice, PageHeader, Section, Segmented, Skeleton } from "@/components/ui/primitives";
import { compactMoney, currencySymbol, dateTime, int, money, pct, RISK_COLOR, RISK_LABEL, riskRange } from "@/lib/format";
import { useApi } from "@/lib/use-api";
import type { Overview } from "@/lib/types";

export default function OverviewPage() {
  const { data, error, loading, reload } = useApi<Overview>("/overview");
  const { dataset } = useWorkspace();

  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading || !data) return <OverviewSkeleton />;

  const k = data.kpis;
  return (
    <div>
      <PageHeader
        index="02 — Intelligence overview"
        title="Customer intelligence"
        description="Understand the patterns behind customer retention and identify where intervention matters most."
        meta={
          data.batch
            ? [
                { label: "Dataset", value: data.batch.dataset_name },
                { label: "Scored", value: dateTime(data.batch.completed_at) },
                { label: "Model", value: data.batch.model_label },
                { label: "Trained", value: dateTime(data.batch_model?.trained_at) },
              ]
            : []
        }
      />
      {!data.state.has_predictions || !k ? (
        <Setup state={data.state} datasetId={dataset?.id ?? null} />
      ) : (
        <>
          {!data.batch_is_active_model && (
            <div className="mt-6">
              <Notice tone="ochre" title="These predictions were made by a different model than the active one">
                <div className="mt-1 flex flex-wrap items-center gap-3">
                  <span>The figures below come from {data.batch_model?.label}. The active model is {data.active_model?.label ?? "not set"}.</span>
                  {data.active_model && <GeneratePredictions datasetId={dataset?.id ?? null} label="Re-score with active model" variant="secondary" />}
                </div>
              </Notice>
            </div>
          )}
          <Kpis o={data} />
          <section className="mt-2 grid gap-px bg-slate lg:grid-cols-[1fr_20rem]">
            <div className="ledger-dark bg-slate p-5 sm:p-7">
              <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
                <div>
                  <Eyebrow className="text-slate-muted">Signature · risk spectrum</Eyebrow>
                  <h2 className="mt-1 font-display text-[30px] leading-tight text-slate-ink">Where {int(k.customers)} customers sit on the churn curve</h2>
                </div>
                <div className="num text-[11px] text-slate-muted">50 bins · 2-point probability width</div>
              </div>
              {data.histogram && <RiskSpectrum histogram={data.histogram} thresholds={data.thresholds} dark height={240} />}
            </div>
            <div className="bg-slate-2 p-5 text-slate-ink sm:p-7">
              <Eyebrow className="text-slate-muted">Risk segmentation</Eyebrow>
              <ul className="mt-4 flex flex-col">
                {data.bands?.slice().reverse().map((b, i) => (
                  <motion.li key={b.risk} initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.2 + i * 0.06, ease: EASE }} className="border-b border-slate-3 py-3 last:border-0">
                    <div className="flex items-baseline justify-between">
                      <span className="flex items-center gap-2 text-[13px] font-medium">
                        <span className="inline-block size-2" style={{ background: RISK_COLOR[b.risk] }} />
                        {RISK_LABEL[b.risk]}
                        <span className="num text-[10.5px] text-slate-muted">{riskRange(b.risk, data.thresholds)}</span>
                      </span>
                      <span className="num text-[15px]">{int(b.count)}</span>
                    </div>
                    <div className="num mt-1 flex justify-between text-[11px] text-slate-muted">
                      <span>{pct(b.share)} of base</span>
                      <span>{compactMoney(b.expected_monthly_loss)}/mo expected loss</span>
                    </div>
                  </motion.li>
                ))}
              </ul>
              <Link href="/app/customers" className="mt-4 inline-flex items-center gap-1 text-[12.5px] text-ochre hover:text-slate-ink">
                Investigate customers <ArrowUpRight className="size-3.5" />
              </Link>
            </div>
          </section>
          <Patterns o={data} />
          <Signals o={data} />
        </>
      )}
    </div>
  );
}

function Kpis({ o }: { o: Overview }) {
  const k = o.kpis!;
  const items = [
    { label: "Customers analysed", value: int(k.customers), sub: `${int(o.batch?.n_in_training)} were in the training split` },
    { label: `High risk ≥ ${Math.round(o.thresholds.high * 100)}%`, value: int(k.high_risk), sub: `${int(k.critical)} critical · ${pct(k.high_risk / k.customers)} of base`, tone: "terra" as const },
    { label: "Predicted churn rate", value: pct(k.mean_probability), sub: k.observed_churn_rate != null ? `Mean probability · observed label rate ${pct(k.observed_churn_rate)}` : "Mean predicted probability" },
    { label: "Revenue exposed / month", value: compactMoney(k.expected_monthly_loss), sub: k.monthly_revenue_total ? `Σ charge × probability, of ${compactMoney(k.monthly_revenue_total)} billed` : "Map a monthly-charges column to compute" },
    { label: "Active model", value: o.active_model ? o.active_model.label : "—", sub: o.active_model ? `ROC-AUC ${o.active_model.roc_auc?.toFixed(3)} · PR-AUC ${o.active_model.pr_auc?.toFixed(3)} (held-out)` : "No model activated" },
    { label: "Latest training", value: o.active_model?.trained_at ? new Date(o.active_model.trained_at).toLocaleDateString("en-GB", { day: "2-digit", month: "short" }) : "—", sub: dateTime(o.active_model?.trained_at) },
  ];
  return (
    <div className="grid grid-cols-2 border-b border-rule md:grid-cols-3 xl:grid-cols-6">
      {items.map((it, i) => (
        <motion.div key={it.label} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.08 + i * 0.05, duration: 0.35, ease: EASE }} className={clsx("border-rule py-6 pr-4", i > 0 && "xl:border-l xl:pl-5", i % 2 === 1 && "max-md:border-l max-md:pl-4", i % 3 !== 0 && "md:max-xl:border-l md:max-xl:pl-5")}>
          <Figure label={it.label} value={<span className={clsx(i >= 4 && "text-[19px]")}>{it.value}</span>} sub={it.sub} tone={it.tone} />
        </motion.div>
      ))}
    </div>
  );
}

function TenureTip({ active, payload, label }: RTooltipProps) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload as { n: number; observed_rate: number | null; mean_probability: number };
  return (
    <TipCard
      title={`Tenure ${label} months`}
      rows={[
        ...(p.observed_rate != null ? [{ label: "Observed churn", value: pct(p.observed_rate), color: CHART.ink }] : []),
        { label: "Mean predicted", value: pct(p.mean_probability), color: CHART.terra },
        { label: "Customers", value: int(p.n) },
      ]}
      note={p.observed_rate != null ? "Includes customers used in training; predicted values for them are in-sample." : undefined}
    />
  );
}

function Patterns({ o }: { o: Overview }) {
  const [basis, setBasis] = useState<"observed" | "predicted">(o.has_labels ? "observed" : "predicted");
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const toggle = (key: string) => setHidden((h) => { const n = new Set(h); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const val = (s: { observed_rate: number | null; mean_probability: number }) => (basis === "observed" && s.observed_rate != null ? s.observed_rate : s.mean_probability);
  const ref = basis === "observed" ? o.kpis?.observed_churn_rate : o.kpis?.mean_probability;
  return (
    <Section
      kicker="Patterns"
      title="How churn concentrates"
      description="Observed rates come from the dataset's churn labels. Predicted rates are the mean model probability."
      aside={o.has_labels ? <Segmented layoutId="basis" value={basis} onChange={setBasis} options={[{ value: "observed", label: "Observed" }, { value: "predicted", label: "Predicted" }]} /> : undefined}
    >
      <div className="grid gap-x-12 gap-y-10 lg:grid-cols-2">
        <ChartFrame
          title="Tenure versus churn"
          subtitle={`Churn rate by months since sign-up (${o.roles?.tenure ?? "tenure not mapped"}). Equal-population bins.`}
          legend={<Legend onToggle={toggle} hidden={hidden} items={[...(o.has_labels ? [{ key: "obs", label: "Observed", color: CHART.ink }] : []), { key: "pred", label: "Predicted", color: CHART.terra, dashed: true }]} />}
          footnote={o.time_trend?.reason}
        >
          {o.by_tenure && o.by_tenure.length > 0 ? (
            <div className="h-64">
              <ResponsiveContainer>
                <ComposedChart data={o.by_tenure} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
                  <CartesianGrid stroke={CHART.rule} strokeDasharray="2 4" vertical={false} />
                  <XAxis dataKey="label" {...axisProps} interval="preserveStartEnd" />
                  <YAxis {...axisProps} tickFormatter={(v: number) => `${Math.round(v * 100)}%`} domain={[0, "auto"]} />
                  <Tooltip content={<TenureTip />} cursor={{ stroke: CHART.ruleStrong }} />
                  {o.has_labels && !hidden.has("obs") && <Line type="monotone" dataKey="observed_rate" stroke={CHART.ink} strokeWidth={2} dot={{ r: 2.5, fill: CHART.ink }} animationDuration={900} />}
                  {!hidden.has("pred") && <Line type="monotone" dataKey="mean_probability" stroke={CHART.terra} strokeWidth={2} strokeDasharray="5 4" dot={false} animationDuration={1100} />}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <Notice>Map a tenure column in Data Studio to see this view.</Notice>
          )}
        </ChartFrame>
        <ChartFrame title="Contract type versus churn" subtitle={`${basis === "observed" ? "Observed" : "Predicted"} churn rate per contract. Dashed rule is the population rate.`}>
          {o.by_contract && o.by_contract.length > 0 ? (
            <SegmentBars rows={o.by_contract.map((s) => ({ label: s.segment, value: val(s), n: s.n }))} reference={ref} referenceLabel={`all ${pct(ref)}`} valueLabel={`${basis} churn rate`} color={basis === "observed" ? CHART.ink : CHART.terra} />
          ) : (
            <Notice>Map a contract column in Data Studio to see this view.</Notice>
          )}
        </ChartFrame>
        <ChartFrame title="Monthly charges versus churn" subtitle="Quintiles of monthly charges. The thin bar shows expected monthly loss share.">
          {o.by_monthly && o.by_monthly.length > 0 ? (
            <SegmentBars rows={o.by_monthly.map((s) => ({ label: `${currencySymbol()}${s.segment}`, value: val(s), n: s.n }))} reference={ref} referenceLabel={`all ${pct(ref)}`} valueLabel={`${basis} churn rate`} color={basis === "observed" ? CHART.ink : CHART.terra} />
          ) : (
            <Notice>Map a monthly-charges column to see this view.</Notice>
          )}
        </ChartFrame>
        <ChartFrame title="Revenue at risk" subtitle="Monthly billed revenue per risk band, and the share expected to be lost (charge × probability).">
          <RevenueByBand o={o} />
        </ChartFrame>
      </div>
    </Section>
  );
}

function RevenueByBand({ o }: { o: Overview }) {
  const bands = o.bands ?? [];
  const max = Math.max(...bands.map((b) => b.monthly_revenue ?? 0), 1);
  if (!bands.some((b) => b.monthly_revenue != null)) return <Notice>Map a monthly-charges column to compute revenue exposure.</Notice>;
  return (
    <div className="flex flex-col gap-3 pt-2">
      {bands.slice().reverse().map((b, i) => (
        <div key={b.risk} className="grid grid-cols-[5.5rem_1fr_6.5rem] items-center gap-3">
          <span className="flex items-center gap-2 text-[13px]">
            <span className="size-2" style={{ background: RISK_COLOR[b.risk] }} />
            {RISK_LABEL[b.risk]}
          </span>
          <div className="relative h-6 bg-paper-2">
            <motion.div className="absolute inset-y-0 left-0" style={{ background: RISK_COLOR[b.risk], opacity: 0.25 }} initial={{ width: 0 }} animate={{ width: `${((b.monthly_revenue ?? 0) / max) * 100}%` }} transition={{ duration: 0.6, delay: i * 0.06, ease: EASE }} />
            <motion.div className="absolute inset-y-0 left-0" style={{ background: RISK_COLOR[b.risk] }} initial={{ width: 0 }} animate={{ width: `${((b.expected_monthly_loss ?? 0) / max) * 100}%` }} transition={{ duration: 0.6, delay: 0.15 + i * 0.06, ease: EASE }} />
          </div>
          <div className="text-right">
            <div className="num text-[12.5px] text-ink">{money(b.expected_monthly_loss)}</div>
            <div className="num text-[10.5px] text-muted">of {money(b.monthly_revenue)}</div>
          </div>
        </div>
      ))}
      <div className="mt-1 flex gap-4 text-[11px] text-muted">
        <span className="flex items-center gap-1.5"><span className="h-2 w-3 bg-ink/25" />Billed / month</span>
        <span className="flex items-center gap-1.5"><span className="h-2 w-3 bg-ink" />Expected loss / month</span>
      </div>
    </div>
  );
}

function Signals({ o }: { o: Overview }) {
  const [open, setOpen] = useState<number | null>(null);
  const sig = o.signals ?? [];
  return (
    <Section
      kicker="Evidence"
      title="Signals worth investigating"
      description={
        sig[0]?.basis === "observed"
          ? "Segments whose observed churn rate is at least 1.25× the population rate and significant (two-proportion z-test, p < 0.001). Each one covers at least 3% of customers. These are correlations, not causes."
          : "Segments whose mean predicted churn probability is at least 1.25× the population average. No outcome labels are available, so no significance test is applied."
      }
    >
      {sig.length === 0 ? (
        <Notice>No segment met the evidence thresholds in this dataset, so nothing is shown.</Notice>
      ) : (
        <ol className="border-t border-rule">
          {sig.map((s, i) => (
            <motion.li key={`${s.feature}-${s.segment}`} initial={{ opacity: 0, y: 6 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ delay: i * 0.04, ease: EASE }} className="border-b border-rule">
              <button onClick={() => setOpen(open === i ? null : i)} aria-expanded={open === i} className="grid w-full grid-cols-[2rem_1fr_auto] items-baseline gap-4 py-4 text-left transition-colors hover:bg-paper-2/50 sm:grid-cols-[2.5rem_1fr_7rem_7rem_6rem]">
                <span className="num text-[12px] text-terra">{String(i + 1).padStart(2, "0")}</span>
                <span>
                  <span className="font-display text-[21px] leading-snug text-ink">
                    {s.feature} = <em>{s.segment}</em>
                  </span>
                  <span className="mt-0.5 block text-[12.5px] text-muted">
                    {int(s.n)} customers ({pct(s.share)}). {s.basis === "observed" ? "Observed" : "Predicted"} churn {pct(s.rate)} vs {pct(s.overall_rate)} overall.
                  </span>
                </span>
                <span className="num hidden text-right text-[20px] text-terra sm:block">{s.lift.toFixed(2)}×</span>
                <span className="num hidden text-right text-[12px] text-ink-2 sm:block">{s.p_value != null ? (s.p_value < 1e-10 ? "p < 1e-10" : `p = ${s.p_value.toExponential(1)}`) : "—"}</span>
                <span className="num text-right text-[12px] text-ink-2">{s.expected_monthly_loss != null ? `${compactMoney(s.expected_monthly_loss)}/mo` : ""}</span>
              </button>
              {open === i && (
                <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} transition={{ duration: 0.25, ease: EASE }} className="overflow-hidden">
                  <div className="num mb-4 ml-10 border-l-2 border-ochre bg-paper-2/50 px-4 py-3 text-[11.5px] leading-relaxed text-ink-2 sm:ml-14">{s.calculation}</div>
                </motion.div>
              )}
            </motion.li>
          ))}
        </ol>
      )}
    </Section>
  );
}

function Setup({ state, datasetId }: { state: Overview["state"]; datasetId: number | null }) {
  const steps = [
    { done: state.has_dataset, title: "Import a dataset", body: "Upload a customer CSV, or load the IBM Telco sample dataset.", action: !state.has_dataset ? <div className="flex flex-wrap gap-2"><LinkButton href="/app/data?upload=1" variant="primary">Upload CSV</LinkButton><LoadSample /></div> : null },
    { done: state.has_model, title: "Train and compare models", body: "Logistic Regression, Random Forest and XGBoost, evaluated on a held-out test split.", action: state.has_dataset && !state.has_model ? <LinkButton href="/app/models?train=1" variant="primary">Open Model Laboratory</LinkButton> : null },
    { done: state.has_active_model, title: "Activate a model", body: "Choose which trained version serves predictions.", action: state.has_model && !state.has_active_model ? <LinkButton href="/app/models" variant="primary">Choose a model</LinkButton> : null },
    { done: state.has_predictions, title: "Score customers", body: "Run the active model over the dataset to produce churn probabilities.", action: state.has_active_model && !state.has_predictions ? <GeneratePredictions datasetId={datasetId} /> : null },
  ];
  return (
    <div className="mt-8">
      <EmptyState
        title="Nothing to analyse yet"
        body="Every figure on this page is computed from your own data and a model you trained. Complete these steps and the overview fills in."
      />
      <ol className="mt-6 grid gap-px border border-rule bg-rule md:grid-cols-4">
        {steps.map((s, i) => (
          <li key={s.title} className="flex flex-col gap-3 bg-paper p-5">
            <div className="flex items-center justify-between">
              <span className="num text-[11px] text-terra">STEP {i + 1}</span>
              {s.done && <Check className="size-4 text-sage-deep" aria-label="done" />}
            </div>
            <div className={clsx("text-[15px] font-semibold", s.done ? "text-muted line-through decoration-rule-strong" : "text-ink")}>{s.title}</div>
            <p className="text-[12.5px] leading-relaxed text-muted">{s.body}</p>
            {s.action && <div className="mt-auto pt-2">{s.action}</div>}
          </li>
        ))}
      </ol>
    </div>
  );
}

function OverviewSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading overview">
      <Skeleton className="h-4 w-40" />
      <Skeleton className="mt-4 h-14 w-[28rem] max-w-full" />
      <Skeleton className="mt-3 h-4 w-[34rem] max-w-full" />
      <div className="mt-10 grid grid-cols-2 gap-6 md:grid-cols-6">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i}>
            <Skeleton className="h-3 w-24" />
            <Skeleton className="mt-3 h-7 w-20" />
          </div>
        ))}
      </div>
      <Skeleton className="mt-8 h-80 w-full" />
    </div>
  );
}
