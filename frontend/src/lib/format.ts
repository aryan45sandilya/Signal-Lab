import type { Risk, Thresholds } from "./types";

const nf0 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
// ------------------------------------------------------------------ currency
// The workspace currency only labels amounts; values are shown exactly as stored in the data.
export const CURRENCY_NAMES: Record<string, string> = {
  USD: "US dollar", EUR: "Euro", GBP: "British pound", INR: "Indian rupee", JPY: "Japanese yen", CNY: "Chinese yuan",
  CAD: "Canadian dollar", AUD: "Australian dollar", SGD: "Singapore dollar", AED: "UAE dirham", CHF: "Swiss franc",
  BRL: "Brazilian real", ZAR: "South African rand",
};
// Indian rupee amounts use Indian digit grouping (1,23,456) and lakh/crore abbreviations.
const localeFor = (c: string) => (c === "INR" ? "en-IN" : "en-US");

function buildFormatters(c: string) {
  const zeroDecimals = c === "JPY";
  return {
    whole: new Intl.NumberFormat(localeFor(c), { style: "currency", currency: c, maximumFractionDigits: 0 }),
    cents: new Intl.NumberFormat(localeFor(c), { style: "currency", currency: c, minimumFractionDigits: zeroDecimals ? 0 : 2, maximumFractionDigits: zeroDecimals ? 0 : 2 }),
    compact: new Intl.NumberFormat(localeFor(c), { style: "currency", currency: c, notation: "compact", maximumFractionDigits: 1 }),
    symbol: new Intl.NumberFormat(localeFor(c), { style: "currency", currency: c }).formatToParts(0).find((p) => p.type === "currency")?.value ?? c,
  };
}
let current = "USD";
let fmt = buildFormatters(current);

/** Called by the workspace provider whenever the workspace currency is known or changes. */
export function setCurrency(code: string | undefined | null) {
  const next = code && /^[A-Z]{3}$/.test(code) ? code : "USD";
  if (next === current) return;
  current = next;
  fmt = buildFormatters(next);
}
export const currencyCode = () => current;
export const currencySymbol = () => fmt.symbol;

export const int = (v: number | null | undefined) => (v == null ? "—" : nf0.format(v));
export const dec = (v: number | null | undefined, d = 3) => (v == null || Number.isNaN(v) ? "—" : v.toFixed(d));
export const pct = (v: number | null | undefined, d = 1) => (v == null || Number.isNaN(v) ? "—" : `${(v * 100).toFixed(d)}%`);
export const money = (v: number | null | undefined, cents = false) => (v == null ? "—" : (cents ? fmt.cents : fmt.whole).format(v));
export const compactMoney = (v: number | null | undefined) => {
  if (v == null) return "—";
  return Math.abs(v) >= 1e4 ? fmt.compact.format(v) : fmt.whole.format(v);
};
export const signed = (v: number, d = 3) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(d)}`;
export const secs = (v: number | null | undefined) => (v == null ? "—" : v < 60 ? `${v.toFixed(1)}s` : `${Math.floor(v / 60)}m ${Math.round(v % 60)}s`);

export function dateTime(iso: string | null | undefined) {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
export function relTime(iso: string | null | undefined) {
  if (!iso) return "—";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

export const RISK_LABEL: Record<Risk, string> = { low: "Low", medium: "Medium", high: "High", critical: "Critical" };
export const RISK_COLOR: Record<Risk, string> = {
  low: "var(--color-risk-low)",
  medium: "var(--color-risk-medium)",
  high: "var(--color-risk-high)",
  critical: "var(--color-risk-critical)",
};
export const RISKS: Risk[] = ["low", "medium", "high", "critical"];

export function riskOf(p: number, t: Thresholds): Risk {
  if (p >= t.critical) return "critical";
  if (p >= t.high) return "high";
  if (p >= t.medium) return "medium";
  return "low";
}
export function riskRange(r: Risk, t: Thresholds) {
  const ranges: Record<Risk, [number, number]> = { low: [0, t.medium], medium: [t.medium, t.high], high: [t.high, t.critical], critical: [t.critical, 1] };
  const [a, b] = ranges[r];
  return `${Math.round(a * 100)}–${Math.round(b * 100)}%`;
}

export const ALGO_LABEL: Record<string, string> = {
  logistic_regression: "Logistic Regression",
  random_forest: "Random Forest",
  xgboost: "XGBoost",
};
export const ALGO_SHORT: Record<string, string> = { logistic_regression: "LR", random_forest: "RF", xgboost: "XGB" };

export const humanize = (s: string) => s.replace(/_/g, " ");
