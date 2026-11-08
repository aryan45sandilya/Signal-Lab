"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, type Query } from "./api";

type Opts = { query?: Query; pollMs?: number | false; enabled?: boolean; keepPrevious?: boolean };

const listeners = new Set<() => void>();
/** Ask every mounted useApi hook to refetch (after a mutation). */
export function invalidateAll() {
  listeners.forEach((l) => l());
}

interface State<T> {
  key: string | null;
  data?: T;
  error?: ApiError;
}

/**
 * Minimal data hook: fetch on key change, optional polling, global invalidation.
 * State is only written from async callbacks, never synchronously during an effect.
 */
export function useApi<T>(path: string | null, opts: Opts = {}) {
  const { query, pollMs = false, enabled = true, keepPrevious = false } = opts;
  const queryJson = JSON.stringify(query ?? {});
  const key = path && enabled ? `${path}|${queryJson}` : null;
  const [state, setState] = useState<State<T>>({ key: null });
  const seq = useRef(0);

  const load = useCallback(async () => {
    if (!key || !path) return;
    const id = ++seq.current;
    try {
      const d = await api<T>(path, { query: JSON.parse(queryJson) as Query });
      if (id === seq.current) setState({ key, data: d });
    } catch (e) {
      const err = e instanceof ApiError ? e : new ApiError(String(e), 500, "unknown");
      if (id === seq.current) setState((s) => ({ key, data: s.key === key ? s.data : undefined, error: err }));
    }
  }, [key, path, queryJson]);

  useEffect(() => {
    // load() only sets state after its awaited fetch resolves; the rule cannot see through the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  useEffect(() => {
    listeners.add(load);
    return () => {
      listeners.delete(load);
    };
  }, [load]);

  useEffect(() => {
    if (!pollMs || !key) return;
    const t = setInterval(load, pollMs);
    return () => clearInterval(t);
  }, [pollMs, load, key]);

  const current = state.key === key;
  const data = current || keepPrevious ? state.data : undefined;
  const error = current ? state.error : undefined;
  return {
    data,
    error,
    loading: Boolean(key) && data === undefined && !error,
    refreshing: Boolean(key) && !current,
    reload: load,
  };
}
