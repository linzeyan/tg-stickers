import { drawCrop } from "./canvas";
import { outputSize, type Rect } from "./geometry";
import { MAX_STATIC_BYTES } from "./limits";
import { loadPart, UserError } from "./source";

const QUALITY = 92;

async function encodeWebp(canvas: HTMLCanvasElement, context: CanvasRenderingContext2D) {
  const native = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/webp", QUALITY / 100),
  );
  if (native?.type === "image/webp") return native;
  const { default: encode } = await loadPart(import("@jsquash/webp/encode"));
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  return new Blob([await encode(pixels, { quality: QUALITY })], { type: "image/webp" });
}

export async function encodeStatic(image: CanvasImageSource, crop: Rect): Promise<Blob> {
  const { canvas, context } = drawCrop(image, crop, outputSize(crop, false), true);
  const blob = await encodeWebp(canvas, context);
  if (blob.size > MAX_STATIC_BYTES) throw new UserError("這張圖壓不到 Telegram 的大小上限。");
  return blob;
}
