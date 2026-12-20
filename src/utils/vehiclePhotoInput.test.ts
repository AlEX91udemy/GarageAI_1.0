import { afterEach, describe, expect, it, vi } from "vitest";
import { prepareVehiclePhotoInput, VEHICLE_PHOTO_MAX_DATA_URL, VEHICLE_PHOTO_MAX_INPUT_BYTES } from "./vehiclePhotoInput";

const testJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
function stubFileSize(size: number) {
  const file = new File([testJpeg], "test.jpg", { type: "image/jpeg" });
  Object.defineProperty(file, "size", { value: size });
  return file;
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("vehicle photo upload preparation", () => {
  it("passes a small original through without decoding or recompressing it", async () => {
    const decode = vi.fn();
    vi.stubGlobal("createImageBitmap", decode);
    expect(await prepareVehiclePhotoInput(stubFileSize(4))).toBe("data:image/jpeg;base64,/9j/2Q==");
    expect(decode).not.toHaveBeenCalled();
  });

  it("resizes an over-limit photo within the API data URL length", async () => {
    const bitmap = { width: 4000, height: 3000, close: vi.fn() };
    vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue(bitmap));
    const drawImage = vi.fn();
    const context = { fillRect: vi.fn(), drawImage };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as any);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) =>
      callback(new Blob([testJpeg], { type: "image/jpeg" })),
    );
    const value = await prepareVehiclePhotoInput(stubFileSize(7_500_000));
    expect(value.length).toBeLessThan(VEHICLE_PHOTO_MAX_DATA_URL);
    expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 3200, 2400);
    expect(bitmap.close).toHaveBeenCalledOnce();
  });

  it("does not decode an input above the selected-file cap", async () => {
    const decode = vi.fn();
    vi.stubGlobal("createImageBitmap", decode);
    await expect(prepareVehiclePhotoInput(stubFileSize(VEHICLE_PHOTO_MAX_INPUT_BYTES + 1))).rejects.toThrow("20 МБ");
    expect(decode).not.toHaveBeenCalled();
  });

  it("stops a cancelled decode before rendering to canvas", async () => {
    const bitmap = { width: 4000, height: 3000, close: vi.fn() };
    const controller = new AbortController();
    vi.stubGlobal("createImageBitmap", vi.fn(async () => { controller.abort(); return bitmap; }));
    const context = vi.spyOn(HTMLCanvasElement.prototype, "getContext");
    await expect(prepareVehiclePhotoInput(stubFileSize(7_500_000), controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(context).not.toHaveBeenCalled();
    expect(bitmap.close).toHaveBeenCalledOnce();
  });
});
