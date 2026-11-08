"use client";

import clsx from "clsx";
import { AnimatePresence, motion } from "motion/react";
import { AlertTriangle, Loader2, RefreshCw, X } from "lucide-react";
import Link from "next/link";
import { forwardRef, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import type { ApiError } from "@/lib/api";
import { RISK_COLOR, RISK_LABEL } from "@/lib/format";
import type { Risk } from "@/lib/types";

export const EASE = [0.25, 1, 0.5, 1] as const;

// ------------------------------------------------------------------ buttons
type Variant = "primary" | "secondary" | "ghost" | "danger" | "inverse";
type Size = "sm" | "md";
const variants: Record<Variant, string> = {
  primary: "bg-ink text-paper hover:bg-slate-3 active:bg-slate border border-ink",
  secondary: "bg-transparent text-ink border border-rule-strong hover:border-ink hover:bg-paper-2/60 active:bg-paper-2",
  ghost: "bg-transparent text-ink-2 hover:text-ink hover:bg-paper-2 border border-transparent",
  danger: "bg-transparent text-terra-deep border border-terra/40 hover:bg-terra/8 hover:border-terra",
  inverse: "bg-slate-ink text-slate border border-slate-ink hover:bg-white",
};
const sizes: Record<Size, string> = { sm: "h-8 px-3 text-[13px] gap-1.5", md: "h-10 px-4 text-sm gap-2" };

export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size; loading?: boolean; icon?: ReactNode }>(
  function Button({ variant = "secondary", size = "md", loading, icon, className, children, disabled, ...rest }, ref) {
    return (
      <button
        ref={ref}
        disabled={disabled || loading}
        className={clsx(
          "inline-flex select-none items-center justify-center rounded-xs font-medium tracking-[-0.005em] transition-[background-color,border-color,color,transform] duration-200 ease-out active:translate-y-px disabled:pointer-events-none disabled:opacity-45",
          variants[variant],
          sizes[size],
          className,
        )}
        {...rest}
      >
        {loading ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : icon}
        {children}
      </button>
    );
  },
);

export function LinkButton({ href, variant = "secondary", size = "md", className, children, icon }: { href: string; variant?: Variant; size?: Size; className?: string; children: ReactNode; icon?: ReactNode }) {
  return (
    <Link href={href} className={clsx("inline-flex items-center justify-center rounded-xs font-medium transition-colors duration-200", variants[variant], sizes[size], className)}>
      {children}
      {icon}
    </Link>
  );
}

// ------------------------------------------------------------------ text & layout
export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={clsx("num text-[11px] uppercase tracking-[0.14em] text-muted", className)}>{children}</div>;
}

export function PageHeader({ index, title, description, meta, actions }: { index: string; title: ReactNode; description: ReactNode; meta?: { label: string; value: ReactNode }[]; actions?: ReactNode }) {
  return (
    <header className="border-b border-rule pb-7">
      <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, ease: EASE }} className="flex items-center gap-3">
        <span className="num text-[11px] tracking-[0.14em] text-terra">{index}</span>
        <span className="h-px w-8 bg-rule-strong" />
      </motion.div>
      <div className="mt-3 flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-3xl">
          <motion.h1 initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, delay: 0.05, ease: EASE }} className="font-display text-[42px] leading-[1.02] tracking-[-0.015em] text-ink sm:text-[54px]">
            {title}
          </motion.h1>
          <motion.p initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, delay: 0.12, ease: EASE }} className="mt-3 max-w-2xl text-[15px] leading-relaxed text-ink-2">
            {description}
          </motion.p>
        </div>
        {actions && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.4, delay: 0.2 }} className="flex flex-wrap gap-2">
            {actions}
          </motion.div>
        )}
      </div>
      {meta && meta.length > 0 && (
        <motion.dl initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.4, delay: 0.22 }} className="mt-6 flex flex-wrap gap-x-8 gap-y-2">
          {meta.map((m) => (
            <div key={m.label} className="flex items-baseline gap-2">
              <dt className="text-[11px] uppercase tracking-[0.12em] text-muted">{m.label}</dt>
              <dd className="num text-[13px] text-ink">{m.value}</dd>
            </div>
          ))}
        </motion.dl>
      )}
    </header>
  );
}

export function Section({ title, kicker, description, aside, children, className, id }: { title: ReactNode; kicker?: string; description?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={clsx("border-b border-rule py-9 last:border-b-0", className)}>
      <div className="mb-6 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div className="max-w-2xl">
          {kicker && <Eyebrow className="mb-2">{kicker}</Eyebrow>}
          <h2 className="font-display text-[28px] leading-tight tracking-[-0.01em] text-ink">{title}</h2>
          {description && <p className="mt-1.5 text-sm leading-relaxed text-muted">{description}</p>}
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function Figure({ label, value, sub, tone, className }: { label: string; value: ReactNode; sub?: ReactNode; tone?: "terra" | "ink"; className?: string }) {
  return (
    <div className={clsx("min-w-0", className)}>
      <div className="text-[11px] uppercase tracking-[0.12em] text-muted">{label}</div>
      <div className={clsx("num mt-1.5 text-[26px] font-medium leading-none tracking-[-0.03em]", tone === "terra" ? "text-terra" : "text-ink")}>{value}</div>
      {sub && <div className="mt-1.5 text-[12px] leading-snug text-muted">{sub}</div>}
    </div>
  );
}

// ------------------------------------------------------------------ status
export function RiskBadge({ risk, compact }: { risk: Risk; compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-ink-2">
      <span className="inline-block size-2 rounded-[1px]" style={{ background: RISK_COLOR[risk] }} aria-hidden />
      {!compact && RISK_LABEL[risk]}
      {compact && <span className="sr-only">{RISK_LABEL[risk]}</span>}
    </span>
  );
}

export function ProbabilityBar({ value, risk }: { value: number; risk: Risk }) {
  return (
    <div className="flex items-center gap-2.5">
      <span className="num w-12 text-right text-[13px] text-ink">{(value * 100).toFixed(1)}%</span>
      <span className="relative h-1.5 w-20 bg-paper-3" aria-hidden>
        <motion.span className="absolute inset-y-0 left-0" style={{ background: RISK_COLOR[risk] }} initial={{ width: 0 }} animate={{ width: `${value * 100}%` }} transition={{ duration: 0.5, ease: EASE }} />
      </span>
    </div>
  );
}

const statusTone: Record<string, string> = {
  completed: "text-sage-deep",
  running: "text-ochre-deep",
  queued: "text-muted",
  failed: "text-terra-deep",
  cancelled: "text-muted",
  partial: "text-ochre-deep",
};
export function StatusDot({ status, label }: { status: string; label?: string }) {
  return (
    <span className={clsx("inline-flex items-center gap-1.5 text-[12px] font-medium capitalize", statusTone[status] ?? "text-muted")}>
      <span className="relative flex size-2">
        {status === "running" && <span className="absolute inline-flex size-full animate-ping rounded-full bg-ochre opacity-60" />}
        <span className="relative inline-flex size-2 rounded-full bg-current" />
      </span>
      {label ?? status}
    </span>
  );
}

export function Tag({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "terra" | "sage" | "ochre" | "dark" }) {
  const t = {
    neutral: "border-rule-strong text-ink-2",
    terra: "border-terra/40 text-terra-deep bg-terra/6",
    sage: "border-sage/40 text-sage-deep bg-sage/8",
    ochre: "border-ochre/60 text-ochre-deep bg-ochre/10",
    dark: "border-slate bg-slate text-slate-ink",
  }[tone];
  return <span className={clsx("inline-flex h-5 items-center whitespace-nowrap rounded-xs border px-1.5 text-[11px] font-medium leading-none", t)}>{children}</span>;
}

// ------------------------------------------------------------------ states
export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx("skeleton rounded-xs", className)} aria-hidden />;
}

export function EmptyState({ title, body, action, icon }: { title: string; body: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, ease: EASE }} className="ledger grain flex flex-col items-start gap-3 border border-dashed border-rule-strong px-6 py-10 sm:px-10">
      {icon && <div className="text-terra">{icon}</div>}
      <h3 className="font-display text-[26px] leading-tight text-ink">{title}</h3>
      <p className="max-w-lg text-sm leading-relaxed text-ink-2">{body}</p>
      {action && <div className="mt-2 flex flex-wrap gap-2">{action}</div>}
    </motion.div>
  );
}

export function ErrorState({ error, onRetry, compact }: { error: ApiError | Error; onRetry?: () => void; compact?: boolean }) {
  const unavailable = "isUnavailable" in error && (error as ApiError).isUnavailable;
  return (
    <div role="alert" className={clsx("flex items-start gap-3 border-l-2 border-terra bg-terra/5", compact ? "px-3 py-2.5" : "px-5 py-4")}>
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-terra" aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold text-ink">{unavailable ? "Backend unavailable" : "Something went wrong"}</div>
        <div className="mt-0.5 text-[13px] leading-relaxed text-ink-2">{error.message}</div>
        {unavailable && <div className="num mt-1 text-[12px] text-muted">Start it with: uvicorn app.main:app --port 8010</div>}
      </div>
      {onRetry && (
        <Button size="sm" variant="ghost" onClick={onRetry} icon={<RefreshCw className="size-3.5" />}>
          Retry
        </Button>
      )}
    </div>
  );
}

export function Notice({ children, tone = "neutral", title }: { children: ReactNode; tone?: "neutral" | "terra" | "ochre"; title?: string }) {
  const t = { neutral: "border-rule-strong bg-paper-2/50", terra: "border-terra bg-terra/5", ochre: "border-ochre bg-ochre/10" }[tone];
  return (
    <div className={clsx("border-l-2 px-4 py-3 text-[13px] leading-relaxed text-ink-2", t)}>
      {title && <div className="mb-0.5 font-semibold text-ink">{title}</div>}
      {children}
    </div>
  );
}

// ------------------------------------------------------------------ form controls
export function Field({ label, hint, children, htmlFor }: { label: string; hint?: ReactNode; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-[12px] font-semibold text-ink-2">
        {label}
      </label>
      {children}
      {hint && <div className="text-[11.5px] leading-snug text-muted">{hint}</div>}
    </div>
  );
}

export const inputCls =
  "h-9 w-full rounded-xs border border-rule-strong bg-paper px-2.5 text-[13px] text-ink outline-none transition-colors placeholder:text-muted/70 hover:border-ink-2 focus:border-ink focus-visible:outline-none focus:ring-2 focus:ring-terra/25";

export function Select({ value, onChange, options, id, className, ariaLabel }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; id?: string; className?: string; ariaLabel?: string }) {
  return (
    <select id={id} aria-label={ariaLabel} value={value} onChange={(e) => onChange(e.target.value)} className={clsx(inputCls, "cursor-pointer appearance-none bg-[length:10px] bg-[right_10px_center] bg-no-repeat pr-7", className)} style={{ backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 6'%3E%3Cpath d='M1 1l4 4 4-4' fill='none' stroke='%235C5C5A' stroke-width='1.5'/%3E%3C/svg%3E\")" }}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function Toggle({ checked, onChange, label, description }: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: string }) {
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <button id={id} type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className={clsx("relative mt-0.5 h-[18px] w-8 shrink-0 rounded-full border transition-colors duration-200", checked ? "border-ink bg-ink" : "border-rule-strong bg-paper-2")}>
        <motion.span className={clsx("absolute top-[2px] size-3 rounded-full", checked ? "bg-paper" : "bg-muted")} animate={{ left: checked ? 16 : 2 }} transition={{ duration: 0.2, ease: EASE }} />
      </button>
      <label htmlFor={id} className="cursor-pointer">
        <div className="text-[13px] font-medium text-ink">{label}</div>
        {description && <div className="text-[11.5px] leading-snug text-muted">{description}</div>}
      </label>
    </div>
  );
}

export function Segmented<T extends string>({ value, onChange, options, layoutId, size = "md" }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[]; layoutId: string; size?: "sm" | "md" }) {
  return (
    <div role="tablist" className="inline-flex border border-rule-strong bg-paper p-0.5">
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button key={o.value} role="tab" aria-selected={active} onClick={() => onChange(o.value)} className={clsx("relative px-3 font-medium transition-colors duration-200", size === "sm" ? "h-7 text-[12px]" : "h-8 text-[13px]", active ? "text-paper" : "text-ink-2 hover:text-ink")}>
            {active && <motion.span layoutId={layoutId} className="absolute inset-0 bg-ink" transition={{ duration: 0.28, ease: EASE }} />}
            <span className="relative">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function Tabs<T extends string>({ value, onChange, tabs, layoutId }: { value: T; onChange: (v: T) => void; tabs: { value: T; label: string; count?: number }[]; layoutId: string }) {
  return (
    <div role="tablist" className="scroll-quiet flex gap-6 overflow-x-auto border-b border-rule">
      {tabs.map((t) => {
        const active = t.value === value;
        return (
          <button key={t.value} role="tab" aria-selected={active} onClick={() => onChange(t.value)} className={clsx("relative shrink-0 pb-3 pt-1 text-[13.5px] font-medium transition-colors", active ? "text-ink" : "text-muted hover:text-ink")}>
            {t.label}
            {t.count != null && <span className="num ml-1.5 text-[11px] text-muted">{t.count}</span>}
            {active && <motion.span layoutId={layoutId} className="absolute inset-x-0 -bottom-px h-[2px] bg-terra" transition={{ duration: 0.3, ease: EASE }} />}
          </button>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------------ overlays
export function Drawer({ open, onClose, title, children, width = 640 }: { open: boolean; onClose: () => void; title: string; children: ReactNode; width?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    ref.current?.focus();
    return () => {
      window.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50">
          <motion.div className="absolute inset-0 bg-slate/30" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} onClick={onClose} />
          <motion.div
            ref={ref}
            role="dialog"
            aria-modal="true"
            aria-label={title}
            tabIndex={-1}
            className="scroll-quiet absolute inset-y-0 right-0 flex w-full flex-col overflow-y-auto border-l border-rule-strong bg-paper shadow-[-24px_0_60px_-30px_rgba(32,35,31,0.35)] outline-none"
            style={{ maxWidth: width }}
            initial={{ x: 40, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 40, opacity: 0 }}
            transition={{ duration: 0.3, ease: EASE }}
          >
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-rule bg-paper/95 px-6 py-3 backdrop-blur">
              <Eyebrow>{title}</Eyebrow>
              <button onClick={onClose} className="rounded-xs p-1.5 text-muted hover:bg-paper-2 hover:text-ink" aria-label="Close panel">
                <X className="size-4" />
              </button>
            </div>
            {children}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

export function Popover({ trigger, children, align = "right", label }: { trigger: (open: boolean) => ReactNode; children: (close: () => void) => ReactNode; align?: "left" | "right"; label: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDoc);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button aria-haspopup="dialog" aria-expanded={open} aria-label={label} onClick={() => setOpen((o) => !o)} className="block">
        {trigger(open)}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            role="dialog"
            initial={{ opacity: 0, y: -4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: 0.18, ease: EASE }}
            className={clsx("absolute top-full z-40 mt-2 min-w-64 origin-top border border-rule-strong bg-paper shadow-[0_18px_50px_-20px_rgba(32,35,31,0.4)]", align === "right" ? "right-0" : "left-0")}
          >
            {children(() => setOpen(false))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function KeyHint({ children }: { children: ReactNode }) {
  return <kbd className="num inline-flex h-5 min-w-5 items-center justify-center rounded-xs border border-rule-strong bg-paper px-1 text-[10.5px] text-muted">{children}</kbd>;
}
