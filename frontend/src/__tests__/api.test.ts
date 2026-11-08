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
  it("reports an unreachable backend distinctly", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
    const err = await api("/health").catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).isUnavailable).toBe(true);
  });
});
