// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EmptyGarageState } from "./EmptyGarageState";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("EmptyGarageState", () => {
  it("invokes add vehicle, demo loader, scan receipt, and AI diagnostic callbacks", () => {
    const onAddVehicle = vi.fn();
    const onLoadDemoGarage = vi.fn();
    const onOpenScanReceipt = vi.fn();
    const onOpenScanVehicleDocument = vi.fn();
    const onOpenAiDiagnostics = vi.fn();

    act(() => {
      root.render(
        <EmptyGarageState
          onAddVehicle={onAddVehicle}
          onLoadDemoGarage={onLoadDemoGarage}
          onOpenScanReceipt={onOpenScanReceipt}
          onOpenScanVehicleDocument={onOpenScanVehicleDocument}
          onOpenAiDiagnostics={onOpenAiDiagnostics}
        />,
      );
    });

    act(() => {
      container.querySelector<HTMLButtonElement>("#empty-garage-add-vehicle")?.click();
      container.querySelector<HTMLButtonElement>("#empty-garage-load-demo")?.click();
      container.querySelector<HTMLButtonElement>("#empty-garage-scan-receipt")?.click();
      container.querySelector<HTMLButtonElement>("#empty-garage-scan-vehicle-document")?.click();
      container.querySelector<HTMLButtonElement>("#empty-garage-ai-diagnostics")?.click();
    });

    expect(onAddVehicle).toHaveBeenCalledOnce();
    expect(onLoadDemoGarage).toHaveBeenCalledOnce();
    expect(onOpenScanReceipt).toHaveBeenCalledOnce();
    expect(onOpenScanVehicleDocument).toHaveBeenCalledOnce();
    expect(onOpenAiDiagnostics).toHaveBeenCalledOnce();
  });

  it("hides demo button when onLoadDemoGarage is omitted", () => {
    act(() => {
      root.render(<EmptyGarageState onAddVehicle={vi.fn()} />);
    });

    expect(container.querySelector("#empty-garage-load-demo")).toBeNull();
    expect(container.querySelector("#empty-garage-scan-vehicle-document")).toBeNull();
  });
});
