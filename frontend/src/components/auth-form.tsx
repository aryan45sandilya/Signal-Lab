"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { motion } from "motion/react";
import { ArrowRight, Eye, EyeOff } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { RiskSpectrum } from "@/components/charts/risk-spectrum";
import { Logo } from "@/components/shell/app-shell";
import { Button, EASE, ErrorState, Eyebrow, Field, inputCls } from "@/components/ui/primitives";
import snapshot from "@/data/landing-snapshot.json";
import { ApiError, post } from "@/lib/api";

const email = z.string().trim().min(1, "Enter your email").email("Enter a valid email address");
const signInSchema = z.object({ email, password: z.string().min(1, "Enter your password") });
const signUpSchema = z.object({
  display_name: z.string().trim().max(120).optional(),
  email,
  password: z.string().min(10, "Use at least 10 characters").max(256),
});
type Values = { email: string; password: string; display_name?: string };

/** Only allow same-site relative redirects after sign-in. */
function safeNext(next: string | null) {
  return next && next.startsWith("/app") && !next.startsWith("//") ? next : "/app";
}

export function AuthForm({ mode }: { mode: "signin" | "signup" }) {
  const router = useRouter();
  const params = useSearchParams();
  const [error, setError] = useState<ApiError | null>(null);
  const [show, setShow] = useState(false);
  const signup = mode === "signup";
  const { register, handleSubmit, formState } = useForm<Values>({ resolver: zodResolver(signup ? signUpSchema : signInSchema) });

  const onSubmit = async (v: Values) => {
    setError(null);
    try {
      await post(signup ? "/auth/signup" : "/auth/login", v);
      router.replace(safeNext(params.get("next")));
    } catch (e) {
      setError(e as ApiError);
    }
  };

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[1fr_minmax(26rem,34rem)]">
      <aside className="ledger-dark relative hidden flex-col justify-between bg-slate p-10 text-slate-ink lg:flex">
        <Link href="/" aria-label="SignalLab home"><Logo dark /></Link>
        <div className="max-w-xl">
          <Eyebrow className="text-slate-muted">Explainable churn intelligence</Eyebrow>
          <h2 className="mt-3 font-display text-[44px] leading-[1.02]">Know who is leaving. <em className="text-[#d98a6c]">Understand why.</em></h2>
          <div className="mt-10 border border-slate-3 bg-slate-2/60 p-6">
            <div className="mb-4 text-[12px] text-slate-muted">Predicted churn probability · held-out test customers</div>
            <RiskSpectrum histogram={snapshot.test_histogram.counts} thresholds={snapshot.thresholds} dark height={170} />
          </div>
        </div>
        <p className="text-[12px] text-slate-muted">Your data stays in your private workspace. Model attributions describe what a model learned, not causes.</p>
      </aside>

      <main className="flex min-h-dvh flex-col px-5 py-8 sm:px-10">
        <Link href="/" className="lg:hidden" aria-label="SignalLab home"><Logo /></Link>
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease: EASE }} className="m-auto w-full max-w-sm py-10">
          <h1 className="font-display text-[34px] leading-tight">{signup ? "Create your workspace" : "Welcome back"}</h1>
          <p className="mt-2 text-[14px] text-ink-2">
            {signup ? "Free to start. Load the sample dataset or upload your own customer CSV." : "Sign in to your SignalLab workspace."}
          </p>
          <form onSubmit={handleSubmit(onSubmit)} className="mt-8 flex flex-col gap-4" noValidate>
            {signup && (
              <Field label="Name" htmlFor="name" hint="Optional. Shown in your workspace.">
                <input id="name" autoComplete="name" className={inputCls} {...register("display_name")} />
              </Field>
            )}
            <Field label="Email" htmlFor="email">
              <input id="email" type="email" autoComplete="email" inputMode="email" className={inputCls} aria-invalid={Boolean(formState.errors.email)} {...register("email")} />
            </Field>
            {formState.errors.email && <span className="-mt-2 text-[12px] text-terra-deep">{formState.errors.email.message}</span>}
            <Field label="Password" htmlFor="password" hint={signup ? "At least 10 characters. A short phrase works well." : undefined}>
              <div className="relative">
                <input id="password" type={show ? "text" : "password"} autoComplete={signup ? "new-password" : "current-password"} className={`${inputCls} pr-10`} aria-invalid={Boolean(formState.errors.password)} {...register("password")} />
                <button type="button" onClick={() => setShow((s) => !s)} className="absolute inset-y-0 right-0 flex w-9 items-center justify-center text-muted hover:text-ink" aria-label={show ? "Hide password" : "Show password"}>
                  {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </Field>
            {formState.errors.password && <span className="-mt-2 text-[12px] text-terra-deep">{formState.errors.password.message}</span>}
            {error && <ErrorState error={error} compact />}
            <Button type="submit" variant="primary" loading={formState.isSubmitting} className="mt-2 w-full">
              {signup ? "Create account" : "Sign in"} <ArrowRight className="size-4" />
            </Button>
          </form>
          <p className="mt-6 text-[13px] text-muted">
            {signup ? "Already have an account? " : "New to SignalLab? "}
            <Link href={`${signup ? "/login" : "/signup"}${params.get("next") ? `?next=${encodeURIComponent(params.get("next")!)}` : ""}`} className="font-medium text-ink underline-offset-2 hover:underline">
              {signup ? "Sign in" : "Create an account"}
            </Link>
          </p>
        </motion.div>
      </main>
    </div>
  );
}
