"use client";

import { Play, Sparkle } from "lucide-react";
import { useState } from "react";
import { api, ApiError, post } from "@/lib/api";
import { int } from "@/lib/format";
import { invalidateAll } from "@/lib/use-api";
import type { Dataset, PredictionBatch } from "@/lib/types";
import { useWorkspace } from "@/components/shell/workspace-context";
import { Button, ErrorState } from "./primitives";

/** Creates a prediction batch and follows its real job status until it finishes. */
export function GeneratePredictions({ datasetId, modelId, label = "Generate predictions", variant = "primary" }: { datasetId: number | null; modelId?: number; label?: string; variant?: "primary" | "secondary" }) {
  const [state, setState] = useState<"idle" | "running">("idle");
  const [error, setError] = useState<ApiError | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const { reload } = useWorkspace();
  const run = async () => {
    if (!datasetId) return;
    setError(null);
    setState("running");
    try {
      let b = await post<PredictionBatch>("/predictions", { dataset_id: datasetId, model_version_id: modelId });
      setStatus(b.status);
      while (b.status === "queued" || b.status === "running") {
        await new Promise((r) => setTimeout(r, 900));
        b = await api<PredictionBatch>(`/predictions/${b.id}`);
        setStatus(b.status);
      }
      if (b.status === "failed") throw new ApiError(b.error ?? "Prediction batch failed", 500, "batch_failed");
      setStatus(`Scored ${int(b.n_rows)} customers`);
      reload();
      invalidateAll();
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(String(e), 500, "unknown"));
    } finally {
      setState("idle");
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <Button variant={variant} onClick={run} loading={state === "running"} disabled={!datasetId} icon={<Play className="size-3.5" />}>
          {state === "running" ? `Scoring · ${status ?? "queued"}` : label}
        </Button>
        {state === "idle" && status && !error && <span className="num text-[12px] text-sage-deep">{status}</span>}
      </div>
      {error && <ErrorState error={error} compact />}
    </div>
  );
}

export function LoadSample({ onLoaded }: { onLoaded?: (d: Dataset) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const { reload, setDatasetId } = useWorkspace();
  return (
    <div className="flex flex-col gap-2">
      <Button
        variant="secondary"
        loading={busy}
        icon={<Sparkle className="size-3.5" />}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            const d = await post<Dataset>("/datasets/sample");
            setDatasetId(d.id);
            reload();
            invalidateAll();
            onLoaded?.(d);
          } catch (e) {
            setError(e as ApiError);
          } finally {
            setBusy(false);
          }
        }}
      >
        Load IBM Telco sample
      </Button>
      {error && <ErrorState error={error} compact />}
    </div>
  );
}
