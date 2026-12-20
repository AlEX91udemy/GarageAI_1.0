/** Keep the same transport limit as the scanner's JSON endpoint, including its data URL header. */
export const VEHICLE_PHOTO_MAX_DATA_URL = 9_000_000;
export const VEHICLE_PHOTO_MAX_INPUT_BYTES = 20 * 1024 * 1024;
const MAX_PIXEL_COUNT = 40_000_000;
const prefixAllowance = 96;

function readDataUrl(blob: Blob, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const reader = new FileReader();
    const cancel = () => reader.abort();
    signal?.addEventListener("abort", cancel, { once: true });
    reader.onloadend = () => signal?.removeEventListener("abort", cancel);
    reader.onload = () => {
      if (typeof reader.result === "string" && reader.result.length <= VEHICLE_PHOTO_MAX_DATA_URL) resolve(reader.result);
      else reject(new Error("Фото не помещается в лимит сканера. Выберите более компактный снимок."));
    };
    reader.onerror = () => reject(new Error("Не удалось прочитать изображение. Попробуйте другое фото."));
    reader.onabort = () => reject(new DOMException("Чтение отменено", "AbortError"));
    try { reader.readAsDataURL(blob); } catch (error) {
      signal?.removeEventListener("abort", cancel);
      reject(error);
    }
  });
}

function fitsTransport(blob: Blob) {
  return 4 * Math.ceil(blob.size / 3) + prefixAllowance <= VEHICLE_PHOTO_MAX_DATA_URL;
}

async function decodePhoto(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void }> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
    } catch { /* Fall back to the browser's image decoder. */ }
  }
  const url = URL.createObjectURL(file);
  const image = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("Не удалось открыть фото. Попробуйте JPG, PNG или WebP."));
      image.src = url;
    });
    return { source: image, width: image.naturalWidth, height: image.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

/** Resize only over-limit photos on-device. Leave readable smaller originals untouched. */
export async function prepareVehiclePhotoInput(file: File, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  if (file.size === 0) throw new Error("Фото пустое. Выберите другой файл.");
  if (file.size > VEHICLE_PHOTO_MAX_INPUT_BYTES) throw new Error("Фото слишком большое. Максимальный размер исходника — 20 МБ.");
  if (fitsTransport(file)) return readDataUrl(file, signal);

  const decoded = await decodePhoto(file);
  try {
    signal?.throwIfAborted();
    if (!decoded.width || !decoded.height || decoded.width * decoded.height > MAX_PIXEL_COUNT) {
      throw new Error("Слишком высокое разрешение фото. Снимите документ с меньшим разрешением.");
    }
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("Не удалось подготовить большое фото. Выберите более компактный снимок.");
    for (const [maxEdge, quality] of [[3200, .9], [2600, .85]]) {
      const scale = Math.min(1, maxEdge / Math.max(decoded.width, decoded.height));
      canvas.width = Math.max(1, Math.round(decoded.width * scale));
      canvas.height = Math.max(1, Math.round(decoded.height * scale));
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(decoded.source, 0, 0, canvas.width, canvas.height);
      const converted = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", quality));
      signal?.throwIfAborted();
      if (converted && fitsTransport(converted)) return readDataUrl(converted, signal);
    }
    throw new Error("Не удалось уменьшить фото до лимита сканера. Выберите более компактный снимок.");
  } finally { decoded.close(); }
}
