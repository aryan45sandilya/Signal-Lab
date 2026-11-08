"use client";

import clsx from "clsx";
import { AnimatePresence, motion } from "motion/react";
import { CornerDownLeft, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { pct } from "@/lib/format";
import { EASE } from "@/components/ui/primitives";
import { NAV } from "./nav";

interface Hit {
  id: string;
  group: string;
  label: string;
  hint?: string;
  href: string;
}

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  // The dialog body mounts fresh on every open, so its search state starts empty.
  return <AnimatePresence>{open && <PaletteDialog onClose={onClose} />}</AnimatePresence>;
}

function PaletteDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ q: string; hits: Hit[] }>({ q: "", hits: [] });
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const t = setTimeout(() => input.current?.focus(), 30);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) return;
    const t = setTimeout(async () => {
      try {
        const r = await api<{ customers: { customer_id: string; probability: number }[]; datasets: { id: number; name: string }[]; models: { id: number; label: string; status: string }[] }>("/search", { query: { q: term } });
        setFound({
          q: term,
          hits: [
            ...r.customers.map((c) => ({ id: `c${c.customer_id}`, group: "Customers", label: c.customer_id, hint: `${pct(c.probability)} churn probability`, href: `/app/customers?customer=${encodeURIComponent(c.customer_id)}` })),
            ...r.datasets.map((d) => ({ id: `d${d.id}`, group: "Datasets", label: d.name, href: `/app/data?dataset=${d.id}` })),
            ...r.models.map((m) => ({ id: `m${m.id}`, group: "Models", label: m.label, hint: m.status, href: `/app/models?model=${m.id}` })),
          ],
        });
      } catch {
        setFound({ q: term, hits: [] });
      }
    }, 160);
    return () => clearTimeout(t);
  }, [q]);
  const remote = useMemo(() => (found.q === q.trim() ? found.hits : []), [found, q]);

  const hits = useMemo<Hit[]>(() => {
    const ql = q.toLowerCase();
    const pages = NAV.filter((n) => !ql || n.label.toLowerCase().includes(ql)).map((n) => ({ id: n.href, group: "Pages", label: n.label, hint: n.index, href: n.href }));
    const actions: Hit[] = [
      { id: "a-upload", group: "Actions", label: "Upload a dataset", href: "/app/data?upload=1" },
      { id: "a-train", group: "Actions", label: "Train models", href: "/app/models?train=1" },
      { id: "a-export", group: "Actions", label: "Export customers", href: "/app/customers" },
    ].filter((a) => !ql || a.label.toLowerCase().includes(ql));
    return [...pages, ...actions, ...remote];
  }, [q, remote]);

  const go = (h: Hit | undefined) => {
    if (!h) return;
    onClose();
    router.push(h.href);
  };

  return (
    <>
      {(
        <div className="fixed inset-0 z-[60] flex items-start justify-center px-4 pt-[12vh]">
          <motion.div className="absolute inset-0 bg-slate/35" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Command palette"
            initial={{ opacity: 0, y: -8, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.985 }}
            transition={{ duration: 0.2, ease: EASE }}
            className="relative w-full max-w-xl border border-rule-strong bg-paper shadow-[0_30px_80px_-30px_rgba(32,35,31,0.55)]"
          >
            <div className="flex items-center gap-3 border-b border-rule px-4">
              <Search className="size-4 text-muted" />
              <input
                ref={input}
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setSel(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") onClose();
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setSel((s) => Math.min(s + 1, hits.length - 1));
                  }
                  if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setSel((s) => Math.max(s - 1, 0));
                  }
                  if (e.key === "Enter") go(hits[sel]);
                }}
                placeholder="Search pages, customers, datasets, models…"
                aria-label="Search"
                className="h-12 flex-1 bg-transparent text-[14px] outline-none placeholder:text-muted"
              />
            </div>
            <ul className="scroll-quiet max-h-[50vh] overflow-y-auto py-1.5" role="listbox">
              {hits.length === 0 && <li className="px-4 py-6 text-[13px] text-muted">No matches.</li>}
              {hits.map((h, i) => (
                <li key={h.id} role="option" aria-selected={i === sel}>
                  {(i === 0 || hits[i - 1].group !== h.group) && <div className="num px-4 pb-1 pt-2.5 text-[10px] uppercase tracking-[0.14em] text-muted">{h.group}</div>}
                  <button onMouseEnter={() => setSel(i)} onClick={() => go(h)} className={clsx("flex w-full items-center justify-between px-4 py-2 text-left text-[13.5px]", i === sel ? "bg-paper-2 text-ink" : "text-ink-2")}>
                    <span>{h.label}</span>
                    <span className="flex items-center gap-2">
                      {h.hint && <span className="num text-[11px] text-muted">{h.hint}</span>}
                      {i === sel && <CornerDownLeft className="size-3.5 text-muted" />}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </motion.div>
        </div>
      )}
    </>
  );
}
