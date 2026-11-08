"use client";

import { LogOut, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button, Drawer, ErrorState, Field, inputCls, Notice, Popover } from "@/components/ui/primitives";
import { ApiError, post } from "@/lib/api";
import { useWorkspace } from "./workspace-context";

export function UserMenu() {
  const { info } = useWorkspace();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const initials = info?.user.display_name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase() ?? "··";

  const signOut = async () => {
    setSigningOut(true);
    try {
      await post("/auth/logout");
    } finally {
      // Full reload on purpose: it discards every cached response from the previous session.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/login");
    }
  };

  return (
    <>
      <Popover
        label="Account menu"
        trigger={() => <span className="flex size-8 items-center justify-center rounded-full bg-slate text-[11px] font-semibold text-slate-ink">{initials}</span>}
      >
        {(close) => (
          <div className="w-64">
            <div className="border-b border-rule px-4 py-3">
              <div className="truncate text-[13px] font-semibold text-ink">{info?.user.display_name}</div>
              <div className="truncate text-[12px] text-muted">{info?.user.email}</div>
            </div>
            <button onClick={signOut} disabled={signingOut} className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-[13px] text-ink hover:bg-paper-2 disabled:opacity-50">
              <LogOut className="size-4" /> {signingOut ? "Signing out…" : "Sign out"}
            </button>
            <button onClick={() => { close(); setConfirmOpen(true); }} className="flex w-full items-center gap-2.5 border-t border-rule px-4 py-2.5 text-left text-[13px] text-terra-deep hover:bg-terra/5">
              <Trash2 className="size-4" /> Delete account…
            </button>
          </div>
        )}
      </Popover>
      <Drawer open={confirmOpen} onClose={() => setConfirmOpen(false)} title="Delete account" width={480}>
        {confirmOpen && <DeleteAccount email={info?.user.email ?? ""} />}
      </Drawer>
    </>
  );
}

function DeleteAccount({ email }: { email: string }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  return (
    <form
      className="flex flex-col gap-5 p-6"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await post("/auth/delete-account", { password });
          // Full reload on purpose: it discards every cached response from the previous session.
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination
          window.location.assign("/");
        } catch (err) {
          setError(err as ApiError);
          setBusy(false);
        }
      }}
    >
      <h2 className="font-display text-[26px] leading-tight">Delete your account?</h2>
      <Notice tone="terra">
        This permanently deletes <strong>{email}</strong>, every dataset you uploaded, all trained models, predictions and explanations. It cannot be undone.
      </Notice>
      <Field label="Confirm with your password" htmlFor="del-pw">
        <input id="del-pw" type="password" autoComplete="current-password" className={inputCls} value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      {error && <ErrorState error={error} compact />}
      <Button type="submit" variant="danger" loading={busy} disabled={!password} icon={<Trash2 className="size-3.5" />}>
        Permanently delete account
      </Button>
    </form>
  );
}
