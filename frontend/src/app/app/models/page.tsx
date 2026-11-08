"use client";

import clsx from "clsx";
import { AnimatePresence, motion } from "motion/react";
import { Check, CircleSlash, FlaskConical, Loader2, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Scatter, ComposedChart, Tooltip, XAxis, YAxis } from "recharts";
import { axisProps, CHART, ChartFrame, Legend, TipCard, type RTooltipProps } from "@/components/charts/core";
import { ImportanceBars } from "@/components/charts/explain";
import { ConfusionMatrix } from "@/components/charts/misc";
import { useWorkspace } from "@/components/shell/workspace-context";
import { Button, EASE, EmptyState, ErrorState, Eyebrow, Field, inputCls, LinkButton, Notice, PageHeader, Section, Segmented, Skeleton, StatusDot, Tag, Toggle } from "@/components/ui/primitives";
import { api, ApiError, post } from "@/lib/api";
import { ALGO_LABEL, dateTime, dec, int, pct, secs } from "@/lib/format";
import { invalidateAll, useApi } from "@/lib/use-api";
import type { Algorithm, Experiment, ModelMetrics, ModelVersion } from "@/lib/types";

const ALGOS: Algorithm[] = ["logistic_regression", "random_forest", "xgboost"];
const STAGES: Record<string, string> = { cross_validation: "Cross-validation", tuning: "Tuning + CV", fitting: "Fit on train split", evaluation: "Held-out evaluation", explanation: "SHAP explanation", registration: "Register artifact" };
const COLORS: Record<Algorithm, string> = { logistic_regression: CHART.sage, random_forest: CHART.ochreDeep, xgboost: CHART.terra };

export default function ModelsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <ModelLab />
    </Suspense>
  );
}

function ModelLab() {
  const params = useSearchParams();
  const { dataset, info, reload: reloadWs } = useWorkspace();
  const [showForm, setShowForm] = useState(params.get("train") === "1");
  const exps = useApi<Experiment[]>("/models/experiments");
  const running = exps.data?.some((e) => e.status === "queued" || e.status === "running");
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => exps.reload(), 1200);
    return () => clearInterval(t);
  }, [running, exps]);
  const wasRunning = useRef(false);
  useEffect(() => {
    if (wasRunning.current && !running) { reloadWs(); invalidateAll(); }
    wasRunning.current = Boolean(running);
  }, [running, reloadWs]);

  const models = useMemo(() => (exps.data ?? []).flatMap((e) => e.models.map((m) => ({ ...m, experiment: e }))), [exps.data]);
  const completed = models.filter((m) => m.status === "completed");

  return (
    <div>
      <PageHeader
        index="04 — Model Laboratory"
        title="Model Laboratory"
        description="Train candidate models under the same split, compare them on metrics suited to an imbalanced outcome, and choose which version serves predictions."
        meta={[
          { label: "Experiments", value: int(exps.data?.length ?? 0) },
          { label: "Trained versions", value: int(completed.length) },
          { label: "Active", value: info?.active_model?.label ?? "none" },
          { label: "Tracking", value: "MLflow" },
        ]}
        actions={<Button variant="primary" icon={<FlaskConical className="size-4" />} onClick={() => setShowForm((s) => !s)} disabled={!dataset}>{showForm ? "Close" : "New experiment"}</Button>}
      />
      {!dataset ? (
        <div className="mt-8"><EmptyState title="Import data first" body="Models are trained against a dataset version with a binary target column." action={<LinkButton href="/app/data?upload=1" variant="primary">Go to Data Studio</LinkButton>} /></div>
      ) : (
        <>
          <AnimatePresence initial={false}>
            {showForm && (
              <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.3, ease: EASE }} className="overflow-hidden">
                <TrainForm onLaunched={() => { setShowForm(false); exps.reload(); }} busy={Boolean(running)} />
              </motion.div>
            )}
          </AnimatePresence>
          {exps.error && <div className="mt-6"><ErrorState error={exps.error} onRetry={exps.reload} /></div>}
          {exps.loading && <Skeleton className="mt-8 h-56" />}
          {exps.data && exps.data.length === 0 && !showForm && (
            <div className="mt-8"><EmptyState title="Train your first model" body="Launch an experiment to fit Logistic Regression, Random Forest and XGBoost on the same stratified split. Progress below reflects the real job stages on the server." action={<Button variant="primary" onClick={() => setShowForm(true)}>Configure experiment</Button>} /></div>
          )}
          {exps.data && exps.data.length > 0 && <Runs experiments={exps.data} onChange={() => { exps.reload(); reloadWs(); }} />}
          {completed.length > 0 && <Comparison models={completed} onActivated={() => { exps.reload(); reloadWs(); invalidateAll(); }} />}
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ training form
function TrainForm({ onLaunched, busy }: { onLaunched: () => void; busy: boolean }) {
  const { dataset, info } = useWorkspace();
  const [algos, setAlgos] = useState<Algorithm[]>(ALGOS);
  const [testSize, setTestSize] = useState(0.2);
  const [seed, setSeed] = useState(42);
  const [folds, setFolds] = useState(5);
  const [tune, setTune] = useState(false);
  const [iters, setIters] = useState(12);
  const [metric, setMetric] = useState("pr_auc");
  const [imbalance, setImbalance] = useState<"none" | "class_weight">("none");
  const [dropDup, setDropDup] = useState(false);
  const [threshold, setThreshold] = useState(0.5);
  const [params, setParams] = useState<Record<string, Record<string, string>>>({});
  const [error, setError] = useState<ApiError | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const target = dataset?.latest?.target_column;

  const launch = async () => {
    setError(null);
    if (!algos.length) { setError(new ApiError("Select at least one algorithm.", 422, "invalid")); return; }
    if (!Number.isInteger(seed) || seed < 0) { setError(new ApiError("Random seed must be a non-negative integer.", 422, "invalid")); return; }
    setSubmitting(true);
    const parsed: Record<string, Record<string, number | string | null>> = {};
    for (const [a, ps] of Object.entries(params)) {
      parsed[a] = {};
      for (const [k, v] of Object.entries(ps)) {
        if (v === "") continue;
        const n = Number(v);
        parsed[a][k] = v === "None" ? null : Number.isFinite(n) ? n : v;
      }
    }
    try {
      await post("/models/train", { dataset_id: dataset!.id, algorithms: algos, test_size: testSize, random_seed: seed, cv_folds: folds, tune, tuning_iterations: iters, tuning_metric: metric, imbalance, drop_duplicates: dropDup, decision_threshold: threshold, params: parsed });
      onLaunched();
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mt-8 border border-rule-strong bg-paper-2/40">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rule px-5 py-3">
        <div className="text-[13px]"><span className="text-muted">Dataset</span> <span className="font-semibold">{dataset?.name}</span> <span className="text-muted">· target</span> <span className="num">{target ?? "not set"}</span></div>
        {!target && <Tag tone="terra">Select a target in Data Studio</Tag>}
      </div>
      <div className="grid gap-x-10 gap-y-6 p-5 lg:grid-cols-3">
        <div className="flex flex-col gap-3">
          <Eyebrow>Algorithms</Eyebrow>
          {ALGOS.map((a) => (
            <label key={a} className="flex cursor-pointer items-center gap-3 text-[13.5px]">
              <input type="checkbox" className="size-3.5 accent-[var(--color-ink)]" checked={algos.includes(a)} onChange={(e) => setAlgos(e.target.checked ? [...algos, a] : algos.filter((x) => x !== a))} />
              <span className="inline-block h-2 w-3" style={{ background: COLORS[a] }} />
              {ALGO_LABEL[a]}
            </label>
          ))}
          <Eyebrow className="mt-3">Hyperparameters</Eyebrow>
          <div className="flex flex-col gap-3">
            {algos.map((a) => (
              <details key={a} className="group border-b border-rule pb-2">
                <summary className="cursor-pointer text-[12.5px] font-medium text-ink-2">{ALGO_LABEL[a]} {tune && <span className="text-muted">(search space used while tuning)</span>}</summary>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  {Object.entries(info?.default_params[a] ?? {}).map(([k, v]) => (
                    <Field key={k} label={k} htmlFor={`${a}-${k}`}>
                      <input id={`${a}-${k}`} className={clsx(inputCls, "num h-8")} placeholder={String(v)} value={params[a]?.[k] ?? ""} onChange={(e) => setParams({ ...params, [a]: { ...params[a], [k]: e.target.value } })} />
                    </Field>
                  ))}
                </div>
              </details>
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-4">
          <Eyebrow>Validation</Eyebrow>
          <Field label={`Held-out test split · ${Math.round(testSize * 100)}%`} hint="Stratified on the target. Never used for tuning." htmlFor="ts">
            <input id="ts" type="range" min={0.1} max={0.4} step={0.05} value={testSize} onChange={(e) => setTestSize(Number(e.target.value))} className="range w-full" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Random seed" htmlFor="seed"><input id="seed" type="number" min={0} className={clsx(inputCls, "num")} value={seed} onChange={(e) => setSeed(Number(e.target.value))} /></Field>
            <Field label="CV folds" htmlFor="folds"><input id="folds" type="number" min={2} max={10} className={clsx(inputCls, "num")} value={folds} onChange={(e) => setFolds(Math.min(10, Math.max(2, Number(e.target.value))))} /></Field>
          </div>
          <Toggle checked={tune} onChange={setTune} label="Hyperparameter search" description="Randomised search with stratified K-fold on the training split only." />
          {tune && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Iterations" htmlFor="iters"><input id="iters" type="number" min={2} max={60} className={clsx(inputCls, "num")} value={iters} onChange={(e) => setIters(Number(e.target.value))} /></Field>
              <Field label="Optimise" htmlFor="metric">
                <select id="metric" className={inputCls} value={metric} onChange={(e) => setMetric(e.target.value)}>
                  <option value="pr_auc">PR-AUC</option><option value="roc_auc">ROC-AUC</option><option value="f1">F1</option><option value="recall">Recall</option><option value="precision">Precision</option>
                </select>
              </Field>
            </div>
          )}
        </div>
        <div className="flex flex-col gap-4">
          <Eyebrow>Imbalance & decisions</Eyebrow>
          <Field label="Class imbalance handling" hint={imbalance === "none" ? "Keeps probabilities calibrated, which revenue estimates need." : "Re-weights the minority class. Recall at 0.5 goes up, but probabilities run high."}>
            <Segmented layoutId="imb" value={imbalance} onChange={setImbalance} size="sm" options={[{ value: "none", label: "None" }, { value: "class_weight", label: "Class weights" }]} />
          </Field>
          <Field label={`Decision threshold · ${threshold.toFixed(2)}`} hint="Used for precision, recall, F1 and the confusion matrix. You can explore other thresholds after training." htmlFor="thr">
            <input id="thr" type="range" min={0.1} max={0.9} step={0.05} value={threshold} onChange={(e) => setThreshold(Number(e.target.value))} className="range w-full" />
          </Field>
          <Toggle checked={dropDup} onChange={setDropDup} label="Drop duplicate rows" description="Removes exact duplicates before splitting. The count is recorded." />
          <div className="mt-auto flex flex-col gap-2 pt-2">
            <Button variant="primary" onClick={launch} loading={submitting} disabled={!target || busy}>{busy ? "An experiment is running" : `Train ${algos.length} model${algos.length === 1 ? "" : "s"}`}</Button>
            {error && <ErrorState error={error} compact />}
          </div>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ runs
function Runs({ experiments, onChange }: { experiments: Experiment[]; onChange: () => void }) {
  const [showAll, setShowAll] = useState(false);
  const list = showAll ? experiments : experiments.slice(0, 3);
  return (
    <Section kicker="Experiment log" title="Training runs" description="Each stage below is reported by the training worker as it happens. Failures and cancellations are kept on record.">
      <div className="flex flex-col gap-5">
        {list.map((e) => <Run key={e.id} e={e} onChange={onChange} />)}
      </div>
      {experiments.length > 3 && <button onClick={() => setShowAll(!showAll)} className="mt-4 text-[12.5px] text-muted underline-offset-2 hover:text-ink hover:underline">{showAll ? "Show recent only" : `Show all ${experiments.length} experiments`}</button>}
    </Section>
  );
}

function Run({ e, onChange }: { e: Experiment; onChange: () => void }) {
  const live = e.status === "running" || e.status === "queued";
  const [cancelling, setCancelling] = useState(false);
  const c = e.config as Record<string, unknown>;
  return (
    <motion.article layout className={clsx("border", live ? "border-ink" : "border-rule")}>
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-rule px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-3"><span className="num text-[11px] text-terra">EXP-{String(e.id).padStart(3, "0")}</span><StatusDot status={e.status} /></div>
          <div className="mt-0.5 truncate text-[14px] font-semibold">{e.name}</div>
          <div className="num mt-0.5 text-[11px] text-muted">
            split {Math.round(Number(c.test_size) * 100)}% · seed {String(c.random_seed)} · {String(c.cv_folds)}-fold CV · {c.tune ? `tuned ×${String(c.tuning_iterations)} on ${String(c.tuning_metric)}` : "default params"} · imbalance {String(c.imbalance)} · {dateTime(e.created_at)}
          </div>
        </div>
        {live && <Button size="sm" variant="danger" loading={cancelling} onClick={async () => { setCancelling(true); try { await post(`/models/experiments/${e.id}/cancel`); onChange(); } finally { setCancelling(false); } }}>Cancel</Button>}
      </header>
      {e.error && <div className="px-4 pt-3"><ErrorState error={new Error(e.error)} compact /></div>}
      <ul>
        {e.models.map((m) => <ModelProgress key={m.id} m={m} tuned={Boolean(c.tune)} />)}
      </ul>
    </motion.article>
  );
}

function ModelProgress({ m, tuned }: { m: ModelVersion; tuned: boolean }) {
  const stages = [tuned ? "tuning" : "cross_validation", "fitting", "evaluation", "explanation", "registration"];
  return (
    <li className="grid gap-3 border-b border-rule/70 px-4 py-3 last:border-0 md:grid-cols-[13rem_1fr_15rem] md:items-center">
      <div className="flex items-center gap-2.5">
        <span className="inline-block h-2 w-3" style={{ background: COLORS[m.algorithm] }} />
        <span className="text-[13.5px] font-medium">{ALGO_LABEL[m.algorithm]}</span>
        <span className="num text-[11px] text-muted">v{m.version}</span>
        {m.is_active && <Tag tone="dark">active</Tag>}
      </div>
      <ol className="flex items-center gap-1" aria-label="Training stages">
        {stages.map((s, i) => {
          const done = m.status === "completed" || i < m.stage_index;
          const now = m.status === "running" && i === m.stage_index;
          const failed = (m.status === "failed" || m.status === "cancelled") && i === m.stage_index;
          return (
            <li key={s} className="flex min-w-0 flex-1 flex-col gap-1" title={STAGES[s]}>
              <div className="relative h-1 overflow-hidden bg-paper-3">
                {done && <motion.div className="absolute inset-0 bg-ink" initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} style={{ originX: 0 }} transition={{ duration: 0.35, ease: EASE }} />}
                {now && <motion.div className="absolute inset-y-0 w-1/3 bg-ochre" animate={{ x: ["-100%", "300%"] }} transition={{ duration: 1.3, repeat: Infinity, ease: "easeInOut" }} />}
                {failed && <div className="absolute inset-0 bg-terra" />}
              </div>
              <span className={clsx("hidden truncate text-[10.5px] sm:block", now ? "text-ink" : "text-muted")}>{STAGES[s]}</span>
            </li>
          );
        })}
      </ol>
      <div className="num flex items-center justify-end gap-4 text-[12px]">
        {m.status === "completed" && (
          <>
            <span title="Held-out ROC-AUC">AUC {dec(m.test_metrics.roc_auc)}</span>
            <span title="Held-out PR-AUC">PR {dec(m.test_metrics.pr_auc)}</span>
            <span className="text-muted">{secs(m.training_duration_s)}</span>
            <Check className="size-3.5 text-sage-deep" aria-label="completed" />
          </>
        )}
        {m.status === "running" && <span className="flex items-center gap-1.5 text-ochre-deep"><Loader2 className="size-3.5 animate-spin" />{STAGES[m.stage ?? ""] ?? "starting"}</span>}
        {m.status === "queued" && <span className="text-muted">queued</span>}
        {m.status === "failed" && <span className="max-w-[15rem] truncate text-terra-deep" title={m.error ?? ""}><X className="mr-1 inline size-3.5" />{m.error}</span>}
        {m.status === "cancelled" && <span className="text-muted"><CircleSlash className="mr-1 inline size-3.5" />cancelled</span>}
      </div>
    </li>
  );
}

// ------------------------------------------------------------------ comparison
const METRICS: { key: string; label: string; hint: string; lower?: boolean }[] = [
  { key: "roc_auc", label: "ROC-AUC", hint: "Ranking quality across all thresholds" },
  { key: "pr_auc", label: "PR-AUC", hint: "Precision–recall area. Most informative under imbalance" },
  { key: "recall", label: "Recall", hint: "Share of churners caught at the threshold" },
  { key: "precision", label: "Precision", hint: "Share of flagged customers who churn" },
  { key: "f1", label: "F1", hint: "Harmonic mean of precision and recall" },
  { key: "accuracy", label: "Accuracy", hint: "Misleading under class imbalance" },
  { key: "brier", label: "Brier", hint: "Probability calibration error (lower is better)", lower: true },
];

function Comparison({ models, onActivated }: { models: (ModelVersion & { experiment: Experiment })[]; onActivated: () => void }) {
  const params = useSearchParams();
  const initial = Number(params.get("model")) || models.find((m) => m.is_active)?.id || models[0].id;
  const [selected, setSelected] = useState<number[]>(() => {
    const latestExp = models[0].experiment_id;
    const ids = models.filter((m) => m.experiment_id === latestExp).map((m) => m.id);
    return Array.from(new Set([initial, ...ids])).slice(0, 3);
  });
  const [focus, setFocus] = useState<number>(initial);
  const [activating, setActivating] = useState<number | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const best = (k: string, lower?: boolean) => {
    const vals = models.filter((m) => selected.includes(m.id)).map((m) => m.test_metrics[k]).filter((v) => v != null);
    return lower ? Math.min(...vals) : Math.max(...vals);
  };

  return (
    <>
      <Section kicker="Comparison" title="Compare model versions" description="All metrics come from the held-out test split. The CV column is the mean ± sd ROC-AUC across training folds. Select up to three versions to overlay their curves.">
        <div className="scroll-quiet overflow-x-auto">
          <table className="w-full min-w-[56rem] text-[12.5px]">
            <thead>
              <tr className="border-b border-ink text-left text-[10.5px] uppercase tracking-[0.1em] text-muted">
                <th className="w-8 py-2" />
                <th className="py-2 font-medium">Model</th>
                {METRICS.map((m) => <th key={m.key} className="py-2 text-right font-medium" title={m.hint}>{m.label}</th>)}
                <th className="py-2 text-right font-medium">CV ROC-AUC</th>
                <th className="py-2 text-right font-medium">Time</th>
                <th className="py-2 pr-1 text-right font-medium">Inference</th>
              </tr>
            </thead>
            <tbody>
              {models.map((m) => {
                const on = selected.includes(m.id);
                return (
                  <tr key={m.id} className={clsx("border-b border-rule/70 transition-colors", focus === m.id ? "bg-paper-2" : "hover:bg-paper-2/50")}>
                    <td className="py-2"><input type="checkbox" aria-label={`Compare ${ALGO_LABEL[m.algorithm]} v${m.version}`} className="size-3.5 accent-[var(--color-ink)]" checked={on} disabled={!on && selected.length >= 3} onChange={(e) => setSelected(e.target.checked ? [...selected, m.id] : selected.filter((x) => x !== m.id))} /></td>
                    <td className="py-2">
                      <button onClick={() => { setFocus(m.id); if (!on && selected.length < 3) setSelected([...selected, m.id]); }} className="flex items-center gap-2 text-left">
                        <span className="inline-block h-2 w-3" style={{ background: COLORS[m.algorithm] }} />
                        <span className="font-medium">{ALGO_LABEL[m.algorithm]}</span><span className="num text-muted">v{m.version}</span>
                        <span className="num text-[10.5px] text-muted">EXP-{String(m.experiment_id).padStart(3, "0")}</span>
                      </button>
                    </td>
                    {METRICS.map((k) => {
                      const v = m.test_metrics[k.key];
                      const isBest = on && v === best(k.key, k.lower);
                      return <td key={k.key} className={clsx("num py-2 text-right", isBest ? "font-semibold text-ink" : "text-ink-2", k.key === "accuracy" && "text-muted")}>{dec(v)}{isBest && <span className="ml-0.5 text-terra">•</span>}</td>;
                    })}
                    <td className="num py-2 text-right text-ink-2">{dec(m.cv_metrics.roc_auc?.mean)} <span className="text-muted">± {dec(m.cv_metrics.roc_auc?.std, 3)}</span></td>
                    <td className="num py-2 text-right text-muted">{secs(m.training_duration_s)}</td>
                    <td className="py-2 pr-1 text-right">
                      {m.is_active ? <Tag tone="dark">active</Tag> : (
                        <Button size="sm" variant="secondary" loading={activating === m.id} onClick={async () => { setActivating(m.id); setError(null); try { await post(`/models/${m.id}/activate`); onActivated(); } catch (e) { setError(e as ApiError); } finally { setActivating(null); } }}>Activate</Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {error && <div className="mt-3"><ErrorState error={error} compact /></div>}
        <div className="mt-5 grid gap-4 md:grid-cols-2">
          <Notice title="Why accuracy is not the headline">About a quarter of customers churn, so a model that predicts &quot;no churn&quot; for everyone is ~73% accurate and useless. ROC-AUC and PR-AUC measure how well a model ranks churners above non-churners, independent of any threshold.</Notice>
          <Notice title="Precision versus recall">A lower threshold catches more churners (higher recall), but more of the flagged customers would have stayed (lower precision). Pick the threshold by what a missed churner costs compared with an unnecessary retention offer. You can explore the trade-off below.</Notice>
        </div>
      </Section>
      <Evaluation ids={selected} focus={focus} setFocus={setFocus} models={models} />
    </>
  );
}

// ------------------------------------------------------------------ evaluation
function useMetrics(ids: number[]) {
  const [data, setData] = useState<Record<number, ModelMetrics>>({});
  const [error, setError] = useState<ApiError | null>(null);
  useEffect(() => {
    let cancel = false;
    ids.filter((id) => !data[id]).forEach((id) => {
      api<ModelMetrics>(`/models/${id}/metrics`).then((m) => !cancel && setData((d) => ({ ...d, [id]: m }))).catch((e) => !cancel && setError(e));
    });
    return () => { cancel = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids.join(",")]);
  return { data, error };
}

function CurveTip({ active, payload, xLabel, yLabel }: RTooltipProps & { xLabel: string; yLabel: string }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload as { x: number; y: number; threshold?: number; name?: string };
  return <TipCard title={String(payload[0].name ?? "")} rows={[{ label: xLabel, value: dec(p.x) }, { label: yLabel, value: dec(p.y) }, ...(p.threshold != null ? [{ label: "Threshold", value: dec(p.threshold, 2) }] : [])]} />;
}

function Evaluation({ ids, focus, setFocus, models }: { ids: number[]; focus: number; setFocus: (n: number) => void; models: ModelVersion[] }) {
  const { data, error } = useMetrics(ids.includes(focus) ? ids : [...ids, focus]);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const loaded = ids.map((id) => data[id]).filter(Boolean);
  const f = data[focus];
  const fm = models.find((m) => m.id === focus);
  const [thrState, setThrState] = useState<{ id: number; v: number } | null>(null);
  const thr = thrState && thrState.id === focus ? thrState.v : (f?.test.threshold ?? 0.5);
  const setThr = (v: number) => setThrState({ id: focus, v });
  const row = f?.test.threshold_sweep.reduce((a, b) => (Math.abs(b.threshold - thr) < Math.abs(a.threshold - thr) ? b : a));
  const legend = loaded.map((m) => ({ key: String(m.model.id), label: `${ALGO_LABEL[m.model.algorithm]} v${m.model.version}`, color: COLORS[m.model.algorithm] }));
  const toggle = (k: string) => setHidden((h) => { const n = new Set(h); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const visible = loaded.filter((m) => !hidden.has(String(m.model.id)));

  if (error) return <ErrorState error={error} />;
  if (!loaded.length) return <Skeleton className="mt-8 h-72" />;
  return (
    <Section kicker="Evaluation" title="Held-out performance" description="Curves are computed on the test split, which no model saw during fitting or tuning. Click legend entries to toggle models." aside={<Legend items={legend} onToggle={toggle} hidden={hidden} />}>
      <div className="grid gap-x-12 gap-y-10 lg:grid-cols-3">
        <ChartFrame title="ROC curve" subtitle="True-positive rate against false-positive rate">
          <div className="aspect-square max-h-80 w-full">
            <ResponsiveContainer>
              <LineChart margin={{ top: 4, right: 8, bottom: 4, left: -16 }}>
                <CartesianGrid stroke={CHART.rule} strokeDasharray="2 4" />
                <XAxis type="number" dataKey="x" domain={[0, 1]} {...axisProps} ticks={[0, 0.25, 0.5, 0.75, 1]} />
                <YAxis type="number" dataKey="y" domain={[0, 1]} {...axisProps} ticks={[0, 0.25, 0.5, 0.75, 1]} />
                <ReferenceLine segment={[{ x: 0, y: 0 }, { x: 1, y: 1 }]} stroke={CHART.ruleStrong} strokeDasharray="3 3" />
                <Tooltip content={<CurveTip xLabel="False-positive rate" yLabel="True-positive rate" />} />
                {visible.map((m) => <Line key={m.model.id} data={m.test.roc_curve} dataKey="y" name={`${ALGO_LABEL[m.model.algorithm]} v${m.model.version}`} stroke={COLORS[m.model.algorithm]} strokeWidth={m.model.id === focus ? 2.4 : 1.4} dot={false} type="linear" animationDuration={900} />)}
              </LineChart>
            </ResponsiveContainer>
          </div>
        </ChartFrame>
        <ChartFrame title="Precision–recall curve" subtitle={`Dashed rule = base rate ${pct(loaded[0].test.metrics.base_rate)}`}>
          <div className="aspect-square max-h-80 w-full">
            <ResponsiveContainer>
              <LineChart margin={{ top: 4, right: 8, bottom: 4, left: -16 }}>
                <CartesianGrid stroke={CHART.rule} strokeDasharray="2 4" />
                <XAxis type="number" dataKey="x" domain={[0, 1]} {...axisProps} ticks={[0, 0.25, 0.5, 0.75, 1]} />
                <YAxis type="number" dataKey="y" domain={[0, 1]} {...axisProps} ticks={[0, 0.25, 0.5, 0.75, 1]} />
                <ReferenceLine y={loaded[0].test.metrics.base_rate} stroke={CHART.ruleStrong} strokeDasharray="3 3" />
                <Tooltip content={<CurveTip xLabel="Recall" yLabel="Precision" />} />
                {visible.map((m) => <Line key={m.model.id} data={m.test.pr_curve} dataKey="y" name={`${ALGO_LABEL[m.model.algorithm]} v${m.model.version}`} stroke={COLORS[m.model.algorithm]} strokeWidth={m.model.id === focus ? 2.4 : 1.4} dot={false} type="linear" animationDuration={900} />)}
              </LineChart>
            </ResponsiveContainer>
          </div>
        </ChartFrame>
        <ChartFrame title="Calibration" subtitle="Observed churn rate in each predicted-probability decile">
          <div className="aspect-square max-h-80 w-full">
            <ResponsiveContainer>
              <ComposedChart margin={{ top: 4, right: 8, bottom: 4, left: -16 }}>
                <CartesianGrid stroke={CHART.rule} strokeDasharray="2 4" />
                <XAxis type="number" dataKey="mean_predicted" domain={[0, 1]} {...axisProps} ticks={[0, 0.25, 0.5, 0.75, 1]} />
                <YAxis type="number" dataKey="observed_rate" domain={[0, 1]} {...axisProps} ticks={[0, 0.25, 0.5, 0.75, 1]} />
                <ReferenceLine segment={[{ x: 0, y: 0 }, { x: 1, y: 1 }]} stroke={CHART.ink} strokeDasharray="3 3" />
                <Tooltip content={({ active, payload }: RTooltipProps) => {
                  if (!active || !payload?.length) return null;
                  const p = payload[0].payload as { mean_predicted: number; observed_rate: number; count: number };
                  return <TipCard title={String(payload[0].name)} rows={[{ label: "Mean predicted", value: pct(p.mean_predicted) }, { label: "Observed", value: pct(p.observed_rate) }, { label: "Customers in bin", value: int(p.count) }]} />;
                }} />
                {visible.map((m) => <Line key={m.model.id} data={m.test.calibration} dataKey="observed_rate" name={`${ALGO_LABEL[m.model.algorithm]} v${m.model.version}`} stroke={COLORS[m.model.algorithm]} strokeWidth={1.8} dot={{ r: 3, fill: COLORS[m.model.algorithm] }} animationDuration={900} />)}
                {visible.length === 0 && <Scatter data={[]} />}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </ChartFrame>
      </div>

      {f && fm && (
        <div className="mt-12 border-t border-rule pt-8">
          <div className="mb-6 flex flex-wrap items-center gap-3">
            <Eyebrow>Inspecting</Eyebrow>
            {ids.map((id) => data[id] && (
              <button key={id} onClick={() => setFocus(id)} className={clsx("h-7 border px-2.5 text-[12px]", id === focus ? "border-ink bg-ink text-paper" : "border-rule-strong hover:border-ink")}>{ALGO_LABEL[data[id].model.algorithm]} v{data[id].model.version}</button>
            ))}
          </div>
          <div className="grid gap-x-12 gap-y-10 lg:grid-cols-[1fr_1fr]">
            <div>
              <ChartFrame title="Threshold trade-off" subtitle="Move the threshold to see how precision, recall and the confusion matrix change. These values come from the test-set sweep.">
                <div className="mb-4 flex items-center gap-4">
                  <input aria-label="Decision threshold" type="range" min={0.05} max={0.95} step={0.05} value={thr} onChange={(e) => setThr(Number(e.target.value))} className="range flex-1" />
                  <span className="num w-12 text-right text-[15px]">{thr.toFixed(2)}</span>
                </div>
                {row && (
                  <>
                    <div className="mb-5 grid grid-cols-4 gap-4">
                      {(["precision", "recall", "f1", "flagged_share"] as const).map((k) => (
                        <div key={k}><div className="text-[10.5px] uppercase tracking-[0.1em] text-muted">{k === "flagged_share" ? "Flagged" : k}</div><div className="num text-[20px]">{k === "flagged_share" ? pct(row[k]) : dec(row[k])}</div></div>
                      ))}
                    </div>
                    <ConfusionMatrix cm={row} threshold={row.threshold} />
                  </>
                )}
                <div className="mt-6 h-40">
                  <ResponsiveContainer>
                    <LineChart data={f.test.threshold_sweep} margin={{ top: 4, right: 8, bottom: 0, left: -16 }}>
                      <CartesianGrid stroke={CHART.rule} strokeDasharray="2 4" vertical={false} />
                      <XAxis dataKey="threshold" type="number" domain={[0, 1]} {...axisProps} />
                      <YAxis domain={[0, 1]} {...axisProps} />
                      <ReferenceLine x={thr} stroke={CHART.ink} />
                      <Tooltip content={({ active, payload }: RTooltipProps) => {
                        if (!active || !payload?.length) return null;
                        const p = payload[0].payload as { threshold: number; precision: number; recall: number; f1: number };
                        return <TipCard title={`Threshold ${p.threshold.toFixed(2)}`} rows={[{ label: "Precision", value: dec(p.precision), color: CHART.ink }, { label: "Recall", value: dec(p.recall), color: CHART.terra }, { label: "F1", value: dec(p.f1), color: CHART.sage }]} />;
                      }} />
                      <Line dataKey="precision" stroke={CHART.ink} dot={false} strokeWidth={1.8} />
                      <Line dataKey="recall" stroke={CHART.terra} dot={false} strokeWidth={1.8} />
                      <Line dataKey="f1" stroke={CHART.sage} dot={false} strokeWidth={1.4} strokeDasharray="4 3" />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
                <Legend items={[{ key: "p", label: "Precision", color: CHART.ink }, { key: "r", label: "Recall", color: CHART.terra }, { key: "f", label: "F1", color: CHART.sage, dashed: true }]} />
              </ChartFrame>
            </div>
            <div>
              <ChartFrame title="Feature importance" subtitle={`Mean |SHAP| on ${int((f.data as { n_test?: number }).n_test)} test rows (up to 600 sampled), grouped to source features`}>
                <ImportanceBars items={f.importance} unit={fm.algorithm === "random_forest" ? "probability" : "log-odds"} />
              </ChartFrame>
              <dl className="num mt-8 grid grid-cols-2 gap-x-6 gap-y-2 border-t border-rule pt-4 text-[11.5px]">
                <dt className="text-muted">Train / test rows</dt><dd>{int(Number(f.data.n_train))} / {int(Number(f.data.n_test))}</dd>
                <dt className="text-muted">Excluded (missing target)</dt><dd>{int(Number(f.data.rows_missing_target_excluded))}</dd>
                <dt className="text-muted">Duplicates dropped</dt><dd>{int(Number(f.data.duplicates_dropped))}</dd>
                <dt className="text-muted">Parameters</dt><dd className="break-all">{Object.entries(f.model.params).map(([k, v]) => `${k}=${v}`).join(", ")}</dd>
                {f.model.best_params && <><dt className="text-muted">Tuned values</dt><dd className="break-all">{Object.entries(f.model.best_params).map(([k, v]) => `${k}=${String(v)}`).join(", ")}</dd></>}
                <dt className="text-muted">MLflow run</dt><dd className="break-all">{f.model.mlflow_run_id ?? "not recorded"}</dd>
              </dl>
              {f.tracking_warning && <div className="mt-3"><Notice tone="ochre">{f.tracking_warning}</Notice></div>}
            </div>
          </div>
        </div>
      )}
    </Section>
  );
}
