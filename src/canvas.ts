import type { Rect, Size } from "./geometry";

export function createCanvas({ width, height }: Size, readback = false) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: readback })!;
  context.imageSmoothingQuality = "high";
  return { canvas, context };
}

export function drawCrop(image: CanvasImageSource, crop: Rect, size: Size, readback = false) {
  let from = image;
  let area = crop;
  while (area.width > size.width * 2 && area.height > size.height * 2) {
    const half = { width: Math.ceil(area.width / 2), height: Math.ceil(area.height / 2) };
    const step = createCanvas(half);
    step.context.drawImage(
      from,
      area.x,
      area.y,
      area.width,
      area.height,
      0,
      0,
      half.width,
      half.height,
    );
    from = step.canvas;
    area = { x: 0, y: 0, ...half };
  }
  const out = createCanvas(size, readback);
  out.context.drawImage(
    from,
    area.x,
    area.y,
    area.width,
    area.height,
    0,
    0,
    size.width,
    size.height,
  );
  return out;
}

export function drawFitted(
  canvas: HTMLCanvasElement,
  image: CanvasImageSource,
  from: Rect,
  size: Size = from,
): void {
  const context = canvas.getContext("2d")!;
  const scale = canvas.width / Math.max(size.width, size.height);
  const width = size.width * scale;
  const height = size.height * scale;
  context.imageSmoothingQuality = "high";
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.drawImage(
    image,
    from.x,
    from.y,
    from.width,
    from.height,
    canvas.width - width,
    (canvas.height - height) / 2,
    width,
    height,
  );
}
