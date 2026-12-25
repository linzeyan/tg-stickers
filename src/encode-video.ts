import { BufferTarget, CanvasSource, Output, WebMOutputFormat } from "mediabunny";
import { createCanvas } from "./canvas";
import { outputSize, type Rect } from "./geometry";
import { MAX_FPS, MAX_SECONDS, MAX_VIDEO_BYTES } from "./limits";
import { UserError, type Source } from "./source";

interface Rung {
  fps: number;
  bitrate: number;
  detail: number;
}

export const LADDER: Rung[] = [
  { fps: 30, bitrate: 600e3, detail: 1 },
  { fps: 30, bitrate: 300e3, detail: 1 },
  { fps: 24, bitrate: 200e3, detail: 1 },
  { fps: 20, bitrate: 150e3, detail: 0.75 },
  { fps: 15, bitrate: 100e3, detail: 0.5 },
  { fps: 12, bitrate: 100e3, detail: 0.5 },
  { fps: 10, bitrate: 50e3, detail: 0.5 },
  { fps: 8, bitrate: 50e3, detail: 0.5 },
  { fps: 6, bitrate: 50e3, detail: 0.5 },
];

export interface Clip {
  crop: Rect;
  start: number;
  length: number;
}

export interface VideoResult {
  blob: Blob;
  fps: number;
  softened: boolean;
}

async function encodeOnce(source: Source, clip: Clip, rung: Rung, signal?: AbortSignal) {
  const fps = Math.min(MAX_FPS, rung.fps, source.fps);
  const count = Math.max(1, Math.floor(Math.min(clip.length, MAX_SECONDS) * fps + 1e-6));
  const size = outputSize(clip.crop, true);
  const out = createCanvas(size);
  const soft =
    rung.detail < 1
      ? createCanvas({
          width: Math.ceil(size.width * rung.detail),
          height: Math.ceil(size.height * rung.detail),
        })
      : null;
  const output = new Output({ format: new WebMOutputFormat(), target: new BufferTarget() });
  const track = new CanvasSource(out.canvas, {
    codec: "vp9",
    alpha: "keep",
    bitrate: rung.bitrate,
    keyFrameInterval: 10,
  });
  output.addVideoTrack(track, { frameRate: fps });
  await output.start();
  const { x, y, width, height } = clip.crop;
  let index = 0;
  for await (const frame of source.frames(
    Array.from({ length: count }, (_, i) => clip.start + i / fps + 1e-4),
  )) {
    if (signal?.aborted) {
      await output.cancel();
      signal.throwIfAborted();
    }
    const first = soft ?? out;
    first.context.clearRect(0, 0, first.canvas.width, first.canvas.height);
    first.context.drawImage(
      frame,
      x,
      y,
      width,
      height,
      0,
      0,
      first.canvas.width,
      first.canvas.height,
    );
    if (soft) {
      out.context.clearRect(0, 0, size.width, size.height);
      out.context.drawImage(soft.canvas, 0, 0, size.width, size.height);
    }
    await track.add(index++ / fps, 1 / fps);
  }
  await output.finalize();
  return { blob: new Blob([output.target.buffer!], { type: "video/webm" }), fps };
}

export async function encodeVideo(
  source: Source,
  clip: Clip,
  signal?: AbortSignal,
): Promise<VideoResult> {
  for (const rung of LADDER) {
    const { blob, fps } = await encodeOnce(source, clip, rung, signal);
    if (blob.size <= MAX_VIDEO_BYTES)
      return { blob, fps: Math.round(fps), softened: rung.detail < 1 };
  }
  throw new UserError("這段畫面變化太多，壓不到 256 KB。把長度縮短再試一次。");
}
