"use client";

import clsx from "clsx";
import { motion } from "motion/react";
import { useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { axisProps, CHART, ChartFrame, Legend, TipCard, type RTooltipProps } from "@/components/charts/core";
import { useWorkspace } from "@/components/shell/workspace-context";
import { GeneratePredictions } from "@/components/ui/actions";
import { EASE, EmptyState, ErrorState, Figure, LinkButton, Notice, PageHeader, Section, Skeleton, StatusDot, Tag } from "@/components/ui/primitives";
import { dateTime, dec, int, pct } from "@/lib/format";
import { useApi } from "@/lib/use-api";
import type { DriftRow, Monitoring } from "@/lib/types";

const STATUS_TONE: Record<string, "sage" | "ochre" | "terra" | "neutral"> = { stable: "sage", moderate: "ochre", significant: "terra", absent: "neutral" };

export default function MonitoringPage() {
  const [batchId, setBatchId] = useState<number | undefined>(undefined);
  const { data, error, loading, reload } = useApi<Monitoring>("/monitoring/overview", { query: { batch_id: batchId } });
  const { dataset, info } = useWorkspace();
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading || !data) return <div><Head /><Skeleton className="mt-8 h-24" /><Skeleton className="mt-6 h-80" /></div>;
  const snap = data.snapshot;
  return (
    <div>
      <Head meta={data.selected_batch ? [{ label: "Inspecting batch", value: `#${data.selected_batch.id}` }, { label: "Model", value: data.selected_batch.model_label }, { label: "Dataset", value: data.selected_batch.dataset_name }] : []} />
      <div className="grid grid-cols-2 gap-y-6 border-b border-rule py-7 md:grid-cols-5">
        <Figure label="Active model" value={<span className="text-[19px]">{data.active_model?.label ?? "—"}</span>} sub={data.active_model ? `trained ${dateTime(data.active_model.trained_at)}` : "none activated"} />
        <Figure label="Model version" value={data.active_model ? `v${data.active_model.version}` : "—"} sub={data.active_model ? `held-out ROC-AUC ${dec(data.active_model.roc_auc)}` : undefined} />
        <Figure label="Prediction batches" value={int(data.prediction_volume.batches)} />
        <Figure label="Rows scored" value={int(data.prediction_volume.rows_scored)} sub="across all batches" />
        <Figure label="Prediction drift" value={snap ? dec(snap.prediction_drift.psi) : "—"} sub={snap ? `PSI · ${snap.prediction_drift.status}` : "no batch"} tone={snap && snap.prediction_drift.status !== "stable" ? "terra" : undefined} />
      </div>
      <div className="mt-6"><Notice title="Monitoring limitations"><ul className="list-disc space-y-1 pl-4">{data.limitations.map((l) => <li key={l}>{l}</li>)}</ul></Notice></div>

      {data.history.length === 0 ? (
        <div className="mt-8"><EmptyState title="No predictions yet" body="Monitoring compares each scored batch with the training data, so score a dataset first." action={info?.active_model ? <GeneratePredictions datasetId={dataset?.id ?? null} /> : <LinkButton href="/app/models" variant="primary">Activate a model</LinkButton>} /></div>
      ) : (
        <>
          <Section kicker="History" title="Prediction history" description="Every scoring run is stored with the model version and dataset version it used, so results can be reproduced. Select a batch to inspect its drift.">
            <div className="scroll-quiet overflow-x-auto">
              <table className="w-full min-w-[44rem] text-[12.5px]">
                <thead><tr className="border-b border-ink text-left text-[10.5px] uppercase tracking-[0.1em] text-muted"><th className="py-2 font-medium">Batch</th><th className="py-2 font-medium">Status</th><th className="py-2 font-medium">Model</th><th className="py-2 font-medium">Dataset</th><th className="py-2 text-right font-medium">Rows</th><th className="py-2 text-right font-medium">In training</th><th className="py-2 text-right font-medium">Mean prob.</th><th className="py-2 text-right font-medium">Scored</th></tr></thead>
                <tbody>
                  {data.history.map((h) => (
                    <tr key={h.id} onClick={() => h.status === "completed" && setBatchId(h.id)} className={clsx("border-b border-rule/70 transition-colors", h.status === "completed" && "cursor-pointer", data.selected_batch?.id === h.id ? "bg-paper-2" : "hover:bg-paper-2/50")}>
                      <td className="num py-2">#{h.id}</td>
                      <td className="py-2"><StatusDot status={h.status} />{h.error && <span className="ml-2 text-[11px] text-terra" title={h.error}>error</span>}</td>
                      <td className="py-2">{h.model_label}</td>
                      <td className="py-2 text-ink-2">{h.dataset_name}</td>
                      <td className="num py-2 text-right">{int(h.n_rows)}</td>
                      <td className="num py-2 text-right text-muted">{int(h.n_in_training)}</td>
                      <td className="num py-2 text-right">{pct(h.mean_probability)}</td>
                      <td className="num py-2 text-right text-muted">{dateTime(h.completed_at ?? h.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
          {snap && (
            <>
              <Section kicker="Drift" title="Training versus this batch" description={`Reference: the model's training split (${int(data.training_reference.n_train)} rows). Numeric features are compared on training deciles, categorical features on category shares.`}>
                <div className="grid gap-x-12 gap-y-10 lg:grid-cols-[1fr_1fr]">
                  <ChartFrame title="Prediction distribution drift" subtitle={`PSI ${dec(snap.prediction_drift.psi)} (${snap.prediction_drift.status}). Reference: ${snap.prediction_drift.reference_source}.`} legend={<Legend items={[{ key: "r", label: "Reference", color: CHART.ruleStrong }, { key: "c", label: "This batch", color: CHART.terra }]} />}>
                    <div className="h-64">
                      <ResponsiveContainer>
                        <BarChart data={snap.prediction_drift.bins} margin={{ top: 8, right: 4, bottom: 0, left: -12 }} barGap={1}>
                          <CartesianGrid stroke={CHART.rule} strokeDasharray="2 4" vertical={false} />
                          <XAxis dataKey="label" {...axisProps} interval={1} />
                          <YAxis {...axisProps} tickFormatter={(v: number) => `${Math.round(v * 100)}%`} />
                          <Tooltip cursor={{ fill: CHART.paper2 }} content={({ active, payload }: RTooltipProps) => {
                            if (!active || !payload?.length) return null;
                            const p = payload[0].payload as { label: string; reference: number; current: number };
                            return <TipCard title={`Probability ${p.label}`} rows={[{ label: "Reference share", value: pct(p.reference), color: CHART.ruleStrong }, { label: "Batch share", value: pct(p.current), color: CHART.terra }, { label: "Difference", value: `${((p.current - p.reference) * 100).toFixed(1)} pts` }]} />;
                          }} />
                          <Bar dataKey="reference" fill={CHART.ruleStrong} animationDuration={700} />
                          <Bar dataKey="current" fill={CHART.terra} animationDuration={900} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </ChartFrame>
                  <FeatureDrift rows={snap.feature_drift} />
                </div>
              </Section>
              <Section kicker="Completeness" title="Missing feature rates" description="Share of missing values per model feature, at training time and in this batch. A jump usually means an upstream data problem.">
                <MissingRates rows={snap.missing_rates} />
              </Section>
              <Section kicker="Performance" title="Measured performance" description="Live performance can only be measured where real outcomes are known.">
                {!snap.performance ? (
                  <Notice>This batch has no outcome labels, so live accuracy is unknown. Drift above is the only available signal, and it is a proxy: it does not prove that performance has dropped.</Notice>
                ) : !snap.performance.available ? (
                  <Notice tone="ochre">{snap.performance.note} ({int(snap.performance.n_labelled)} labelled out-of-sample rows.)</Notice>
                ) : (
                  <div>
                    <div className="grid grid-cols-2 gap-y-5 md:grid-cols-6">
                      {(["roc_auc", "pr_auc", "precision", "recall", "f1", "brier"] as const).map((k) => (
                        <Figure key={k} label={k.replace("_", "-").toUpperCase()} value={dec(snap.performance && snap.performance.available ? snap.performance[k] : null)} sub={data.training_reference.test_metrics ? `training test: ${dec(data.training_reference.test_metrics[k])}` : undefined} />
                      ))}
                    </div>
                    <p className="mt-4 text-[12.5px] text-muted">{snap.performance.note} n = {int(snap.performance.n_labelled)}. Observed churn {pct(snap.performance.observed_rate)} against mean predicted {pct(snap.performance.mean_predicted)}.</p>
                  </div>
                )}
              </Section>
            </>
          )}
          <Section kicker="Registry" title="Model version history">
            <ul className="border-t border-rule">
              {data.model_history.map((m) => (
                <li key={m.id} className="grid grid-cols-[1fr_auto] items-center gap-4 border-b border-rule/70 py-2.5 text-[13px] sm:grid-cols-[1fr_10rem_8rem_8rem]">
                  <span>{m.label} {data.active_model?.id === m.id && <Tag tone="dark">active</Tag>}</span>
                  <span className="num hidden text-[12px] text-muted sm:block">{dateTime(m.trained_at)}</span>
                  <span className="num hidden text-right text-[12px] sm:block">AUC {dec(m.roc_auc)}</span>
                  <span className="num text-right text-[12px]">PR {dec(m.pr_auc)}</span>
                </li>
              ))}
            </ul>
          </Section>
        </>
      )}
    </div>
  );
}

function Head({ meta = [] }: { meta?: { label: string; value: React.ReactNode }[] }) {
  return <PageHeader index="08 — Model Monitoring" title="Model Monitoring" description="Watch for changes in who you are scoring and in what the model predicts. Without fresh outcomes it measures drift, not accuracy, and it says so." meta={meta} />;
}

function FeatureDrift({ rows }: { rows: DriftRow[] }) {
  const [sel, setSel] = useState<string | null>(rows[0]?.feature ?? null);
  const row = rows.find((r) => r.feature === sel);
  const max = Math.max(...rows.map((r) => r.psi ?? 0), 0.3);
  return (
    <ChartFrame title="Feature drift (PSI)" subtitle="Click a feature to compare its distributions.">
      <ul className="scroll-quiet max-h-52 overflow-y-auto">
        {rows.map((r, i) => (
          <li key={r.feature}>
            <button onClick={() => setSel(r.feature)} className={clsx("grid w-full grid-cols-[9rem_1fr_3.5rem_5.5rem] items-center gap-2 border-b border-rule/70 px-1 py-1.5 text-left text-[12px]", sel === r.feature ? "bg-paper-2" : "hover:bg-paper-2/50")}>
              <span className="truncate">{r.feature}</span>
              <span className="relative h-2 bg-paper-2">
                <span className="absolute inset-y-0 border-l border-dashed border-ink/50" style={{ left: `${(0.1 / max) * 100}%` }} />
                <motion.span className="absolute inset-y-0 left-0" style={{ background: r.status === "significant" ? CHART.terra : r.status === "moderate" ? CHART.ochre : CHART.sage }} initial={{ width: 0 }} animate={{ width: `${((r.psi ?? 0) / max) * 100}%` }} transition={{ duration: 0.5, delay: i * 0.02, ease: EASE }} />
              </span>
              <span className="num text-right">{r.psi == null ? "—" : r.psi.toFixed(3)}</span>
              <span className="text-right"><Tag tone={STATUS_TONE[r.status]}>{r.status}</Tag></span>
            </button>
          </li>
        ))}
      </ul>
      {row?.bins && (
        <div className="mt-4 h-40">
          <ResponsiveContainer>
            <BarChart data={row.bins} margin={{ top: 4, right: 4, bottom: 0, left: -16 }} barGap={1}>
              <XAxis dataKey="label" {...axisProps} tick={{ ...axisProps.tick, fontSize: 9.5 }} interval="preserveStartEnd" />
              <YAxis {...axisProps} tickFormatter={(v: number) => `${Math.round(v * 100)}%`} />
              <Tooltip cursor={{ fill: CHART.paper2 }} content={({ active, payload }: RTooltipProps) => {
                if (!active || !payload?.length) return null;
                const p = payload[0].payload as { label: string; reference: number; current: number };
                return <TipCard title={`${row.feature}: ${p.label}`} rows={[{ label: "Training share", value: pct(p.reference) }, { label: "Batch share", value: pct(p.current) }]} />;
              }} />
              <Bar dataKey="reference" fill={CHART.ruleStrong} />
              <Bar dataKey="current" fill={CHART.ink} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </ChartFrame>
  );
}

function MissingRates({ rows }: { rows: { feature: string; reference: number; current: number }[] }) {
  const flagged = rows.filter((r) => r.reference > 0 || r.current > 0);
  if (flagged.length === 0) return <Notice>No missing values in any model feature, at training time or in this batch.</Notice>;
  return (
    <div className="max-w-3xl">
      {flagged.map((r) => (
        <div key={r.feature} className="grid grid-cols-[10rem_1fr_9rem] items-center gap-3 border-b border-rule/70 py-2 text-[12.5px]">
          <span>{r.feature}</span>
          <span className="flex flex-col gap-1"><span className="h-1.5 bg-rule-strong" style={{ width: `${Math.max(r.reference * 100 * 20, 1)}%` }} /><span className="h-1.5 bg-terra" style={{ width: `${Math.max(r.current * 100 * 20, 1)}%` }} /></span>
          <span className="num text-right">{pct(r.reference, 2)} → {pct(r.current, 2)}</span>
        </div>
      ))}
      <div className="mt-2 text-[11px] text-muted">Bars are scaled ×20 for visibility. Grey: training. Terracotta: this batch.</div>
    </div>
  );
}
