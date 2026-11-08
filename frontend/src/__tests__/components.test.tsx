import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { ConfusionMatrix } from "@/components/charts/misc";
import { RiskSpectrum } from "@/components/charts/risk-spectrum";
import { Drawer, Segmented, Tabs, Toggle } from "@/components/ui/primitives";

describe("RiskSpectrum", () => {
  it("sums histogram bins into the configured risk bands", () => {
    // 10 bins over [0,1]: midpoints .05 … .95
    const hist = [10, 10, 10, 5, 5, 5, 2, 2, 1, 1];
    render(<RiskSpectrum histogram={hist} thresholds={{ medium: 0.3, high: 0.6, critical: 0.8 }} />);
    expect(screen.getByText("Low").nextSibling).toHaveTextContent("30");
    expect(screen.getByText("Medium").nextSibling).toHaveTextContent("15");
    expect(screen.getByText("High").nextSibling).toHaveTextContent("4");
    expect(screen.getByText("Critical").nextSibling).toHaveTextContent("2");
    expect(screen.getByRole("img")).toHaveAccessibleName(/51 customers/);
  });
});

describe("ConfusionMatrix", () => {
  it("renders all four cells with shares", () => {
    render(<ConfusionMatrix cm={{ tp: 10, fp: 5, tn: 80, fn: 5 }} threshold={0.5} />);
    expect(screen.getByText("True negative").parentElement).toHaveTextContent("80");
    expect(screen.getByText("Missed churner")).toBeInTheDocument();
    expect(screen.getByText(/n = 100/)).toBeInTheDocument();
  });
});

describe("interactive primitives", () => {
  it("Segmented and Tabs report selection", async () => {
    const onChange = vi.fn();
    render(<Segmented layoutId="s" value="a" onChange={onChange} options={[{ value: "a", label: "A" }, { value: "b", label: "B" }]} />);
    await userEvent.click(screen.getByRole("tab", { name: "B" }));
    expect(onChange).toHaveBeenCalledWith("b");

    function T() {
      const [v, setV] = useState<"x" | "y">("x");
      return <Tabs layoutId="t" value={v} onChange={setV} tabs={[{ value: "x", label: "First" }, { value: "y", label: "Second", count: 3 }]} />;
    }
    render(<T />);
    await userEvent.click(screen.getByRole("tab", { name: /Second/ }));
    expect(screen.getByRole("tab", { name: /Second/ })).toHaveAttribute("aria-selected", "true");
  });

  it("Toggle is an accessible switch", async () => {
    const onChange = vi.fn();
    render(<Toggle checked={false} onChange={onChange} label="Exclude training rows" />);
    await userEvent.click(screen.getByRole("switch", { name: "Exclude training rows" }));
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("Drawer closes on Escape", () => {
    const onClose = vi.fn();
    render(<Drawer open onClose={onClose} title="Customer detail"><p>body</p></Drawer>);
    expect(screen.getByRole("dialog", { name: "Customer detail" })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });
});
