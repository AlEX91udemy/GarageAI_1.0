// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ServiceBookModal } from "./ServiceBookModal";
import * as serviceBookExport from "../utils/serviceBookPdfExport";
import type { ServiceRecord, Vehicle } from "../types";

const vehicle: Vehicle = {
  id: "v-1",
  make: "Subaru",
  model: "Forester",
  generation: "SK",
  year: 2020,
  engine: "2.5L FB25",
  transmission: "CVT",
  vin: "JF2SK9TC0LH000001",
  licensePlate: "А123ВС77",
  currentMileage: 64000,
  lastMileageUpdate: "2026-12-01",
};

const records: ServiceRecord[] = [
  {
    id: "srv-mine-1",
    vehicleId: "v-1",
    date: "2026-06-10",
    mileage: 55000,
    category: "ТО и замена жидкостей",
    title: "Замена масла ДВС",
    description: "0W-20",
    laborCost: 1500,
    parts: [{ id: "p-1", name: "Фильтр", brand: "Subaru", partNumber: "15208AA160", quantity: 1, unitPrice: 1200 }],
    totalCost: 7500,
    serviceCenter: "Субару Центр",
  },
  {
    id: "srv-other",
    vehicleId: "v-other",
    date: "2026-08-01",
    mileage: 110000,
    category: "Тормозная система",
    title: "Чужая запись другого авто",
    description: "",
    laborCost: 2000,
    parts: [],
    totalCost: 9000,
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

describe("ServiceBookModal", () => {
  it("renders only records for the active vehicle and triggers PDF, HTML, and clipboard exports", async () => {
    const pdfSpy = vi.spyOn(serviceBookExport, "exportServiceBookToPdf").mockImplementation(() => {});
    const htmlSpy = vi.spyOn(serviceBookExport, "downloadServiceBookHtml").mockImplementation(() => {});
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    act(() => {
      root.render(
        <ServiceBookModal
          vehicle={vehicle}
          serviceRecords={records}
          onClose={vi.fn()}
          onImportBackup={vi.fn()}
        />,
      );
    });

    const text = container.textContent ?? "";
    expect(text).toContain("Замена масла ДВС");
    expect(text).not.toContain("Чужая запись другого авто");
    expect(text).toContain("1 ТО и ремонтов");
    expect(text).toContain("7\u00a0500 ₽");

    const pdfBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Экспорт в PDF"),
    );
    const htmlBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.trim() === "HTML",
    );
    const copyBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Текст"),
    );

    act(() => {
      pdfBtn?.click();
      htmlBtn?.click();
    });

    expect(pdfSpy).toHaveBeenCalledWith(vehicle, records);
    expect(htmlSpy).toHaveBeenCalledWith(vehicle, records);

    await act(async () => {
      copyBtn?.click();
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0]?.[0]).toContain("Сервисная книжка: Subaru Forester (2020)");
    expect(writeText.mock.calls[0]?.[0]).not.toContain("Чужая запись другого авто");
    expect(container.textContent).toContain("Скопировано!");
  });

  it("validates backup JSON on import and calls onImportBackup on valid payload", () => {
    const onImportBackup = vi.fn();
    const onClose = vi.fn();

    act(() => {
      root.render(
        <ServiceBookModal
          vehicle={vehicle}
          serviceRecords={records}
          onClose={onClose}
          onImportBackup={onImportBackup}
        />,
      );
    });

    const backupTab = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Экспорт / Импорт бэкапа"),
    );
    act(() => {
      backupTab?.click();
    });

    const textarea = container.querySelector<HTMLTextAreaElement>("textarea");
    const form = container.querySelector<HTMLFormElement>("form");
    expect(textarea).not.toBeNull();
    expect(form).not.toBeNull();

    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;

    act(() => {
      setter?.call(textarea, "{bad json");
      textarea!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    expect(container.textContent).toContain("некорректный формат JSON");
    expect(onImportBackup).not.toHaveBeenCalled();

    const validJson = JSON.stringify({ version: "1.0", vehicle, serviceRecords: [] });
    act(() => {
      setter?.call(textarea, validJson);
      textarea!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    expect(onImportBackup).toHaveBeenCalledWith(validJson);
    expect(container.textContent).toContain("Данные успешно импортированы!");
  });
});
