"use client";

import { motion } from "motion/react";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, XAxis, YAxis } from "recharts";
import { axisProps, CHART } from "@/components/charts/core";
import { Waterfall } from "@/components/charts/explain";
import { SegmentBars } from "@/components/charts/misc";
import { RiskSpectrum } from "@/components/charts/risk-spectrum";
import { Logo } from "@/components/shell/app-shell";
import { EASE, Eyebrow } from "@/components/ui/primitives";
import snapshot from "@/data/landing-snapshot.json";
import { ALGO_LABEL, dateTime, dec, int, pct, secs } from "@/lib/format";
import type { Contribution } from "@/lib/types";

const S = snapshot;
const COLORS: Record<string, string> = { logistic_regression: CHART.sage, random_forest: CHART.ochreDeep, xgboost: CHART.terra };
const reveal = { initial: { opacity: 0, y: 14 }, whileInView: { opacity: 1, y: 0 }, viewport: { once: true, margin: "-80px" }, transition: { duration: 0.55, ease: EASE } };

export default function Landing() {
  const hist = S.test_histogram.counts;
  return (
    <div className="overflow-x-clip">
      <Nav />
      <Hero hist={hist} />
      <Capabilities />
      <Pipeline />
      <ExplainDemo />
      <Comparison />
      <Exploration />
      <Architecture />
      <FinalCta />
      <footer className="border-t border-rule">
        <div className="mx-auto flex max-w-[1240px] flex-col gap-3 px-4 py-8 text-[12px] text-muted sm:flex-row sm:items-center sm:justify-between sm:px-8">
          <Logo />
          <span>Every figure on this page comes from a real SignalLab run on the public IBM Telco sample dataset · generated {dateTime(S.generated_at)}</span>
        </div>
      </footer>
    </div>
  );
}

function Nav() {
  return (
    <header className="sticky top-0 z-40 border-b border-rule/80 bg-paper/90 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-[1240px] items-center justify-between px-4 sm:px-8">
        <Link href="/" aria-label="SignalLab home"><Logo /></Link>
        <nav aria-label="Sections" className="hidden items-center gap-7 text-[13px] text-ink-2 md:flex">
          {[["Capabilities", "#capabilities"], ["Pipeline", "#pipeline"], ["Explainability", "#explain"], ["Models", "#models"], ["Architecture", "#architecture"]].map(([l, h]) => (
            <a key={h} href={h} className="transition-colors hover:text-ink">{l}</a>
          ))}
        </nav>
        <div className="flex items-center gap-1 sm:gap-2">
          <Link href="/login" className="inline-flex h-9 items-center px-3 text-[13px] font-medium text-ink-2 transition-colors hover:text-ink">Sign in</Link>
          <Link href="/signup" className="inline-flex h-9 items-center gap-2 border border-ink bg-ink px-3.5 text-[13px] font-medium text-paper transition-colors hover:bg-slate-3">
            Get started <ArrowRight className="size-3.5" />
          </Link>
        </div>
      </div>
    </header>
  );
}

function Hero({ hist }: { hist: number[] }) {
  const lines = ["Know who is leaving.", "Understand why."];
  return (
    <section className="ledger grain relative border-b border-rule">
      <div className="mx-auto grid max-w-[1240px] gap-12 px-4 pb-16 pt-16 sm:px-8 lg:grid-cols-[1.05fr_1fr] lg:gap-16 lg:pb-24 lg:pt-24">
        <div className="flex flex-col justify-center">
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.5 }} className="flex items-center gap-3">
            <span className="num text-[11px] uppercase tracking-[0.16em] text-terra">Explainable churn intelligence</span>
            <span className="h-px w-10 bg-rule-strong" />
          </motion.div>
          <h1 className="mt-6 font-display text-[46px] leading-[1] tracking-[-0.035em] text-ink sm:text-[64px] lg:text-[76px]">
            {lines.map((l, i) => (
              <motion.span key={l} className={i === 1 ? "block italic text-terra" : "block"} initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, delay: 0.1 + i * 0.14, ease: EASE }}>
                {l}
              </motion.span>
            ))}
          </h1>
          <motion.p initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, delay: 0.42, ease: EASE }} className="mt-7 max-w-[34rem] text-[17px] leading-relaxed text-ink-2">
            Turn customer data into explainable churn intelligence. Identify risk early, understand the signals, and make retention decisions with confidence.
          </motion.p>
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, delay: 0.55, ease: EASE }} className="mt-9 flex flex-wrap items-center gap-3">
            <Link href="/signup" className="inline-flex h-11 items-center gap-2 border border-ink bg-ink px-5 text-[14px] font-medium text-paper transition-colors hover:bg-slate-3">
              Create free account <ArrowRight className="size-4" />
            </Link>
            <a href="#pipeline" className="inline-flex h-11 items-center gap-2 border border-rule-strong px-5 text-[14px] font-medium text-ink transition-colors hover:border-ink">
              Learn how it works
            </a>
          </motion.div>
          <motion.dl initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.75, duration: 0.6 }} className="mt-12 grid max-w-lg grid-cols-3 gap-6 border-t border-rule pt-5">
            {[
              ["Held-out ROC-AUC", dec(S.models.find((m) => m.algorithm === "xgboost")?.roc_auc)],
              ["Customers scored", int(7043)],
              ["Observed churn", pct(S.observed_churn_rate)],
            ].map(([k, v]) => (
              <div key={k}><dt className="text-[10.5px] uppercase tracking-[0.12em] text-muted">{k}</dt><dd className="num mt-1 text-[22px] tracking-[-0.03em]">{v}</dd></div>
            ))}
          </motion.dl>
        </div>
        <motion.div initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, delay: 0.3, ease: EASE }} className="relative">
          <div className="ledger-dark border border-slate bg-slate p-5 shadow-[0_40px_80px_-40px_rgba(32,35,31,0.6)] sm:p-7">
            <div className="flex items-center justify-between border-b border-slate-3 pb-3">
              <div className="flex items-center gap-2">
                <span className="size-2 rounded-full bg-terra" />
                <span className="num text-[11px] uppercase tracking-[0.14em] text-slate-muted">Risk spectrum · {S.active_model}</span>
              </div>
              <span className="num text-[11px] text-slate-muted">n = {int(S.n_test)}</span>
            </div>
            <div className="mt-5">
              <div className="font-display text-[28px] leading-tight text-slate-ink">Predicted churn probability</div>
              <div className="mb-5 mt-1 text-[12.5px] text-slate-muted">Held-out test customers, tinted by risk band</div>
              <RiskSpectrum histogram={hist} thresholds={S.thresholds} dark height={210} />
            </div>
            <div className="mt-5 grid grid-cols-3 gap-px bg-slate-3 text-slate-ink">
              {S.importance.slice(0, 3).map((f, i) => (
                <div key={f.feature} className="bg-slate-2 px-3 py-2.5">
                  <div className="num text-[10px] text-slate-muted">SIGNAL {String(i + 1).padStart(2, "0")}</div>
                  <div className="truncate text-[13px] font-medium">{f.feature}</div>
                  <div className="num text-[11px] text-ochre">|SHAP| {f.mean_abs.toFixed(3)}</div>
                </div>
              ))}
            </div>
          </div>
          <div className="num mt-3 text-[11px] leading-relaxed text-muted">Snapshot of a real run: IBM Telco sample, {S.active_model}, test split never seen in training.</div>
        </motion.div>
      </div>
    </section>
  );
}

function Capabilities() {
  const items = [
    ["Ingest & profile", "CSV upload with explicit type inference. Blank strings, invalid numerics and duplicates are counted and shown, never dropped without telling you."],
    ["Leakage guard", "Single-feature AUC screens and outcome-like column names are flagged before training. All preprocessing is fitted inside training folds only."],
    ["Three model families", "Logistic Regression, Random Forest and XGBoost, trained on one stratified split with cross-validation and optional randomised search."],
    ["Honest evaluation", "ROC-AUC, PR-AUC, precision, recall, F1, calibration and a live threshold trade-off, measured on a test set no model saw."],
    ["Per-customer SHAP", "An additive decomposition of every prediction, matched to the estimator that served it and summed back to the original features."],
    ["Revenue & drift", "Revenue exposure and retention scenarios with visible assumptions, plus PSI drift monitoring that says what it can't measure."],
  ];
  return (
    <section id="capabilities" className="border-b border-rule">
      <div className="mx-auto max-w-[1240px] px-4 py-20 sm:px-8">
        <motion.div {...reveal} className="grid gap-6 lg:grid-cols-[22rem_1fr]">
          <div>
            <Eyebrow>01 · Capabilities</Eyebrow>
            <h2 className="mt-3 font-display text-[44px] leading-[1.02] tracking-[-0.015em]">A full churn workflow, built to be checked.</h2>
          </div>
          <ol className="grid gap-x-10 sm:grid-cols-2 lg:grid-cols-3">
            {items.map(([t, b], i) => (
              <motion.li key={t} {...reveal} transition={{ ...reveal.transition, delay: i * 0.06 }} className="border-t border-ink py-5">
                <div className="num text-[11px] text-terra">{String(i + 1).padStart(2, "0")}</div>
                <h3 className="mt-2 text-[16px] font-semibold tracking-[-0.01em]">{t}</h3>
                <p className="mt-2 text-[13.5px] leading-relaxed text-ink-2">{b}</p>
              </motion.li>
            ))}
          </ol>
        </motion.div>
      </div>
    </section>
  );
}

function Pipeline() {
  const stages = [
    ["Ingest", "Validate schema, infer types, record SHA-256 and row counts."],
    ["Profile", "Missingness, invalid values, duplicates, distributions, associations."],
    ["Guard", "Leakage screen, identifier exclusion, user-approved feature set."],
    ["Train", "Stratified split · K-fold CV · randomised search on train only."],
    ["Evaluate", "Held-out metrics, curves, calibration, confusion at threshold."],
    ["Explain", "LinearExplainer / TreeSHAP, additivity checked to < 1e-3."],
    ["Serve", "Versioned artifacts, batch scoring, prediction history."],
    ["Monitor", "PSI drift vs. training, missing rates, labelled performance."],
  ];
  return (
    <section id="pipeline" className="border-b border-rule bg-paper-2/50">
      <div className="mx-auto max-w-[1240px] px-4 py-20 sm:px-8">
        <motion.div {...reveal} className="max-w-2xl">
          <Eyebrow>02 · Intelligence pipeline</Eyebrow>
          <h2 className="mt-3 font-display text-[44px] leading-[1.02] tracking-[-0.015em]">From raw export to a defensible score.</h2>
          <p className="mt-4 text-[15px] leading-relaxed text-ink-2">Eight stages, each persisted and reported. Training progress in the app comes from these real job stages, not a timer.</p>
        </motion.div>
        <ol className="mt-12 grid grid-cols-2 gap-px border border-rule bg-rule md:grid-cols-4">
          {stages.map(([t, b], i) => (
            <motion.li key={t} {...reveal} transition={{ ...reveal.transition, delay: i * 0.05 }} className="relative bg-paper p-5">
              <div className="flex items-center justify-between">
                <span className="num text-[11px] text-muted">{String(i + 1).padStart(2, "0")}</span>
                <motion.span className="h-px flex-1 origin-left bg-terra/60 ml-3" initial={{ scaleX: 0 }} whileInView={{ scaleX: 1 }} viewport={{ once: true }} transition={{ duration: 0.6, delay: 0.2 + i * 0.08, ease: EASE }} />
              </div>
              <h3 className="mt-4 font-display text-[26px] leading-none">{t}</h3>
              <p className="mt-2 text-[12.5px] leading-relaxed text-ink-2">{b}</p>
            </motion.li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function ExplainDemo() {
  const e = S.explanation;
  return (
    <section id="explain" className="border-b border-rule">
      <div className="mx-auto grid max-w-[1240px] gap-12 px-4 py-20 sm:px-8 lg:grid-cols-[22rem_1fr]">
        <motion.div {...reveal}>
          <Eyebrow>03 · Explainable ML</Eyebrow>
          <h2 className="mt-3 font-display text-[44px] leading-[1.02] tracking-[-0.015em]">One customer, decomposed.</h2>
          <p className="mt-4 text-[14.5px] leading-relaxed text-ink-2">
            Customer <span className="num">{e.customer_id}</span>, a held-out customer, scored <span className="num text-terra">{pct(e.probability)}</span>. Starting from the model&apos;s baseline of <span className="num">{pct(e.base_probability)}</span>, each bar is one feature&apos;s additive SHAP contribution in log-odds.
          </p>
          <p className="mt-4 border-l-2 border-ochre pl-3 text-[12.5px] leading-relaxed text-muted">Attribution describes the model, not the customer&apos;s motives. SignalLab never tells you a feature caused churn.</p>
        </motion.div>
        <motion.div {...reveal} className="min-w-0 border-t border-ink pt-6">
          <Waterfall contributions={e.contributions as Contribution[]} base={e.base_value} output={e.model_output} space={e.output_space as "log_odds"} baseProb={e.base_probability} finalProb={e.probability} maxRows={8} />
        </motion.div>
      </div>
    </section>
  );
}

function Comparison() {
  const roc = S.models.map((m) => ({ ...m }));
  return (
    <section id="models" className="border-b border-rule bg-slate text-slate-ink">
      <div className="ledger-dark">
        <div className="mx-auto grid max-w-[1240px] grid-cols-1 gap-12 px-4 py-20 sm:px-8 lg:grid-cols-[1fr_24rem]">
          <motion.div {...reveal} className="min-w-0">
            <Eyebrow className="text-slate-muted">04 · Model comparison</Eyebrow>
            <h2 className="mt-3 font-display text-[44px] leading-[1.02] tracking-[-0.015em]">Ranked on more than accuracy.</h2>
            <div className="scroll-quiet mt-8 overflow-x-auto">
              <table className="w-full min-w-[34rem] text-[13px]">
                <thead><tr className="border-b border-slate-ink/40 text-left text-[10.5px] uppercase tracking-[0.12em] text-slate-muted"><th className="py-2 font-medium">Model</th><th className="py-2 text-right font-medium">ROC-AUC</th><th className="py-2 text-right font-medium">PR-AUC</th><th className="py-2 text-right font-medium">Recall</th><th className="py-2 text-right font-medium">Precision</th><th className="py-2 text-right font-medium">Brier</th><th className="py-2 text-right font-medium">Train time</th></tr></thead>
                <tbody>
                  {S.models.map((m) => (
                    <tr key={m.algorithm} className="border-b border-slate-3">
                      <td className="py-3"><span className="mr-2 inline-block h-2 w-3" style={{ background: COLORS[m.algorithm] }} />{ALGO_LABEL[m.algorithm]}</td>
                      <td className="num py-3 text-right">{dec(m.roc_auc)}</td><td className="num py-3 text-right">{dec(m.pr_auc)}</td><td className="num py-3 text-right">{dec(m.recall)}</td><td className="num py-3 text-right">{dec(m.precision)}</td><td className="num py-3 text-right">{dec(m.brier)}</td><td className="num py-3 text-right text-slate-muted">{secs(m.duration_s)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-5 max-w-xl text-[13px] leading-relaxed text-slate-muted">On this dataset the three families are close. The laboratory shows that plainly instead of crowning a winner, then lets you choose on calibration, recall at your threshold, and cost.</p>
          </motion.div>
          <motion.div {...reveal} className="aspect-square w-full min-w-0">
            <div className="mb-2 text-[12px] text-slate-muted">ROC curves, held-out test split</div>
            <ResponsiveContainer>
              <LineChart margin={{ top: 4, right: 8, bottom: 4, left: -18 }}>
                <CartesianGrid stroke="rgba(242,240,232,0.08)" />
                <XAxis type="number" dataKey="x" domain={[0, 1]} {...axisProps} stroke="#3b423a" tick={{ ...axisProps.tick, fill: "#a6a99d" }} ticks={[0, 0.5, 1]} />
                <YAxis type="number" dataKey="y" domain={[0, 1]} {...axisProps} stroke="#3b423a" tick={{ ...axisProps.tick, fill: "#a6a99d" }} ticks={[0, 0.5, 1]} />
                <ReferenceLine segment={[{ x: 0, y: 0 }, { x: 1, y: 1 }]} stroke="#3b423a" strokeDasharray="3 3" />
                {roc.map((m) => <Line key={m.algorithm} data={m.roc_curve} dataKey="y" stroke={m.algorithm === "xgboost" ? "#d98a6c" : m.algorithm === "random_forest" ? CHART.ochre : "#9aa68f"} strokeWidth={1.8} dot={false} isAnimationActive />)}
              </LineChart>
            </ResponsiveContainer>
          </motion.div>
        </div>
      </div>
    </section>
  );
}

function Exploration() {
  return (
    <section className="border-b border-rule">
      <div className="mx-auto grid max-w-[1240px] gap-12 px-4 py-20 sm:px-8 lg:grid-cols-[22rem_1fr]">
        <motion.div {...reveal}>
          <Eyebrow>05 · Risk exploration</Eyebrow>
          <h2 className="mt-3 font-display text-[44px] leading-[1.02] tracking-[-0.015em]">Find the segment, then the customer.</h2>
          <p className="mt-4 text-[14.5px] leading-relaxed text-ink-2">Filter thousands of scored customers by risk band, contract, tenure, charges and probability, export the list, and open any row to see its explanation.</p>
          <Link href="/signup" className="mt-6 inline-flex items-center gap-1 text-[13px] font-medium text-terra hover:text-terra-deep">Try it on the sample data <ArrowUpRight className="size-3.5" /></Link>
        </motion.div>
        <motion.div {...reveal} className="min-w-0 border-t border-ink pt-6">
          <div className="mb-1 text-[14px] font-semibold">Observed churn rate by contract type</div>
          <div className="mb-3 text-[12.5px] text-muted">IBM Telco sample. The dashed rule is the population rate of {pct(S.observed_churn_rate)}.</div>
          <SegmentBars rows={S.by_contract.map((s) => ({ label: s.segment, value: s.observed_rate ?? 0, n: s.n, secondary: s.mean_probability }))} reference={S.observed_churn_rate} referenceLabel={`all ${pct(S.observed_churn_rate)}`} valueLabel="Observed churn rate" color={CHART.ink} secondary={{ label: "Mean predicted probability", color: CHART.terra }} />
        </motion.div>
      </div>
    </section>
  );
}

function Architecture() {
  const box = "border border-ink bg-paper px-4 py-3";
  return (
    <section id="architecture" className="border-b border-rule bg-paper-2/50">
      <div className="mx-auto max-w-[1240px] px-4 py-20 sm:px-8">
        <motion.div {...reveal} className="max-w-2xl">
          <Eyebrow>06 · Architecture</Eyebrow>
          <h2 className="mt-3 font-display text-[44px] leading-[1.02] tracking-[-0.015em]">Separate concerns, reproducible runs.</h2>
        </motion.div>
        <motion.div {...reveal} className="mt-10 grid gap-4 lg:grid-cols-[1fr_auto_1.4fr_auto_1fr] lg:items-stretch">
          <div className={box}>
            <div className="num text-[10.5px] uppercase tracking-[0.12em] text-terra">Client</div>
            <div className="mt-1 font-display text-[24px]">Next.js workspace</div>
            <p className="mt-1 text-[12.5px] text-ink-2">TypeScript (strict), Tailwind, Motion, Recharts. Typed API contracts, no mock data.</p>
          </div>
          <div className="num hidden items-center text-muted lg:flex">REST →</div>
          <div className={`${box} bg-slate text-slate-ink`}>
            <div className="num text-[10.5px] uppercase tracking-[0.12em] text-ochre">Service</div>
            <div className="mt-1 font-display text-[24px]">FastAPI · Pydantic · SQLAlchemy</div>
            <div className="mt-3 grid grid-cols-2 gap-2 text-[12px]">
              {["Dataset ingestion & profiling", "Training worker (real stages)", "Batch prediction serving", "SHAP explanation service", "Insights & scenarios", "Drift monitoring"].map((s) => <div key={s} className="border border-slate-3 px-2 py-1.5 text-slate-muted">{s}</div>)}
            </div>
          </div>
          <div className="num hidden items-center text-muted lg:flex">→</div>
          <div className="flex flex-col gap-3">
            {[["PostgreSQL / SQLite", "Datasets, versions, experiments, metrics, predictions, explanations, snapshots · Alembic migrations"], ["Artifact store", "Versioned joblib pipelines, uploaded CSVs (hashed)"], ["MLflow", "Params, metrics, tags and evaluation per run"]].map(([t, b]) => (
              <div key={t} className={box}><div className="text-[14px] font-semibold">{t}</div><p className="mt-0.5 text-[12px] text-ink-2">{b}</p></div>
            ))}
          </div>
        </motion.div>
      </div>
    </section>
  );
}

function FinalCta() {
  return (
    <section className="grain border-b border-rule">
      <div className="mx-auto flex max-w-[1240px] flex-col items-start gap-8 px-4 py-24 sm:px-8 lg:flex-row lg:items-end lg:justify-between">
        <motion.h2 {...reveal} className="max-w-3xl font-display text-[52px] leading-[1] tracking-[-0.02em] sm:text-[68px]">
          Find the signals <em className="text-terra">before</em> customers disappear.
        </motion.h2>
        <motion.div {...reveal}>
          <Link href="/signup" className="inline-flex h-12 items-center gap-2 border border-ink bg-ink px-6 text-[15px] font-medium text-paper transition-colors hover:bg-slate-3">
            Create free account <ArrowRight className="size-4" />
          </Link>
        </motion.div>
      </div>
    </section>
  );
}
