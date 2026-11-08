"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import clsx from "clsx";
import { AnimatePresence, motion } from "motion/react";
import { FileUp, ShieldAlert, Trash2 } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { ChartFrame } from "@/components/charts/core";
import { Heatmap, Histogram, SegmentBars } from "@/components/charts/misc";
import { useWorkspace } from "@/components/shell/workspace-context";
import { LoadSample } from "@/components/ui/actions";
import { Button, EASE, ErrorState, Eyebrow, Field, Figure, inputCls, Notice, PageHeader, Section, Skeleton, Tabs, Tag } from "@/components/ui/primitives";
import { api, ApiError, put, uploadFile } from "@/lib/api";
import { CURRENCY_NAMES, dateTime, int, pct } from "@/lib/format";
import { invalidateAll, useApi } from "@/lib/use-api";
import type { ColumnProfile, Dataset, Profile, RoleName } from "@/lib/types";

type Tab = "profile" | "configure" | "columns" | "relationships" | "quality" | "preview";

export default function DataStudioPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <DataStudio />
    </Suspense>
  );
}

function DataStudio() {
  const params = useSearchParams();
  const router = useRouter();
  const { info, dataset, setDatasetId, reload: reloadWs } = useWorkspace();
  const [tab, setTab] = useState<Tab>("profile");
  const [showUpload, setShowUpload] = useState(params.get("upload") === "1");

  useEffect(() => {
    const d = params.get("dataset");
    if (d) setDatasetId(Number(d));
  }, [params, setDatasetId]);

  const prof = useApi<{ dataset: Dataset; profile: Profile }>(dataset ? `/datasets/${dataset.id}/profile` : null);
  const datasets = info?.datasets ?? [];

  return (
    <div>
      <PageHeader
        index="03 — Data Studio"
        title="Data Studio"
        description="Import customer data, check how it was parsed, and decide exactly what the model is allowed to learn from. Nothing is dropped without being reported."
        meta={dataset?.latest ? [
          { label: "File", value: dataset.latest.original_filename },
          { label: "Rows", value: int(dataset.latest.n_rows) },
          { label: "Columns", value: int(dataset.latest.n_columns) },
          { label: "SHA-256", value: dataset.latest.sha256.slice(0, 12) },
          { label: "Imported", value: dateTime(dataset.created_at) },
        ] : []}
        actions={<Button variant="primary" icon={<FileUp className="size-4" />} onClick={() => setShowUpload((s) => !s)}>{showUpload ? "Close import" : "Import CSV"}</Button>}
      />

      <AnimatePresence initial={false}>
        {(showUpload || datasets.length === 0) && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.3, ease: EASE }} className="overflow-hidden">
            <Uploader
              onDone={(d) => {
                setDatasetId(d.id);
                setShowUpload(false);
                reloadWs();
                invalidateAll();
                router.replace("/app/data");
              }}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {datasets.length > 0 && (
        <div className="mt-6 flex flex-wrap items-center gap-2">
          <Eyebrow className="mr-2">Datasets</Eyebrow>
          {datasets.map((d) => (
            <button key={d.id} onClick={() => setDatasetId(d.id)} className={clsx("h-8 border px-3 text-[12.5px] transition-colors", d.id === dataset?.id ? "border-ink bg-ink text-paper" : "border-rule-strong text-ink-2 hover:border-ink")}>
              {d.name}
              {d.is_sample && <span className="ml-2 text-[10px] uppercase tracking-wider opacity-70">sample</span>}
            </button>
          ))}
        </div>
      )}

      {dataset && (
        <div className="mt-8">
          {dataset.is_sample && (
            <div className="mb-6">
              <Notice title="Sample dataset">This is the public IBM Telco Customer Churn dataset, included for demonstration. It is clearly labelled wherever it appears and is not your organisation&apos;s data.</Notice>
            </div>
          )}
          <Tabs
            layoutId="data-tabs"
            value={tab}
            onChange={setTab}
            tabs={[
              { value: "profile", label: "Profile" },
              { value: "configure", label: "Configure" },
              { value: "columns", label: "Columns", count: dataset.latest?.n_columns },
              { value: "relationships", label: "Relationships" },
              { value: "quality", label: "Quality & leakage", count: prof.data?.profile.leakage.length || undefined },
              { value: "preview", label: "Raw preview" },
            ]}
          />
          {prof.error && <div className="mt-6"><ErrorState error={prof.error} onRetry={prof.reload} /></div>}
          {prof.loading && <div className="mt-6 grid gap-4"><Skeleton className="h-24" /><Skeleton className="h-64" /></div>}
          {prof.data && (
            <AnimatePresence mode="wait">
              <motion.div key={tab} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.22, ease: EASE }}>
                {tab === "profile" && <ProfileTab p={prof.data.profile} />}
                {tab === "configure" && <ConfigureTab dataset={dataset} p={prof.data.profile} onSaved={() => { prof.reload(); reloadWs(); }} />}
                {tab === "columns" && <ColumnsTab p={prof.data.profile} />}
                {tab === "relationships" && <RelationsTab p={prof.data.profile} />}
                {tab === "quality" && <QualityTab p={prof.data.profile} dataset={dataset} onDeleted={() => { setDatasetId(null); reloadWs(); }} />}
                {tab === "preview" && <PreviewTab id={dataset.id} />}
              </motion.div>
            </AnimatePresence>
          )}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ upload
function Uploader({ onDone }: { onDone: (d: Dataset) => void }) {
  const [drag, setDrag] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [phase, setPhase] = useState<"idle" | "uploading" | "profiling">("idle");
  const [error, setError] = useState<ApiError | null>(null);
  const [name, setName] = useState("");
  const input = useRef<HTMLInputElement>(null);

  const send = async (file: File) => {
    setError(null);
    if (!file.name.toLowerCase().endsWith(".csv")) {
      setError(new ApiError("Only .csv files are supported.", 422, "unsupported_file"));
      return;
    }
    if (file.size === 0) {
      setError(new ApiError("The file is empty.", 422, "empty_dataset"));
      return;
    }
    const form = new FormData();
    form.append("file", file);
    if (name.trim()) form.append("name", name.trim());
    setPhase("uploading");
    setProgress(0);
    try {
      const d = await uploadFile<Dataset>("/datasets/upload", form, (f) => {
        setProgress(f);
        if (f >= 1) setPhase("profiling");
      });
      onDone(d);
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setPhase("idle");
      setProgress(null);
    }
  };

  return (
    <div className="mt-8 grid gap-6 lg:grid-cols-[1fr_18rem]">
      <div
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) send(f); }}
        className={clsx("ledger grain relative flex min-h-56 flex-col items-center justify-center gap-3 border border-dashed px-6 py-10 text-center transition-colors duration-200", drag ? "border-terra bg-terra/5" : "border-rule-strong")}
      >
        <FileUp className={clsx("size-7 transition-colors", drag ? "text-terra" : "text-ink-2")} strokeWidth={1.4} />
        <div className="font-display text-[26px] leading-tight">{phase === "idle" ? "Drop a customer CSV here" : phase === "uploading" ? "Uploading…" : "Validating & profiling…"}</div>
        <p className="max-w-md text-[13px] text-muted">One row per customer. It needs a binary churn column for training; that column is optional for scoring. Up to 50 MB.</p>
        {phase === "idle" ? (
          <Button variant="secondary" onClick={() => input.current?.click()}>Choose file</Button>
        ) : (
          <div className="w-full max-w-sm">
            <div className="h-1 bg-paper-3">
              <motion.div className="h-full bg-ink" animate={{ width: `${(progress ?? 0) * 100}%` }} transition={{ duration: 0.2 }} />
            </div>
            <div className="num mt-1.5 text-[11px] text-muted">{phase === "uploading" ? `${Math.round((progress ?? 0) * 100)}% transferred` : "Server is inferring types, missing values and duplicates"}</div>
          </div>
        )}
        <input ref={input} type="file" accept=".csv,text/csv" className="sr-only" aria-label="Choose CSV file" onChange={(e) => { const f = e.target.files?.[0]; if (f) send(f); e.target.value = ""; }} />
      </div>
      <div className="flex flex-col gap-4">
        <Field label="Dataset name (optional)" htmlFor="ds-name" hint="Defaults to the file name.">
          <input id="ds-name" className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Q3 subscriber export" />
        </Field>
        <div className="border-t border-rule pt-4">
          <Eyebrow className="mb-2">Or explore with sample data</Eyebrow>
          <LoadSample onLoaded={onDone} />
          <p className="mt-2 text-[11.5px] leading-snug text-muted">IBM Telco Customer Churn, 7,043 customers and 21 columns. Clearly marked as sample data.</p>
        </div>
        {error && <ErrorState error={error} compact />}
        {error?.details != null && <pre className="num max-h-28 overflow-auto bg-paper-2 p-2 text-[10.5px]">{JSON.stringify(error.details, null, 1)}</pre>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ profile
function ProfileTab({ p }: { p: Profile }) {
  const o = p.overview;
  const q = p.quality;
  const segments = [
    { label: "Valid rows", value: q.valid_rows, color: "var(--color-sage)" },
    { label: "Rows with missing values", value: q.rows_with_missing, color: "var(--color-ochre)" },
    { label: "Rows with invalid values", value: q.rows_with_invalid, color: "var(--color-terra)" },
    { label: "Missing target", value: q.rows_missing_target, color: "var(--color-risk-critical)" },
  ];
  return (
    <div>
      <div className="grid grid-cols-2 gap-y-6 border-b border-rule py-7 md:grid-cols-4 xl:grid-cols-7">
        <Figure label="Rows" value={int(o.n_rows)} />
        <Figure label="Columns" value={int(o.n_columns)} />
        <Figure label="Model features" value={int(o.n_features)} sub={`${o.n_numeric} numeric · ${o.n_categorical} categorical`} />
        <Figure label="Missing cells" value={int(o.n_missing_cells)} sub={pct(o.n_missing_cells / (o.n_rows * o.n_columns), 2)} />
        <Figure label="Duplicate rows" value={int(o.n_duplicate_rows)} sub="Identical on every non-ID column" />
        <Figure label="Duplicate IDs" value={int(o.n_duplicate_ids)} />
        <Figure label="Target positive rate" value={p.target?.positive_rate != null ? pct(p.target.positive_rate) : "—"} sub={p.target ? `${p.target.column} = ${p.target.positive_label}` : "No target selected"} tone="terra" />
      </div>
      <Section title="Record validity" description="Each row is placed in the first category that applies. Missing values are imputed inside training folds, not dropped." kicker="Quality">
        <div className="flex h-3 w-full overflow-hidden bg-paper-2">
          {segments.map((s, i) => (
            <motion.div key={s.label} title={`${s.label}: ${s.value}`} style={{ background: s.color }} initial={{ width: 0 }} animate={{ width: `${(s.value / o.n_rows) * 100}%` }} transition={{ duration: 0.6, delay: i * 0.08, ease: EASE }} />
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
          {segments.map((s) => (
            <span key={s.label} className="flex items-center gap-2 text-[12.5px] text-ink-2">
              <span className="size-2" style={{ background: s.color }} /> {s.label} <span className="num text-ink">{int(s.value)}</span>
            </span>
          ))}
        </div>
      </Section>
      {p.target && (
        <Section title="Target distribution" kicker="Outcome" description={p.target.imbalance_ratio ? `${p.target.imbalance_ratio.toFixed(2)} negatives per positive. Accuracy alone is misleading at this imbalance, so the Model Laboratory compares PR-AUC, recall and precision.` : undefined}>
          <div className="flex max-w-2xl flex-col gap-2">
            {p.target.distribution.map((d, i) => (
              <div key={d.label} className="grid grid-cols-[6rem_1fr_6rem] items-center gap-3">
                <span className="text-[13px]">{d.label}{d.label === p.target!.positive_label && <span className="ml-1.5 text-[10px] uppercase tracking-wider text-terra">positive</span>}</span>
                <div className="h-5 bg-paper-2"><motion.div className="h-full" style={{ background: d.label === p.target!.positive_label ? "var(--color-terra)" : "var(--color-ink)" }} initial={{ width: 0 }} animate={{ width: `${(d.count / o.n_rows) * 100}%` }} transition={{ duration: 0.6, delay: i * 0.1, ease: EASE }} /></div>
                <span className="num text-right text-[12.5px]">{int(d.count)} · {pct(d.count / o.n_rows)}</span>
              </div>
            ))}
          </div>
        </Section>
      )}
      <Section title="Preprocessing decisions" kicker="Pipeline" description="What happens before the data reaches a model. All transformations are fitted on training folds only.">
        <ol className="grid gap-px border border-rule bg-rule md:grid-cols-2">
          {p.preprocessing_plan.map((s, i) => (
            <li key={i} className="bg-paper p-4">
              <div className="num text-[10.5px] uppercase tracking-[0.12em] text-terra">{s.step}</div>
              <div className="mt-1 text-[13px] leading-relaxed text-ink-2">{s.detail}</div>
            </li>
          ))}
        </ol>
      </Section>
    </div>
  );
}

// ------------------------------------------------------------------ configure
const ROLES: { key: RoleName; label: string; hint: string }[] = [
  { key: "tenure", label: "Tenure", hint: "Months as a customer" },
  { key: "monthly_charges", label: "Monthly charges", hint: "Recurring revenue per customer" },
  { key: "total_charges", label: "Total charges", hint: "Lifetime billed amount" },
  { key: "contract", label: "Contract", hint: "Plan or contract type" },
  { key: "payment_method", label: "Payment method", hint: "How the customer pays" },
];

const schema = z.object({
  target_column: z.string().min(1, "Choose the churn column"),
  positive_label: z.string().min(1, "Choose which value means churn"),
  id_column: z.string(),
  excluded_columns: z.array(z.string()),
  roles: z.record(z.string(), z.string()),
});
type FormValues = z.infer<typeof schema>;

function ConfigureTab({ dataset, p, onSaved }: { dataset: Dataset; p: Profile; onSaved: () => void }) {
  const v = dataset.latest!;
  const [error, setError] = useState<ApiError | null>(null);
  const [saved, setSaved] = useState(false);
  const { register, handleSubmit, watch, setValue, formState } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      target_column: v.target_column ?? "",
      positive_label: v.positive_label ?? "",
      id_column: v.id_column ?? "",
      excluded_columns: v.excluded_columns,
      roles: Object.fromEntries(ROLES.map((r) => [r.key, v.column_roles[r.key] ?? ""])),
    },
  });
  const target = watch("target_column");
  const excluded = watch("excluded_columns");
  const [labels, setLabels] = useState<string[]>(p.target_labels ?? []);
  useEffect(() => {
    if (!target) return;
    if (target === v.target_column && p.target_labels) { setLabels(p.target_labels); return; }
    const col = p.columns.find((c) => c.name === target);
    const ls = col?.categories?.map((c) => c.value).filter((x) => x !== "(missing)") ?? (col?.histogram?.values?.map(String) ?? []);
    setLabels(ls);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  const cols = p.columns.map((c) => c.name);
  const onSubmit = async (f: FormValues) => {
    setError(null);
    setSaved(false);
    try {
      await put(`/datasets/${dataset.id}/config`, {
        target_column: f.target_column,
        positive_label: f.positive_label,
        id_column: f.id_column || null,
        excluded_columns: f.excluded_columns,
        column_roles: Object.fromEntries(Object.entries(f.roles).filter(([, c]) => c)),
      });
      setSaved(true);
      onSaved();
      invalidateAll();
    } catch (e) {
      setError(e as ApiError);
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="grid gap-10 py-8 lg:grid-cols-[1fr_1fr]" noValidate>
      <div className="flex flex-col gap-5">
        <Eyebrow>Outcome</Eyebrow>
        <Field label="Target column" htmlFor="target" hint={`Binary columns detected: ${p.target_candidates.join(", ") || "none"}`}>
          <select id="target" className={inputCls} {...register("target_column")}>
            <option value="">Select…</option>
            {p.target_candidates.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </Field>
        {formState.errors.target_column && <span className="text-[12px] text-terra">{formState.errors.target_column.message}</span>}
        <Field label="Value that means churn" htmlFor="pos">
          <select id="pos" className={inputCls} {...register("positive_label")}>
            <option value="">Select…</option>
            {labels.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
        </Field>
        {formState.errors.positive_label && <span className="text-[12px] text-terra">{formState.errors.positive_label.message}</span>}
        <Field label="Customer identifier" htmlFor="idc" hint="Used to label customers. Never used as a model feature.">
          <select id="idc" className={inputCls} {...register("id_column")}>
            <option value="">None (use row numbers)</option>
            {cols.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </Field>
        <Eyebrow className="mt-4">Business roles</Eyebrow>
        <p className="-mt-3 text-[12.5px] text-muted">These mappings power revenue exposure, filters and business views. Column names are not assumed.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          {ROLES.map((r) => (
            <Field key={r.key} label={r.label} htmlFor={`role-${r.key}`} hint={r.hint}>
              <select id={`role-${r.key}`} className={inputCls} {...register(`roles.${r.key}`)}>
                <option value="">Not mapped</option>
                {cols.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </Field>
          ))}
        </div>
        <CurrencyPicker />
      </div>
      <div className="flex flex-col gap-4">
        <Eyebrow>Feature exclusions</Eyebrow>
        <p className="-mt-2 text-[12.5px] leading-relaxed text-muted">Exclude columns that would not be known before churn, or that you do not want the model to use (for example protected attributes). Identifier and high-cardinality text columns are excluded automatically.</p>
        <div className="scroll-quiet max-h-[28rem] overflow-y-auto border border-rule">
          {p.columns.map((c) => {
            const auto = !c.is_feature && !excluded.includes(c.name) ? c.exclusion_reason : null;
            const locked = c.name === target || c.kind === "identifier" || c.kind === "text" || c.kind === "constant" || c.kind === "empty";
            const leak = p.leakage.find((l) => l.column === c.name);
            return (
              <label key={c.name} className={clsx("flex items-center gap-3 border-b border-rule/70 px-3 py-2 last:border-0", locked ? "opacity-60" : "cursor-pointer hover:bg-paper-2/60")}>
                <input
                  type="checkbox"
                  className="size-3.5 accent-[var(--color-terra)]"
                  disabled={locked}
                  checked={excluded.includes(c.name)}
                  onChange={(e) => setValue("excluded_columns", e.target.checked ? [...excluded, c.name] : excluded.filter((x) => x !== c.name), { shouldDirty: true })}
                />
                <span className="flex-1 text-[13px]">{c.name}</span>
                {leak && <Tag tone="terra">leakage?</Tag>}
                <span className="num text-[10.5px] text-muted">{c.kind}</span>
                {auto && locked && <span className="hidden max-w-40 truncate text-[10.5px] text-muted sm:inline" title={auto}>{auto}</span>}
              </label>
            );
          })}
        </div>
        <div className="mt-2 flex items-center gap-3">
          <Button variant="primary" type="submit" loading={formState.isSubmitting}>Save & re-profile</Button>
          {saved && <span className="text-[12.5px] text-sage-deep">Saved. The profile was recomputed.</span>}
        </div>
        {error && <ErrorState error={error} compact />}
      </div>
    </form>
  );
}

// ------------------------------------------------------------------ columns
function ColumnsTab({ p }: { p: Profile }) {
  const [sel, setSel] = useState<string>(p.columns.find((c) => c.is_feature)?.name ?? p.columns[0].name);
  const col = p.columns.find((c) => c.name === sel)!;
  return (
    <div className="grid gap-8 py-8 lg:grid-cols-[minmax(0,26rem)_1fr]">
      <div className="scroll-quiet max-h-[40rem] overflow-auto border-y border-rule">
        <table className="w-full text-[12.5px]">
          <thead className="sticky top-0 bg-paper">
            <tr className="border-b border-rule text-left text-[10.5px] uppercase tracking-[0.1em] text-muted">
              <th className="py-2 pl-2 font-medium">Column</th>
              <th className="py-2 font-medium">Type</th>
              <th className="py-2 text-right font-medium">Missing</th>
              <th className="py-2 pr-2 text-right font-medium">Unique</th>
            </tr>
          </thead>
          <tbody>
            {p.columns.map((c) => (
              <tr key={c.name} onClick={() => setSel(c.name)} onKeyDown={(e) => e.key === "Enter" && setSel(c.name)} tabIndex={0} aria-selected={sel === c.name} className={clsx("cursor-pointer border-b border-rule/60 transition-colors", sel === c.name ? "bg-ink text-paper" : "hover:bg-paper-2")}>
                <td className="py-1.5 pl-2">
                  <span className={clsx(!c.is_feature && sel !== c.name && "text-muted")}>{c.name}</span>
                  {c.role && <span className={clsx("ml-1.5 text-[10px] uppercase tracking-wider", sel === c.name ? "text-ochre" : "text-terra")}>{c.role.replace("_", " ")}</span>}
                </td>
                <td className="num py-1.5 text-[11px]">{c.kind}</td>
                <td className="num py-1.5 text-right text-[11.5px]">{c.n_missing ? int(c.n_missing) : "·"}</td>
                <td className="num py-1.5 pr-2 text-right text-[11.5px]">{int(c.n_unique)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ColumnDetail c={col} target={p.target?.column} />
    </div>
  );
}

function ColumnDetail({ c, target }: { c: ColumnProfile; target?: string }) {
  return (
    <motion.div key={c.name} initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.25, ease: EASE }} className="min-w-0">
      <div className="flex flex-wrap items-baseline gap-3">
        <h3 className="font-display text-[34px] leading-none">{c.name}</h3>
        <Tag>{c.kind}</Tag>
        {c.is_feature ? <Tag tone="sage">model feature</Tag> : <Tag tone="ochre">not a feature</Tag>}
      </div>
      {c.note && <p className="mt-2 text-[13px] text-muted">{c.note}</p>}
      {c.exclusion_reason && <p className="mt-1 text-[12.5px] text-muted">Excluded: {c.exclusion_reason}</p>}
      <dl className="num mt-5 grid grid-cols-2 gap-x-6 gap-y-3 border-y border-rule py-4 text-[12.5px] sm:grid-cols-4">
        <div><dt className="text-[10.5px] uppercase tracking-wider text-muted">Missing</dt><dd>{int(c.n_missing)} · {pct(c.missing_pct)}</dd></div>
        <div><dt className="text-[10.5px] uppercase tracking-wider text-muted">Invalid</dt><dd>{int(c.n_invalid)}{c.invalid_examples.length > 0 && <span className="text-muted"> ({c.invalid_examples.join(", ")})</span>}</dd></div>
        <div><dt className="text-[10.5px] uppercase tracking-wider text-muted">Unique</dt><dd>{int(c.n_unique)}</dd></div>
        <div><dt className="text-[10.5px] uppercase tracking-wider text-muted">Single-feature AUC</dt><dd>{c.single_feature_auc != null ? c.single_feature_auc.toFixed(3) : "—"}</dd></div>
        {c.summary && (["mean", "std", "min", "q1", "median", "q3", "max", "skew"] as const).map((k) => (
          <div key={k}><dt className="text-[10.5px] uppercase tracking-wider text-muted">{k}</dt><dd>{c.summary![k].toLocaleString("en-US", { maximumFractionDigits: 2 })}</dd></div>
        ))}
      </dl>
      <div className="mt-6 grid gap-8 xl:grid-cols-2">
        <ChartFrame title="Distribution" subtitle={c.histogram ? (c.histogram.discrete ? "Count per distinct value" : "20 equal-width bins") : "Most frequent values"}>
          {c.histogram ? <Histogram data={c.histogram} /> : c.categories ? (
            <SegmentBars rows={c.categories.map((x) => ({ label: x.value, value: x.count, n: x.count }))} valueLabel="Rows" format={(v) => int(v)} color="var(--color-ink)" />
          ) : <Notice>No distribution for this column type.</Notice>}
        </ChartFrame>
        {c.target_relationship && target && (
          <ChartFrame title={`Churn rate by ${c.name}`} subtitle={`Share of rows with ${target} positive in each ${c.kind === "numeric" ? "quantile bin" : "category"}`}>
            <SegmentBars rows={c.target_relationship.map((r) => ({ label: r.group, value: r.rate, n: r.count }))} valueLabel="Observed churn rate" />
          </ChartFrame>
        )}
      </div>
    </motion.div>
  );
}

// ------------------------------------------------------------------ relationships
function RelationsTab({ p }: { p: Profile }) {
  return (
    <div className="grid gap-10 py-8 xl:grid-cols-[1.1fr_1fr]">
      <ChartFrame title="Numeric correlation" subtitle="Pearson r between numeric features and the encoded target.">
        {p.correlation ? <Heatmap columns={p.correlation.columns} matrix={p.correlation.matrix} /> : <Notice>Fewer than two numeric columns.</Notice>}
        {p.collinear_pairs.length > 0 && (
          <div className="mt-4">
            <Notice tone="ochre" title="Highly collinear features">
              {p.collinear_pairs.map((c) => `${c.a} ↔ ${c.b} (r = ${c.r.toFixed(2)})`).join("; ")}. This does not cause leakage, but it makes Logistic Regression coefficients and per-feature attributions harder to interpret, because credit is split between the correlated features.
            </Notice>
          </div>
        )}
      </ChartFrame>
      <ChartFrame title="Association with churn" subtitle="Point-biserial r for numeric features and Cramér's V for categorical ones, ranked by strength. These are univariate measures.">
        {p.associations.length ? (
          <ol>
            {p.associations.map((a, i) => (
              <li key={a.feature} className="grid grid-cols-[1fr_8rem_3.5rem] items-center gap-3 border-b border-rule/70 py-1.5 text-[12.5px]">
                <span className="truncate">{a.feature}</span>
                <span className="h-2 bg-paper-2"><motion.span className="block h-full bg-ink" initial={{ width: 0 }} animate={{ width: `${Math.min(a.strength, 1) * 100}%` }} transition={{ duration: 0.5, delay: i * 0.02, ease: EASE }} /></span>
                <span className="num text-right" title={a.measure}>{a.value.toFixed(3)}</span>
              </li>
            ))}
          </ol>
        ) : <Notice>Select a target column to compute associations.</Notice>}
      </ChartFrame>
    </div>
  );
}

// ------------------------------------------------------------------ quality
function QualityTab({ p, dataset, onDeleted }: { p: Profile; dataset: Dataset; onDeleted: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const missingCols = useMemo(() => p.columns.filter((c) => c.n_missing > 0 || c.n_invalid > 0).sort((a, b) => b.n_missing - a.n_missing), [p]);
  return (
    <div>
      <Section title="Potential leakage" kicker="Leakage inspection" description="Columns that predict the outcome suspiciously well, or whose names suggest they describe the outcome itself. Review them, and exclude any that would not be known before churn.">
        {p.leakage.length === 0 ? (
          <Notice>No column exceeded the leakage screen (single-feature AUC ≥ 0.95) or matched outcome-like names.</Notice>
        ) : (
          <ul className="flex flex-col gap-2">
            {p.leakage.map((l) => (
              <li key={l.column + l.severity} className="flex items-start gap-3 border-l-2 border-terra bg-terra/5 px-4 py-3">
                <ShieldAlert className="mt-0.5 size-4 text-terra" />
                <div>
                  <div className="text-[13.5px] font-semibold">{l.column} <Tag tone={l.severity === "high" ? "terra" : "ochre"}>{l.severity}</Tag></div>
                  <div className="text-[12.5px] text-ink-2">{l.reason}</div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title="Missing & invalid values" kicker="Completeness" description="Blank strings and tokens such as NA, null or ? are counted as missing. Non-numeric entries in numeric columns are invalid; they are reported, then imputed.">
        {missingCols.length === 0 ? <Notice>No missing or invalid values.</Notice> : (
          <div className="flex max-w-3xl flex-col">
            {missingCols.map((c) => (
              <div key={c.name} className="grid grid-cols-[10rem_1fr_7rem] items-center gap-3 border-b border-rule/70 py-2 text-[12.5px]">
                <span>{c.name}</span>
                <span className="h-2 bg-paper-2"><span className="block h-full bg-ochre" style={{ width: `${Math.max(c.missing_pct * 100, 0.6)}%` }} /></span>
                <span className="num text-right">{int(c.n_missing)} missing{c.n_invalid ? ` · ${c.n_invalid} invalid` : ""}</span>
              </div>
            ))}
          </div>
        )}
      </Section>
      <Section title="Duplicates" kicker="Uniqueness">
        <p className="text-[13px] text-ink-2">
          <span className="num">{int(p.quality.duplicate_rows)}</span> rows are identical to an earlier row on every non-identifier column, and <span className="num">{int(p.quality.duplicate_ids)}</span> identifiers repeat. Duplicates are kept by default. You can drop them per experiment in the Model Laboratory, and the count is recorded with the model.
        </p>
      </Section>
      <Section title="Remove dataset" kicker="Danger zone">
        {!confirm ? (
          <Button variant="danger" icon={<Trash2 className="size-3.5" />} onClick={() => setConfirm(true)}>Delete “{dataset.name}”</Button>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-[13px]">This permanently deletes the file, its profile, and every model and prediction made from it.</span>
            <Button variant="danger" onClick={async () => { try { await api(`/datasets/${dataset.id}`, { method: "DELETE" }); onDeleted(); invalidateAll(); } catch (e) { setError(e as ApiError); } }}>Confirm delete</Button>
            <Button variant="ghost" onClick={() => setConfirm(false)}>Cancel</Button>
          </div>
        )}
        {error && <div className="mt-3"><ErrorState error={error} compact /></div>}
      </Section>
    </div>
  );
}

function PreviewTab({ id }: { id: number }) {
  const { data, error, loading } = useApi<{ columns: string[]; rows: (string | null)[][] }>(`/datasets/${id}/preview`, { query: { limit: 30 } });
  if (error) return <div className="mt-6"><ErrorState error={error} /></div>;
  if (loading || !data) return <Skeleton className="mt-6 h-80" />;
  return (
    <div className="scroll-quiet mt-6 overflow-x-auto border border-rule">
      <table className="min-w-full text-[12px]">
        <thead className="bg-paper-2">
          <tr>{data.columns.map((c) => <th key={c} className="whitespace-nowrap border-b border-rule px-3 py-2 text-left font-semibold">{c}</th>)}</tr>
        </thead>
        <tbody>
          {data.rows.map((r, i) => (
            <tr key={i} className="border-b border-rule/60 hover:bg-paper-2/50">
              {r.map((v, j) => <td key={j} className={clsx("num whitespace-nowrap px-3 py-1.5", (v === "" || v == null) && "bg-ochre/15 text-muted")}>{v === "" || v == null ? "∅ blank" : v}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="px-3 py-2 text-[11px] text-muted">First 30 rows exactly as stored. Blank cells are highlighted.</div>
    </div>
  );
}


// ------------------------------------------------------------------ currency
function CurrencyPicker() {
  const { info, reload } = useWorkspace();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const current = info?.workspace.currency ?? "USD";
  const change = async (code: string) => {
    if (code === current) return;
    setSaving(true);
    setError(null);
    try {
      await put("/workspace/currency", { currency: code });
      reload();
      invalidateAll();
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="mt-2 border-t border-rule pt-5">
      <Field
        label="Currency of monetary columns"
        htmlFor="currency"
        hint="Applies to the whole workspace. It changes the symbol and number format only: amounts are shown exactly as they are in your data, never converted."
      >
        <select id="currency" className={inputCls} value={current} disabled={saving} onChange={(e) => change(e.target.value)}>
          {(info?.currencies ?? ["USD"]).map((c) => (
            <option key={c} value={c}>
              {c} · {CURRENCY_NAMES[c] ?? c}
            </option>
          ))}
        </select>
      </Field>
      {saving && <div className="mt-1.5 text-[12px] text-muted">Saving…</div>}
      {error && <div className="mt-2"><ErrorState error={error} compact /></div>}
    </div>
  );
}
