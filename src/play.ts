import { drawFitted } from "./canvas";
import { fullRect } from "./geometry";
import { openVideo } from "./source-video";

export async function playLoop(blob: Blob, canvas: HTMLCanvasElement, signal: AbortSignal) {
  const source = await openVideo(blob);
  try {
    const count = Math.max(1, Math.round(source.duration * source.fps));
    const times = Array.from({ length: count }, (_, i) => i / source.fps + 1e-4);
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    while (!signal.aborted) {
      const began = performance.now();
      let index = 0;
      for await (const frame of source.frames(still ? [0] : times)) {
        const wait = began + (index++ / source.fps) * 1000 - performance.now();
        if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
        if (signal.aborted) return;
        drawFitted(canvas, frame, fullRect(source));
      }
      if (still) return;
      await new Promise(requestAnimationFrame);
    }
  } finally {
    source.close();
  }
}
