// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convertReceiptPdf, ScanReceiptScreen } from "./ScanReceiptScreen";
import * as api from "../../api";
import type { ServiceRecord, Vehicle } from "../../types";

const { mockPdf } = vi.hoisted(() => ({ mockPdf: vi.fn() }));
vi.mock("pdfjs-dist", () => ({ GlobalWorkerOptions: {}, getDocument: mockPdf }));

const mockVehicle: Vehicle = {
  id: "v-forester",
  make: "Subaru",
  model: "Forester",
  year: 2020,
  engine: "2.5L FB25",
  transmission: "CVT",
  fuelType: "Бензин",
  currentMileage: 64000,
  lastMileageUpdate: "2026-12-01",
};

const mockRecords: ServiceRecord[] = [
  {
    id: "rec-mine",
    vehicleId: "v-forester",
    date: "2026-10-15",
    mileage: 60000,
    category: "ТО и замена жидкостей",
    title: "Замена масла ДВС",
    description: "",
    laborCost: 1500,
    parts: [],
    totalCost: 6500,
  },
  {
    id: "rec-other",
    vehicleId: "v-other",
    date: "2026-11-01",
    mileage: 120000,
    category: "Тормозная система",
    title: "Замена тормозных колодок",
    description: "",
    laborCost: 2000,
    parts: [],
    totalCost: 8000,
  },
];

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
  vi.restoreAllMocks();
});

async function flushUi() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe("ScanReceiptScreen", () => {
  it("audits an uploaded estimate, filters service history to current vehicle, and renders deep AI audit", async () => {
    const auditSpy = vi.spyOn(api, "requestEstimateAuditAi").mockResolvedValue({
      verdict: "Есть необязательные позиции по сравнению с регламентом.",
      riskLevel: "medium",
      potentialSavingsRub: 4500,
      findings: [
        {
          title: "Промывка инжектора и дроссельной заслонки",
          severity: "warning",
          reason: "На 64 000 км при отсутствии симптомов операция не обязательна.",
          potentialSavingRub: 4500,
          sourceBasis: "manual_excerpt",
        },
      ],
      questionsForAdvisor: ["Покажите предписание производителя по промывке на данном пробеге."],
      manualReferences: ["Forester 2020 Manual · Стр. 388"],
      mode: "ai_grounded",
    });

    act(() => {
      root.render(
        <ScanReceiptScreen
          vehicle={mockVehicle}
          serviceRecords={mockRecords}
          onBack={vi.fn()}
          onConfirmRecord={vi.fn()}
        />,
      );
    });

    await openUploadedServiceReceipt();

    const deepAuditBtn = container.querySelector<HTMLButtonElement>("#deep-ai-estimate-audit-btn");
    expect(deepAuditBtn).not.toBeNull();

    await act(async () => {
      deepAuditBtn!.click();
    });
    await flushUi();

    expect(auditSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        vehicle: expect.objectContaining({ make: "Subaru", model: "Forester" }),
        serviceHistory: [
          expect.objectContaining({ title: "Замена масла ДВС", mileage: 60000 }),
        ],
      }),
    );

    const text = container.textContent ?? "";
    expect(text).toContain("Есть необязательные позиции по сравнению с регламентом.");
    expect(text).toContain("Forester 2020 Manual · Стр. 388");
  });
});

const byButton = (text: string) => [...container.querySelectorAll("button")].find((b) => b.textContent?.includes(text))!;
const click = async (label: string) => { await act(async () => { byButton(label).click(); }); };
const fakePage = (text: string) => ({
  getTextContent: async () => ({ items: text ? [{ str: text, transform: [0,0,0,0,0,0] }] : [] }),
  getViewport: () => ({ width: 10, height: 20 }), render: () => ({ promise: Promise.resolve() }), cleanup: vi.fn(),
});
function twoPagePdf(getPage: (n: number) => Promise<ReturnType<typeof fakePage>>) {
  mockPdf.mockReturnValue({ promise: Promise.resolve({ numPages: 2, getPage, destroy: vi.fn() }) });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as any);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/jpeg;base64,AA==");
  return new File(["synthetic"], "sample.pdf", { type: "application/pdf" });
}
it("keeps successfully prepared PDF pages when a later page fails to render", async () => {
  const page = vi.fn(async (n: number) => fakePage(n === 1 ? "page one" : ""));
  page.mockImplementationOnce(async () => fakePage("page one")).mockRejectedValueOnce(new Error("render failed"));
  const file = twoPagePdf(page);
  const partial = await convertReceiptPdf(file);
  expect(partial.pages.map(p => p?.text)).toEqual(["page one", undefined]);
  const complete = await convertReceiptPdf(file, partial);
  expect(complete.pages[1]?.image).toBeDefined();
  expect(page.mock.calls.map(([n]) => n)).toEqual([1, 2, 2]);
});
it("does not save partial OCR; retries only the failed part and requires a real total when pages disagree", async () => {
  const confirm = vi.fn().mockResolvedValue(true);
  const ocr = vi.spyOn(api, "requestReceiptOcr").mockResolvedValueOnce({ date: "2026-10-10", totalAmount: 100, description: "Test", parts: [{ name: "One" }] })
    .mockRejectedValueOnce(new Error("busy")).mockResolvedValueOnce({ totalAmount: 90, parts: [{ name: "Two" }] });
  act(() => root.render(<ScanReceiptScreen vehicle={mockVehicle} onBack={vi.fn()} onConfirmRecord={confirm} />));
  const file = twoPagePdf(async n => fakePage(n === 1 ? "text" : ""));
  const input = container.querySelector<HTMLInputElement>('input[accept*="pdf"]')!;
  Object.defineProperty(input, "files", { configurable: true, value: [file] });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  await click("Распознать документ");
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("1 из 2");
  expect(byButton("Сохранить запись")).toBeUndefined();
  await click("Распознать документ");
  expect(ocr.mock.calls.map((call) => call[1])).toEqual(["image/jpeg", "text/plain", "text/plain"]);
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("расходятся");
  expect(container.querySelector<HTMLInputElement>('input[type=number]')?.value).toBe("");
  await click("Сохранить запись");
  expect(confirm).not.toHaveBeenCalled();
});
it("keeps the edited scan on cancel or failed save; double click sends one pending request, with a stable retry ID", async () => {
  let resolve!: (value: boolean) => void;
  const confirm = vi.fn().mockResolvedValueOnce(false).mockRejectedValueOnce(new Error("not saved"))
    .mockImplementationOnce(() => new Promise<boolean>((done) => { resolve = done; }));
  const back = vi.fn();
  act(() => root.render(<ScanReceiptScreen vehicle={mockVehicle} onBack={back} onConfirmRecord={confirm} />));
  await openUploadedServiceReceipt();
  await click("Сохранить запись");
  expect(back).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("отменено");
  await click("Сохранить запись");
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Не удалось сохранить");
  expect(container.querySelector('input[type=date]')).not.toBeNull();
  const save = byButton("Сохранить запись");
  act(() => { save.click(); save.click(); });
  expect(save.disabled).toBe(true);
  expect(confirm).toHaveBeenCalledTimes(3);
  expect(new Set(confirm.mock.calls.map(([record]) => record.id)).size).toBe(1);
  expect(back).not.toHaveBeenCalled();
  await act(async () => resolve(true));
  expect(back).toHaveBeenCalledTimes(1);
});
it("does not adopt an unverified combined total from multiple text pages", async () => {
  const confirm = vi.fn().mockResolvedValue(true);
  const ocr = vi.spyOn(api, "requestReceiptOcr").mockResolvedValue({ date: "2026-10-10", totalAmount: 100, description: "Test" });
  act(() => root.render(<ScanReceiptScreen vehicle={mockVehicle} onBack={vi.fn()} onConfirmRecord={confirm} />));
  const file = twoPagePdf(async n => fakePage(n === 1 ? "Стр. 1 Итого 200" : "Стр. 2 Итого 100"));
  const input = container.querySelector<HTMLInputElement>('input[accept*="pdf"]')!;
  Object.defineProperty(input, "files", { configurable: true, value: [file] });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  await click("Распознать документ");
  expect(ocr).toHaveBeenCalledTimes(1); // No extra provider calls for selectable text.
  expect(container.querySelector<HTMLInputElement>('input[type=number]')?.value).toBe("");
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("нескольких страниц");
  await click("Сохранить запись");
  expect(confirm).not.toHaveBeenCalled();
});
it("keeps a failed fuel draft with its original receipt total, then saves once on retry", async () => {
  const confirm = vi.fn().mockRejectedValueOnce(new Error("network")).mockResolvedValueOnce(true);
  const service = vi.fn(), back = vi.fn();
  vi.spyOn(api, "requestReceiptOcr").mockResolvedValue({ category: "fuel", date: "2026-10-10", totalAmount: 99,
    description: "Fuel", fuelDetails: { liters: 2, pricePerLiter: 50, fuelType: "АИ-95" } });
  act(() => root.render(<ScanReceiptScreen vehicle={mockVehicle} onBack={back} onConfirmRecord={service} onConfirmFuel={confirm} />));
  const file = twoPagePdf(async n => fakePage(n === 1 ? "receipt" : ""));
  const input = container.querySelector<HTMLInputElement>('input[accept*="pdf"]')!;
  Object.defineProperty(input, "files", { configurable: true, value: [file] });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  await click("Распознать документ");
  await click("Сохранить запись");
  expect(back).not.toHaveBeenCalled();
  await click("Сохранить запись");
  expect(service).not.toHaveBeenCalled();
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(confirm.mock.calls[0][0]).toEqual(confirm.mock.calls[1][0]);
  expect(confirm.mock.calls[0][0]).toMatchObject({ totalCost: 99, liters: 2, pricePerLiter: 50 });
  expect(back).toHaveBeenCalledTimes(1);
});
async function openUploadedServiceReceipt() {
  vi.spyOn(api, "requestReceiptOcr").mockResolvedValue({
    category: "repair", date: "2026-10-10", totalAmount: 125,
    description: "Замена масла", works: [{ description: "Замена масла", cost: 125 }],
  });
  const file = twoPagePdf(async n => fakePage(n === 1 ? "receipt" : ""));
  const input = container.querySelector<HTMLInputElement>('input[accept*="pdf"]')!;
  Object.defineProperty(input, "files", { configurable: true, value: [file] });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  await click("Распознать документ");
}
it("keeps the sample local even after category changes, and enables real actions only for a new upload", async () => {
  const confirm = vi.fn().mockResolvedValue(true), fuel = vi.fn(), back = vi.fn();
  const deep = vi.spyOn(api, "requestEstimateAuditAi").mockRejectedValue(new Error("not called"));
  const ocr = vi.spyOn(api, "requestReceiptOcr").mockRejectedValue(new Error("not called"));
  act(() => root.render(<ScanReceiptScreen vehicle={mockVehicle} serviceRecords={mockRecords} onBack={back} onConfirmRecord={confirm} onConfirmFuel={fuel} />));
  await click("Проверить демо-смету");
  const save = byButton("Сохранить запись"), audit = container.querySelector<HTMLButtonElement>("#deep-ai-estimate-audit-btn")!;
  expect(save.disabled).toBe(true);
  expect(audit.disabled).toBe(true);
  await act(async () => { audit.click(); save.click(); });
  const type = container.querySelector("select")!;
  act(() => { type.value = "fuel"; type.dispatchEvent(new Event("change", { bubbles: true })); });
  await click("Сохранить запись");
  expect(deep).not.toHaveBeenCalled();
  expect(ocr).not.toHaveBeenCalled();
  expect(confirm).not.toHaveBeenCalled();
  expect(fuel).not.toHaveBeenCalled();
  expect(back).not.toHaveBeenCalled();
  await click("Выбрать другое фото или PDF");
  await openUploadedServiceReceipt();
  expect(byButton("Сохранить запись").disabled).toBe(false);
  await click("Сохранить запись");
  expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ totalCost: 125 }));
  expect(back).toHaveBeenCalledOnce();
});
