"use client";

import clsx from "clsx";
import { AnimatePresence, motion } from "motion/react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Columns3, Download, Search, SlidersHorizontal } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { CustomerExplanation } from "@/components/customer-explanation";
import { useWorkspace } from "@/components/shell/workspace-context";
import { GeneratePredictions } from "@/components/ui/actions";
import { Drawer, EASE, EmptyState, ErrorState, Eyebrow, Field, inputCls, LinkButton, Notice, PageHeader, Popover, ProbabilityBar, RiskBadge, Skeleton, Tag, Toggle } from "@/components/ui/primitives";
import { API_BASE, buildQuery } from "@/lib/api";
import { currencySymbol, dateTime, int, money, pct, RISK_COLOR, RISK_LABEL, riskRange, RISKS } from "@/lib/format";
import { useApi } from "@/lib/use-api";
import type { CustomerDetail, CustomerPage, Risk } from "@/lib/types";

type ColKey = "tenure" | "contract" | "monthly_charges" | "total_charges" | "payment_method" | "actual_label";
const COLS: { key: ColKey; label: string; numeric?: boolean; sortable?: boolean }[] = [
  { key: "tenure", label: "Tenure", numeric: true, sortable: true },
  { key: "contract", label: "Contract", sortable: true },
  { key: "monthly_charges", label: "Monthly", numeric: true, sortable: true },
  { key: "total_charges", label: "Total charges", numeric: true, sortable: true },
  { key: "payment_method", label: "Payment" },
  { key: "actual_label", label: "Outcome label" },
];

export default function CustomersPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <Explorer />
    </Suspense>
  );
}

function Explorer() {
  const params = useSearchParams();
  const router = useRouter();
  const { dataset, info } = useWorkspace();
  const thresholds = info?.workspace.risk_thresholds;
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [risk, setRisk] = useState<Risk[]>([]);
  const [contract, setContract] = useState<string[]>([]);
  const [tenure, setTenure] = useState<[string, string]>(["", ""]);
  const [charges, setCharges] = useState<[string, string]>(["", ""]);
  const [probMin, setProbMin] = useState(0);
  const [excludeTraining, setExcludeTraining] = useState(false);
  const [sort, setSort] = useState<{ key: string; order: "asc" | "desc" }>({ key: "probability", order: "desc" });
  const [pageSize, setPageSize] = useState(25);
  const [pageState, setPageState] = useState<{ key: string; page: number }>({ key: "", page: 1 });
  const [visible, setVisible] = useState<Set<ColKey>>(new Set(["tenure", "contract", "monthly_charges", "total_charges"]));
  const [showFilters, setShowFilters] = useState(false);
  const selected = params.get("customer");

  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), 250);
    return () => clearTimeout(t);
  }, [search]);

  const filters = useMemo(
    () => ({
      search: debounced || undefined,
      risk: risk.length ? risk : undefined,
      contract: contract.length ? contract : undefined,
      tenure_min: tenure[0] || undefined,
      tenure_max: tenure[1] || undefined,
      charges_min: charges[0] || undefined,
      charges_max: charges[1] || undefined,
      prob_min: probMin > 0 ? probMin : undefined,
      exclude_training: excludeTraining || undefined,
    }),
    [debounced, risk, contract, tenure, charges, probMin, excludeTraining],
  );
  // Any filter change returns to page 1 without an extra render pass.
  const filterKey = `${JSON.stringify(filters)}|${pageSize}`;
  const page = pageState.key === filterKey ? pageState.page : 1;
  const setPage = (p: number) => setPageState({ key: filterKey, page: p });
  const { data, error, loading, refreshing, reload } = useApi<CustomerPage>("/customers", { query: { ...filters, sort: sort.key, order: sort.order, page, page_size: pageSize }, keepPrevious: true });

  const open = (id: string | null) => {
    const q = new URLSearchParams(params.toString());
    if (id) q.set("customer", id);
    else q.delete("customer");
    router.replace(`/app/customers${q.toString() ? `?${q}` : ""}`, { scroll: false });
  };
  const toggleSort = (key: string) => setSort((s) => (s.key === key ? { key, order: s.order === "desc" ? "asc" : "desc" } : { key, order: key === "customer_id" || key === "contract" ? "asc" : "desc" }));
  const activeFilters = [risk.length, contract.length, tenure[0] || tenure[1], charges[0] || charges[1], probMin > 0, excludeTraining].filter(Boolean).length;

  if (error?.code === "no_predictions") {
    return (
      <div>
        <Header />
        <div className="mt-8"><EmptyState title="No predictions to explore" body="Customer risk is produced by scoring a dataset with the active model." action={info?.active_model ? <GeneratePredictions datasetId={dataset?.id ?? null} /> : <LinkButton href="/app/models" variant="primary">Activate a model</LinkButton>} /></div>
      </div>
    );
  }

  const exportHref = `${API_BASE}/api/v1/customers/export.csv${buildQuery({ ...filters, batch_id: data?.batch.id })}`;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;

  return (
    <div>
      <Header meta={data ? [{ label: "Batch", value: `#${data.batch.id}` }, { label: "Model", value: data.batch.model_label }, { label: "Dataset", value: data.batch.dataset_name }, { label: "Scored", value: dateTime(data.batch.completed_at) }] : []} />
      {data && data.batch.n_in_training > 0 && (
        <div className="mt-6"><Notice tone="ochre">{int(data.batch.n_in_training)} of {int(data.batch.n_rows)} customers in this batch were in the model&apos;s training split. Their probabilities are in-sample and tend to be more confident than they would be for unseen customers. Use “Exclude training rows” to see only held-out and new customers.</Notice></div>
      )}

      {/* filter bar */}
      <div className="sticky top-14 z-20 -mx-4 mt-6 border-b border-rule bg-paper/95 px-4 py-3 backdrop-blur sm:-mx-8 sm:px-8">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted" />
            <input aria-label="Search customer ID" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search customer ID" className={clsx(inputCls, "pl-8")} />
          </div>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Risk level filter">
            {RISKS.map((r) => {
              const on = risk.includes(r);
              return (
                <button key={r} aria-pressed={on} onClick={() => setRisk(on ? risk.filter((x) => x !== r) : [...risk, r])} className={clsx("flex h-9 items-center gap-1.5 border px-2.5 text-[12.5px] transition-colors", on ? "border-ink bg-ink text-paper" : "border-rule-strong text-ink-2 hover:border-ink")}>
                  <span className="size-2" style={{ background: RISK_COLOR[r] }} />
                  {RISK_LABEL[r]}
                  {thresholds && <span className="num hidden text-[10px] opacity-60 lg:inline">{riskRange(r, thresholds)}</span>}
                </button>
              );
            })}
          </div>
          <button onClick={() => setShowFilters(!showFilters)} aria-expanded={showFilters} className={clsx("flex h-9 items-center gap-1.5 border px-2.5 text-[12.5px]", showFilters || activeFilters ? "border-ink text-ink" : "border-rule-strong text-ink-2")}>
            <SlidersHorizontal className="size-3.5" /> Filters {activeFilters > 0 && <span className="num rounded-full bg-terra px-1.5 text-[10px] text-paper">{activeFilters}</span>}
          </button>
          <div className="ml-auto flex items-center gap-2">
            <Popover label="Column visibility" trigger={() => <span className="flex h-9 items-center gap-1.5 border border-rule-strong px-2.5 text-[12.5px] text-ink-2 hover:border-ink"><Columns3 className="size-3.5" /> Columns</span>}>
              {() => (
                <div className="p-3">
                  {COLS.map((c) => (
                    <label key={c.key} className="flex cursor-pointer items-center gap-2 py-1 text-[13px]">
                      <input type="checkbox" className="accent-[var(--color-ink)]" checked={visible.has(c.key)} onChange={(e) => { const n = new Set(visible); if (e.target.checked) n.add(c.key); else n.delete(c.key); setVisible(n); }} />
                      {c.label}
                    </label>
                  ))}
                </div>
              )}
            </Popover>
            <a href={exportHref} className="flex h-9 items-center gap-1.5 border border-ink bg-ink px-3 text-[12.5px] font-medium text-paper hover:bg-slate-3" download>
              <Download className="size-3.5" /> Export CSV
            </a>
          </div>
        </div>
        <AnimatePresence initial={false}>
          {showFilters && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.25, ease: EASE }} className="overflow-hidden">
              <div className="grid gap-4 pb-1 pt-4 sm:grid-cols-2 lg:grid-cols-5">
                <Field label="Contract">
                  <div className="flex flex-wrap gap-1">
                    {(data?.facets.contract ?? []).map((c) => {
                      const on = contract.includes(c);
                      return <button key={c} aria-pressed={on} onClick={() => setContract(on ? contract.filter((x) => x !== c) : [...contract, c])} className={clsx("h-7 border px-2 text-[12px]", on ? "border-ink bg-ink text-paper" : "border-rule-strong hover:border-ink")}>{c}</button>;
                    })}
                    {data && data.facets.contract.length === 0 && <span className="text-[12px] text-muted">No contract column mapped</span>}
                  </div>
                </Field>
                <Field label="Tenure (months)">
                  <div className="flex items-center gap-1.5">
                    <input aria-label="Minimum tenure" className={clsx(inputCls, "num")} inputMode="numeric" placeholder="min" value={tenure[0]} onChange={(e) => setTenure([e.target.value, tenure[1]])} />
                    <span className="text-muted">–</span>
                    <input aria-label="Maximum tenure" className={clsx(inputCls, "num")} inputMode="numeric" placeholder="max" value={tenure[1]} onChange={(e) => setTenure([tenure[0], e.target.value])} />
                  </div>
                </Field>
                <Field label={`Monthly charges (${currencySymbol()})`}>
                  <div className="flex items-center gap-1.5">
                    <input aria-label="Minimum monthly charges" className={clsx(inputCls, "num")} inputMode="decimal" placeholder="min" value={charges[0]} onChange={(e) => setCharges([e.target.value, charges[1]])} />
                    <span className="text-muted">–</span>
                    <input aria-label="Maximum monthly charges" className={clsx(inputCls, "num")} inputMode="decimal" placeholder="max" value={charges[1]} onChange={(e) => setCharges([charges[0], e.target.value])} />
                  </div>
                </Field>
                <Field label={`Probability ≥ ${pct(probMin, 0)}`} htmlFor="pmin">
                  <input id="pmin" type="range" min={0} max={0.95} step={0.05} value={probMin} onChange={(e) => setProbMin(Number(e.target.value))} className="range mt-3 w-full" />
                </Field>
                <div className="flex flex-col justify-end gap-2">
                  <Toggle checked={excludeTraining} onChange={setExcludeTraining} label="Exclude training rows" description="Show held-out and new customers only" />
                  {activeFilters > 0 && <button className="self-start text-[12px] text-muted underline-offset-2 hover:text-ink hover:underline" onClick={() => { setRisk([]); setContract([]); setTenure(["", ""]); setCharges(["", ""]); setProbMin(0); setExcludeTraining(false); }}>Clear all filters</button>}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <div className="mt-3 flex items-center justify-between text-[12px] text-muted">
        <span className="num" aria-live="polite">{data ? `${int(data.total)} customers match` : "…"}{refreshing && data ? " · updating" : ""}</span>
        <span className="hidden sm:inline">Click a row to open the customer&apos;s explanation</span>
      </div>

      {error && error.code !== "no_predictions" && <div className="mt-4"><ErrorState error={error} onRetry={reload} /></div>}

      {/* desktop table */}
      <div className="scroll-quiet mt-2 hidden overflow-x-auto md:block">
        <table className="w-full min-w-[48rem] border-collapse text-[13px] [&_td]:px-3 [&_th]:px-3 [&_td:first-child]:pl-0 [&_th:first-child]:pl-0 [&_td:last-child]:pr-0 [&_th:last-child]:pr-0">
          <thead>
            <tr className="border-b border-ink text-left text-[10.5px] uppercase tracking-[0.1em] text-muted">
              <Th label="Customer" k="customer_id" sort={sort} onSort={toggleSort} />
              <Th label="Churn probability" k="probability" sort={sort} onSort={toggleSort} />
              <th className="py-2.5 font-medium">Risk</th>
              {COLS.filter((c) => visible.has(c.key)).map((c) => (c.sortable ? <Th key={c.key} label={c.label} k={c.key} sort={sort} onSort={toggleSort} align={c.numeric ? "right" : "left"} /> : <th key={c.key} className="py-2.5 font-medium">{c.label}</th>))}
            </tr>
          </thead>
          <tbody>
            {loading && Array.from({ length: 10 }).map((_, i) => (
              <tr key={i} className="border-b border-rule/70">
                <td className="py-3"><Skeleton className="h-3.5 w-24" /></td><td><Skeleton className="h-3.5 w-36" /></td><td><Skeleton className="h-3.5 w-16" /></td>
                {COLS.filter((c) => visible.has(c.key)).map((c) => <td key={c.key}><Skeleton className="ml-auto h-3.5 w-14" /></td>)}
              </tr>
            ))}
            <AnimatePresence initial={false}>
              {data?.items.map((r, i) => (
                <motion.tr key={r.customer_id} layout="position" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2, delay: Math.min(i * 0.01, 0.15) }} onClick={() => open(r.customer_id)} onKeyDown={(e) => e.key === "Enter" && open(r.customer_id)} tabIndex={0} aria-selected={selected === r.customer_id} className={clsx("cursor-pointer border-b border-rule/70 transition-colors duration-150 focus:bg-paper-2 focus:outline-none", selected === r.customer_id ? "bg-paper-2" : "hover:bg-paper-2/60")}>
                  <td className="num py-2.5 text-[12.5px]">
                    {r.customer_id}
                    {r.in_training_set && <span className="ml-1.5 text-[9.5px] uppercase tracking-wider text-muted" title="In training split">train</span>}
                  </td>
                  <td className="py-2.5"><ProbabilityBar value={r.probability} risk={r.risk} /></td>
                  <td className="py-2.5"><RiskBadge risk={r.risk} /></td>
                  {visible.has("tenure") && <td className="num py-2.5 text-right">{r.tenure ?? "—"}</td>}
                  {visible.has("contract") && <td className="py-2.5 text-ink-2">{r.contract ?? "—"}</td>}
                  {visible.has("monthly_charges") && <td className="num py-2.5 text-right">{money(r.monthly_charges, true)}</td>}
                  {visible.has("total_charges") && <td className="num py-2.5 text-right">{money(r.total_charges, true)}</td>}
                  {visible.has("payment_method") && <td className="py-2.5 text-ink-2">{r.payment_method ?? "—"}</td>}
                  {visible.has("actual_label") && <td className="py-2.5">{r.actual_label == null ? "—" : r.actual_label ? <Tag tone="terra">churned</Tag> : <Tag>stayed</Tag>}</td>}
                </motion.tr>
              ))}
            </AnimatePresence>
          </tbody>
        </table>
      </div>

      {/* mobile compact list */}
      <ul className="mt-2 md:hidden">
        {loading && Array.from({ length: 6 }).map((_, i) => <li key={i} className="border-b border-rule py-3"><Skeleton className="h-4 w-full" /></li>)}
        {data?.items.map((r) => (
          <li key={r.customer_id}>
            <button onClick={() => open(r.customer_id)} className="grid w-full grid-cols-[1fr_auto] gap-1 border-b border-rule py-3 text-left">
              <span className="num text-[13px]">{r.customer_id}</span>
              <span className="num text-right text-[14px]" style={{ color: RISK_COLOR[r.risk] }}>{pct(r.probability)}</span>
              <span className="text-[12px] text-muted">{[r.contract, r.tenure != null ? `${r.tenure} mo` : null, r.monthly_charges != null ? money(r.monthly_charges, true) : null].filter(Boolean).join(" · ")}</span>
              <span className="text-right"><RiskBadge risk={r.risk} /></span>
            </button>
          </li>
        ))}
      </ul>

      {data && data.items.length === 0 && <div className="mt-6"><Notice>No customers match these filters.</Notice></div>}

      {data && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-[12.5px]">
          <div className="flex items-center gap-2 text-muted">
            Rows per page
            <select aria-label="Rows per page" className={clsx(inputCls, "h-8 w-20")} value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))}>
              {[25, 50, 100].map((n) => <option key={n}>{n}</option>)}
            </select>
          </div>
          <div className="flex items-center gap-2">
            <span className="num text-muted">Page {page} of {pages}</span>
            <button aria-label="Previous page" disabled={page <= 1} onClick={() => setPage(page - 1)} className="flex size-8 items-center justify-center border border-rule-strong hover:border-ink disabled:opacity-40"><ChevronLeft className="size-4" /></button>
            <button aria-label="Next page" disabled={page >= pages} onClick={() => setPage(page + 1)} className="flex size-8 items-center justify-center border border-rule-strong hover:border-ink disabled:opacity-40"><ChevronRight className="size-4" /></button>
          </div>
        </div>
      )}

      <Drawer open={Boolean(selected)} onClose={() => open(null)} title="Customer detail" width={720}>
        {selected && <Detail id={selected} batchId={data?.batch.id} />}
      </Drawer>
    </div>
  );
}

function Header({ meta = [] }: { meta?: { label: string; value: React.ReactNode }[] }) {
  return <PageHeader index="05 — Customer Explorer" title="Customer Explorer" description="Every scored customer, ranked by predicted churn probability. Filter to a segment, then open a customer to see what drove their prediction." meta={meta} />;
}

function Th({ label, k, sort, onSort, align = "left" }: { label: string; k: string; sort: { key: string; order: string }; onSort: (k: string) => void; align?: "left" | "right" }) {
  const on = sort.key === k;
  return (
    <th className={clsx("py-2.5 font-medium", align === "right" && "text-right")} aria-sort={on ? (sort.order === "asc" ? "ascending" : "descending") : "none"}>
      <button onClick={() => onSort(k)} className={clsx("inline-flex items-center gap-1 uppercase tracking-[0.1em] hover:text-ink", on && "text-ink")}>
        {label}
        {on ? sort.order === "asc" ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" /> : null}
      </button>
    </th>
  );
}

function Detail({ id, batchId }: { id: string; batchId?: number }) {
  const { data, error, loading } = useApi<CustomerDetail>(`/customers/${encodeURIComponent(id)}`, { query: { batch_id: batchId } });
  if (error) return <div className="p-6"><ErrorState error={error} /></div>;
  if (loading || !data) return <div className="flex flex-col gap-3 p-6"><Skeleton className="h-10 w-48" /><Skeleton className="h-24" /><Skeleton className="h-64" /></div>;
  return (
    <div className="px-6 pb-10 pt-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Eyebrow>Customer</Eyebrow>
          <h2 className="num mt-1 text-[26px] font-medium tracking-[-0.02em]">{data.customer_id}</h2>
        </div>
        <div className="text-right">
          <div className="num text-[44px] font-medium leading-none tracking-[-0.04em]" style={{ color: RISK_COLOR[data.risk] }}>{pct(data.probability)}</div>
          <div className="mt-1"><RiskBadge risk={data.risk} /> <span className="num ml-2 text-[11px] text-muted">top {pct(Math.max(1 - data.percentile, 1 / Math.max(data.batch.n_rows, 1)), 1)} of batch</span></div>
        </div>
      </div>
      <div className="relative mt-5 h-2 bg-paper-3">
        {(["medium", "high", "critical"] as const).map((k) => <span key={k} className="absolute -top-1 h-4 w-px bg-ink/50" style={{ left: `${data.thresholds[k] * 100}%` }} />)}
        <motion.span className="absolute -top-1.5 size-5 -translate-x-1/2 rounded-full border-2 border-paper" style={{ background: RISK_COLOR[data.risk] }} initial={{ left: "0%" }} animate={{ left: `${data.probability * 100}%` }} transition={{ duration: 0.7, ease: EASE }} />
      </div>
      <dl className="num mt-6 grid grid-cols-2 gap-x-6 gap-y-2 border-y border-rule py-4 text-[12px] sm:grid-cols-4">
        <div><dt className="text-[10.5px] uppercase tracking-wider text-muted">Model</dt><dd>{data.model.label}</dd></div>
        <div><dt className="text-[10.5px] uppercase tracking-wider text-muted">Predicted at</dt><dd>{dateTime(data.prediction_timestamp)}</dd></div>
        <div><dt className="text-[10.5px] uppercase tracking-wider text-muted">Batch</dt><dd>#{data.batch.id}</dd></div>
        <div><dt className="text-[10.5px] uppercase tracking-wider text-muted">Outcome label</dt><dd>{data.actual_label == null ? "unknown" : data.actual_label ? "churned" : "stayed"}{data.in_training_set && <span className="text-muted"> · in training</span>}</dd></div>
      </dl>
      <section className="mt-8">
        <h3 className="font-display text-[24px]">Why the model scored this customer</h3>
        <p className="mb-4 mt-1 text-[12.5px] text-muted">SHAP decomposition of this prediction. Terracotta bars push toward churn, sage bars pull away from it.</p>
        <CustomerExplanation customerId={data.customer_id} batchId={data.batch.id} />
      </section>
      <section className="mt-10">
        <h3 className="font-display text-[24px]">Profile</h3>
        <dl className="mt-3 grid grid-cols-1 sm:grid-cols-2">
          {data.attributes.map((a) => (
            <div key={a.name} className="flex justify-between gap-3 border-b border-rule/70 py-1.5 text-[12.5px]">
              <dt className={clsx(a.used_by_model ? "text-ink-2" : "text-muted")}>{a.name}{!a.used_by_model && <span className="ml-1 text-[10px]">(not used)</span>}</dt>
              <dd className="num text-right">{a.value ?? <span className="text-muted">missing</span>}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
