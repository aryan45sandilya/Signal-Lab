import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, buildQuery } from "@/lib/api";

afterEach(() => vi.restoreAllMocks());

describe("buildQuery", () => {
  it("repeats array params and drops empty values", () => {
    expect(buildQuery({ risk: ["high", "critical"], page: 2, search: "", x: undefined })).toBe("?risk=high&risk=critical&page=2");
  });
});

describe("api()", () => {
  it("maps backend error envelopes to ApiError", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ error: { code: "no_predictions", message: "No predictions yet." } }), { status: 404 }));
    await expect(api("/customers")).rejects.toMatchObject({ status: 404, code: "no_predictions", message: "No predictions yet." });
  });
  it("sends the CSRF header on mutations only, same-origin", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("{}", { status: 200 }));
    await api("/workspace");
    await api("/workspace/currency", { method: "PUT", body: JSON.stringify({ currency: "EUR" }) });
    const [getUrl, getInit] = spy.mock.calls[0] as [string, RequestInit];
    const [, putInit] = spy.mock.calls[1] as [string, RequestInit];
    expect(getUrl).toBe("/api/v1/workspace");
    expect((getInit.headers as Record<string, string>)["X-SignalLab-Request"]).toBeUndefined();
    expect((putInit.headers as Record<string, string>)["X-SignalLab-Request"]).toBe("1");
    expect(putInit.credentials).toBe("same-origin");
  });
  it("reports an unreachable backend distinctly", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
    const err = await api("/health").catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).isUnavailable).toBe(true);
  });
});
