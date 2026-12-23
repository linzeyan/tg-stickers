import type { Size } from "./geometry";

export interface Source extends Size {
  animated: boolean;
  duration: number;
  fps: number;
  frames(times: number[]): AsyncGenerator<CanvasImageSource>;
  close(): void;
}

export class UserError extends Error {}

async function openImage(file: File): Promise<Source> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new UserError("瀏覽器打不開這種圖片，請先轉成 PNG 或 JPG。");
  });
  return {
    width: bitmap.width,
    height: bitmap.height,
    animated: false,
    duration: 0,
    fps: 0,
    async *frames(times) {
      for (const _ of times) yield bitmap;
    },
    close: () => bitmap.close(),
  };
}

export async function openSource(file: File): Promise<Source> {
  if (file.type === "image/gif") {
    const { openGif } = await import("./source-gif");
    const gif = openGif(await file.arrayBuffer());
    return gif.animated ? gif : openImage(file);
  }
  if (file.type.startsWith("video/")) {
    if (!("VideoEncoder" in globalThis))
      throw new UserError("這個瀏覽器不能處理影片，請更新瀏覽器再試。");
    const { openVideo } = await import("./source-video");
    return openVideo(file);
  }
  if (file.type.startsWith("image/")) return openImage(file);
  throw new UserError("只能放圖片、GIF 或影片。");
}
