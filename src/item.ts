import { createCanvas, drawCrop } from "./canvas";
import { contentBounds, fullRect, rescale, type Rect, type Size } from "./geometry";
import { MAX_SECONDS } from "./limits";
import { loadPart, openSource, UserError, type Source } from "./source";

export type Status = "loading" | "ready" | "working" | "done" | "failed";
export type RatioMode = "free" | "square" | "original";

export interface Result {
  blob: Blob;
  note: string;
}

export interface Item extends Size {
  id: number;
  file: File;
  animated: boolean;
  duration: number;
  fps: number;
  crop: Rect;
  ratio: RatioMode;
  start: number;
  length: number;
  poster: HTMLCanvasElement | null;
  status: Status;
  error: string;
  result: Result | null;
  making: AbortController | null;
  emoji: string;
  pack: string;
}

const POSTER_SIDE = 480;
let nextId = 1;

export const createItem = (file: File): Item => ({
  id: nextId++,
  file,
  width: 0,
  height: 0,
  animated: false,
  duration: 0,
  fps: 0,
  crop: { x: 0, y: 0, width: 0, height: 0 },
  ratio: "free",
  start: 0,
  length: 0,
  poster: null,
  status: "loading",
  error: "",
  result: null,
  making: null,
  emoji: "",
  pack: "",
});

export const messageOf = (error: unknown) =>
  error instanceof UserError ? error.message : "處理失敗，請換一個檔案試試。";

export function makePoster(frame: CanvasImageSource, size: Size): HTMLCanvasElement {
  const scale = Math.min(1, POSTER_SIDE / Math.max(size.width, size.height));
  return drawCrop(
    frame,
    fullRect(size),
    {
      width: Math.max(1, Math.round(size.width * scale)),
      height: Math.max(1, Math.round(size.height * scale)),
    },
    true,
  ).canvas;
}

export async function loadItem(item: Item, make: boolean): Promise<void> {
  try {
    const source = await openSource(item.file);
    try {
      item.width = source.width;
      item.height = source.height;
      item.animated = source.animated;
      item.duration = source.duration;
      item.fps = source.fps;
      item.length = Math.min(source.duration, MAX_SECONDS);
      item.crop = fullRect(source);
      for await (const frame of source.frames([1e-4])) item.poster = makePoster(frame, source);
      if (!item.poster) throw new UserError("這個檔案裡沒有畫面。");
      item.status = "ready";
      if (make && !item.animated) await convert(item, source);
    } finally {
      source.close();
    }
  } catch (error) {
    item.status = "failed";
    item.error = messageOf(error);
  }
}

export function setCrop(item: Item, crop: Rect, ratio: RatioMode): void {
  const same = (["x", "y", "width", "height"] as const).every((k) => crop[k] === item.crop[k]);
  item.crop = crop;
  item.ratio = ratio;
  if (!same) invalidate(item);
}

export function invalidate(item: Item): void {
  item.making?.abort();
  item.result = null;
  item.error = "";
  item.pack = "";
  if (item.poster) item.status = "ready";
}

export function contentCrop(item: Item): Rect | null {
  if (item.animated || !item.poster) return null;
  const { canvas, context } = createCanvas(item.poster, true);
  context.drawImage(item.poster, 0, 0);
  const found = contentBounds(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas);
  if (!found || (found.width === canvas.width && found.height === canvas.height)) return null;
  return rescale(found, canvas, item);
}

export function drawThumb(item: Item, canvas: HTMLCanvasElement, side: number): void {
  const context = canvas.getContext("2d")!;
  canvas.width = canvas.height = side;
  if (!item.poster) return;
  const from = rescale(item.crop, item, item.poster);
  const scale = side / Math.max(from.width, from.height);
  const width = from.width * scale;
  const height = from.height * scale;
  context.imageSmoothingQuality = "high";
  context.drawImage(
    item.poster,
    from.x,
    from.y,
    from.width,
    from.height,
    (side - width) / 2,
    (side - height) / 2,
    width,
    height,
  );
}

export async function convert(item: Item, opened?: Source): Promise<void> {
  const making = (item.making = new AbortController());
  const { signal } = making;
  item.status = "working";
  item.error = "";
  try {
    const source = opened ?? (await openSource(item.file));
    try {
      if (item.animated) {
        const { encodeVideo } = await loadPart(import("./encode-video"));
        const { blob, fps, softened } = await encodeVideo(source, item, signal);
        signal.throwIfAborted();
        item.result = {
          blob,
          note: softened ? `為了壓到 256 KB，降到每秒 ${fps} 格並稍微柔化` : "",
        };
      } else {
        const { encodeStatic } = await loadPart(import("./encode-static"));
        for await (const frame of source.frames([0])) {
          const blob = await encodeStatic(frame, item.crop);
          signal.throwIfAborted();
          item.result = { blob, note: "" };
        }
      }
      item.status = "done";
    } finally {
      if (!opened) source.close();
    }
  } catch (error) {
    if (signal.aborted) return;
    item.status = "failed";
    item.error = messageOf(error);
  }
}
