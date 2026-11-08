"use client";

import clsx from "clsx";
import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { ChartFrame } from "@/components/charts/core";
import { Beeswarm, ImportanceBars, ValueScale } from "@/components/charts/explain";
import { CustomerExplanation } from "@/components/customer-explanation";
import { useWorkspace } from "@/components/shell/workspace-context";
import { EASE, EmptyState, ErrorState, Field, inputCls, LinkButton, Notice, PageHeader, RiskBadge, Section, Select, Skeleton } from "@/components/ui/primitives";
import { ALGO_LABEL, int, pct } from "@/lib/format";
import { useApi } from "@/lib/use-api";
import type { CustomerPage, GlobalExplanation, ModelVersion } from "@/lib/types";

export default function ExplainPage() {
  const { info } = useWorkspace();
  const models = useApi<ModelVersion[]>("/models", { query: { status: "completed" } });
  const [chosen, setModelId] = useState<number | null>(null);
  const modelId = chosen ?? info?.active_model?.id ?? models.data?.[0]?.id ?? null;
  const g = useApi<GlobalExplanation>(modelId ? "/explainability/global" : null, { query: { model_id: modelId ?? undefined } });

  if (models.data && models.data.length === 0) {
    return (
      <div>
        <Head />
        <div className="mt-8"><EmptyState title="No trained model to explain" body="Explanations are computed from a fitted model. Train one in the Model Laboratory first." action={<LinkButton href="/app/models?train=1" variant="primary">Train a model</LinkButton>} /></div>
      </div>
    );
  }
  const unit = g.data?.output_space === "log_odds" ? "log-odds" : "probability";

  return (
    <div>
      <Head
        actions={models.data && (
          <div className="w-72">
            <Select ariaLabel="Model to explain" value={String(modelId ?? "")} onChange={(v) => setModelId(Number(v))} options={models.data.map((m) => ({ value: String(m.id), label: `${ALGO_LABEL[m.algorithm]} v${m.version}${m.is_active ? " · active" : ""}` }))} />
          </div>
        )}
        meta={g.data ? [{ label: "Model", value: g.data.model.label }, { label: "Output space", value: unit }, { label: "Rows explained", value: int(g.data.n_rows) }, { label: "Additivity error", value: g.data.additivity_max_error.toExponential(1) }] : []}
      />
      {g.error && <div className="mt-6"><ErrorState error={g.error} onRetry={g.reload} /></div>}
      {(g.loading || models.loading) && <div className="mt-8 grid gap-6 lg:grid-cols-2"><Skeleton className="h-96" /><Skeleton className="h-96" /></div>}
      {g.data && (
        <>
          <Section kicker="Global" title="What the model relies on" description={`Mean absolute SHAP value per source feature, across ${int(g.data.n_rows)} held-out customers. One-hot columns are summed back to the original feature.`}>
            <div className="grid gap-x-12 gap-y-10 lg:grid-cols-[1fr_1.3fr]">
              <ChartFrame title="Global feature importance" subtitle={`Mean |SHAP| (${unit})`}>
                <ImportanceBars items={g.data.importance} max={14} unit={unit} />
              </ChartFrame>
              <ChartFrame title="SHAP summary" subtitle="Each dot is one customer. Horizontal position is that feature's contribution; colour is the customer's value for numeric features." legend={<ValueScale />}>
                <Beeswarm data={g.data.beeswarm} maxFeatures={10} unit={unit} />
              </ChartFrame>
            </div>
          </Section>
          <Section kicker="Direction" title="Positive and negative contributions" description="Mean signed SHAP, and the share of customers for whom each feature pushed risk upward. A feature can matter a lot while pushing in both directions.">
            <Direction g={g.data} unit={unit} />
          </Section>
          <Individual modelId={g.data.model.id} isActive={info?.active_model?.id === g.data.model.id} />
        </>
      )}
      <Methodology />
    </div>
  );
}

function Head({ actions, meta = [] }: { actions?: React.ReactNode; meta?: { label: string; value: React.ReactNode }[] }) {
  return <PageHeader index="06 — Explainability Studio" title="Explainability Studio" description="See what each model learned and why it scored an individual customer the way it did, in terms both analysts and stakeholders can check." actions={actions} meta={meta} />;
}

function Direction({ g, unit }: { g: GlobalExplanation; unit: string }) {
  const items = g.importance.slice(0, 12);
  const ext = Math.max(...items.map((i) => Math.abs(i.mean)), 1e-9);
  return (
    <div className="grid gap-x-12 gap-y-1 lg:grid-cols-2">
      {items.map((it, i) => (
        <motion.div key={it.feature} initial={{ opacity: 0 }} whileInView={{ opacity: 1 }} viewport={{ once: true }} transition={{ delay: i * 0.03 }} className="grid grid-cols-[9rem_1fr_6rem] items-center gap-3 border-b border-rule/70 py-2 text-[12.5px]">
          <span className="truncate">{it.feature}</span>
          <div className="relative h-3">
            <div className="absolute inset-y-0 left-1/2 w-px bg-ink/50" />
            <motion.div className="absolute inset-y-0" style={{ background: it.mean >= 0 ? "var(--color-terra)" : "var(--color-sage)", left: it.mean >= 0 ? "50%" : undefined, right: it.mean < 0 ? "50%" : undefined }} initial={{ width: 0 }} whileInView={{ width: `${(Math.abs(it.mean) / ext) * 50}%` }} viewport={{ once: true }} transition={{ duration: 0.5, ease: EASE }} />
          </div>
          <span className="num text-right text-ink-2" title={`mean SHAP in ${unit}; share of customers pushed toward churn`}>{it.mean >= 0 ? "+" : "−"}{Math.abs(it.mean).toFixed(3)} · {pct(it.positive_share, 0)}↑</span>
        </motion.div>
      ))}
    </div>
  );
}

function Individual({ modelId, isActive }: { modelId: number; isActive: boolean }) {
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [chosen, setPicked] = useState<string | null>(null);
  useEffect(() => { const t = setTimeout(() => setDebounced(q.trim()), 250); return () => clearTimeout(t); }, [q]);
  const list = useApi<CustomerPage>(isActive ? "/customers" : null, { query: { search: debounced || undefined, page_size: 8 } });
  const picked = chosen ?? list.data?.items[0]?.customer_id ?? null;
  const batchModel = list.data?.batch.model_version_id;

  return (
    <Section kicker="Individual" title="Explain a single prediction" description="Pick a scored customer. The waterfall starts from the baseline (the model's average output), adds each feature's contribution, and arrives at the probability that was served.">
      {!isActive ? (
        <Notice>Individual explanations are shown for customers scored by the active model. Activate this model and score a dataset to explain individual customers.</Notice>
      ) : list.error ? (
        list.error.code === "no_predictions" ? <Notice>No predictions yet. Score a dataset with the active model to explain individual customers.</Notice> : <ErrorState error={list.error} />
      ) : (
        <div className="grid gap-10 lg:grid-cols-[18rem_1fr]">
          <div>
            <Field label="Find a customer" htmlFor="cust-q">
              <input id="cust-q" className={inputCls} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Customer ID" />
            </Field>
            <div className="mt-2 text-[11px] text-muted">Highest-risk matches first</div>
            <ul className="mt-2 border-t border-rule">
              {list.loading && Array.from({ length: 6 }).map((_, i) => <li key={i} className="border-b border-rule py-2.5"><Skeleton className="h-4" /></li>)}
              {list.data?.items.map((c) => (
                <li key={c.customer_id}>
                  <button onClick={() => setPicked(c.customer_id)} className={clsx("flex w-full items-center justify-between border-b border-rule px-2 py-2 text-left text-[12.5px] transition-colors", picked === c.customer_id ? "bg-ink text-paper" : "hover:bg-paper-2")}>
                    <span className="num">{c.customer_id}</span>
                    <span className="flex items-center gap-2"><span className="num">{pct(c.probability)}</span><RiskBadge risk={c.risk} compact /></span>
                  </button>
                </li>
              ))}
            </ul>
            {batchModel != null && batchModel !== modelId && <div className="mt-3"><Notice tone="ochre">The latest batch was scored by a different model.</Notice></div>}
          </div>
          <div className="min-w-0">{picked ? <CustomerExplanation key={picked} customerId={picked} batchId={list.data?.batch.id} maxRows={12} /> : <Skeleton className="h-80" />}</div>
        </div>
      )}
    </Section>
  );
}

function Methodology() {
  const items = [
    { t: "What SHAP represents", b: "SHAP (SHapley Additive exPlanations) splits one prediction into a contribution from each feature, using Shapley values from cooperative game theory. Contributions are measured relative to a baseline (the model's average output on reference data), and they add up exactly: baseline + Σ contributions = model output." },
    { t: "How contributions are calculated here", b: "Logistic Regression uses shap.LinearExplainer with an independent masker over 200 training rows; values are in log-odds. Random Forest uses exact TreeSHAP (shap.TreeExplainer); values are in probability. XGBoost uses its built-in TreeSHAP, the same algorithm; values are in log-odds. One-hot encoded columns are summed back to their source feature, which keeps additivity intact." },
    { t: "Why explanations are not causal evidence", b: "SHAP describes the model, not the world. A large contribution from 'Contract = Month-to-month' means the model associates that value with churn in its training data. It does not show that changing the contract would retain the customer. Correlated features (for example tenure and total charges) can also share or swap credit." },
    { t: "Model limitations", b: "Models learn from historical labels and may not hold under new pricing, products or customer mixes; see Monitoring for drift. Probabilities are only as calibrated as the calibration curve shows. Customers that were in the training split receive in-sample scores, which tend to be over-confident." },
  ];
  return (
    <Section kicker="Methodology" title="How to read these explanations">
      <div className="grid gap-px border border-rule bg-rule md:grid-cols-2">
        {items.map((i, k) => (
          <div key={i.t} className="bg-paper p-6">
            <div className="num text-[11px] text-terra">0{k + 1}</div>
            <h3 className="mt-1 font-display text-[22px] leading-tight">{i.t}</h3>
            <p className="mt-2 text-[13px] leading-relaxed text-ink-2">{i.b}</p>
          </div>
        ))}
      </div>
    </Section>
  );
}
