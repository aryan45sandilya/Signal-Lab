"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { ApiError } from "@/lib/api";
import { setCurrency } from "@/lib/format";
import { useApi } from "@/lib/use-api";
import type { Dataset, WorkspaceInfo } from "@/lib/types";

interface Ctx {
  info?: WorkspaceInfo;
  error?: ApiError;
  loading: boolean;
  reload: () => void;
  datasetId: number | null;
  dataset: Dataset | null;
  setDatasetId: (id: number | null) => void;
}

const WorkspaceCtx = createContext<Ctx | null>(null);
const KEY = "signallab.dataset";

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { data, error, loading, reload } = useApi<WorkspaceInfo>("/workspace", { pollMs: 8000 });
  // Formatters are module-level; update them before any child formats an amount.
  setCurrency(data?.workspace.currency);
  const [datasetId, setId] = useState<number | null>(() => {
    if (typeof window === "undefined") return null;
    try {
      const v = window.localStorage.getItem(KEY);
      return v ? Number(v) : null;
    } catch {
      return null; // storage unavailable
    }
  });

  const setDatasetId = useCallback((id: number | null) => {
    setId(id);
    try {
      if (id) window.localStorage.setItem(KEY, String(id));
      else window.localStorage.removeItem(KEY);
    } catch {
      /* ignore */
    }
  }, []);

  const dataset = useMemo(() => {
    const list = data?.datasets ?? [];
    return list.find((d) => d.id === datasetId) ?? list[0] ?? null;
  }, [data, datasetId]);

  const value = useMemo<Ctx>(
    () => ({ info: data, error, loading, reload, datasetId: dataset?.id ?? null, dataset, setDatasetId }),
    [data, error, loading, reload, dataset, setDatasetId],
  );
  return <WorkspaceCtx.Provider value={value}>{children}</WorkspaceCtx.Provider>;
}

export function useWorkspace() {
  const c = useContext(WorkspaceCtx);
  if (!c) throw new Error("useWorkspace outside WorkspaceProvider");
  return c;
}
