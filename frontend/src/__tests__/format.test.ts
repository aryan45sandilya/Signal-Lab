import { describe, expect, it } from "vitest";
import { compactMoney, currencySymbol, money, pct, riskOf, riskRange, setCurrency, signed } from "@/lib/format";

const t = { medium: 0.3, high: 0.6, critical: 0.8 };

describe("risk classification", () => {
  it("uses configurable thresholds with inclusive lower bounds", () => {
    expect(riskOf(0.29, t)).toBe("low");
    expect(riskOf(0.3, t)).toBe("medium");
    expect(riskOf(0.6, t)).toBe("high");
    expect(riskOf(0.95, t)).toBe("critical");
    expect(riskOf(0.5, { medium: 0.2, high: 0.4, critical: 0.9 })).toBe("high");
  });
  it("describes ranges", () => {
    expect(riskRange("medium", t)).toBe("30–60%");
    expect(riskRange("critical", t)).toBe("80–100%");
  });
});

describe("formatting", () => {
  it("formats percentages, signs and money", () => {
    expect(pct(0.2654)).toBe("26.5%");
    expect(pct(null)).toBe("—");
    expect(signed(-0.1234)).toBe("−0.123");
    expect(compactMoney(201093)).toBe("$201.1K");
    expect(compactMoney(2_500_000)).toBe("$2.5M");
    expect(compactMoney(950)).toBe("$950");
  });
});

describe("workspace currency", () => {
  it("relabels amounts without converting them", () => {
    setCurrency("INR");
    expect(currencySymbol()).toBe("₹");
    expect(money(456116)).toBe("₹4,56,116");
    expect(compactMoney(139300)).toBe("₹1.4L");
    setCurrency("EUR");
    expect(money(99.75, true)).toBe("€99.75");
    setCurrency("not-a-code");
    expect(currencySymbol()).toBe("$");
  });
});
