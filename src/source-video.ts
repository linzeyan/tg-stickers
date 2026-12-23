import { ALL_FORMATS, BlobSource, CanvasSink, Input } from "mediabunny";
import { UserError, type Source } from "./source";

export async function openVideo(file: Blob): Promise<Source> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode()))
      throw new UserError("瀏覽器打不開這種影片，請先轉成 MP4（H.264）。");
    const [width, height, first, end, stats] = await Promise.all([
      track.getDisplayWidth(),
      track.getDisplayHeight(),
      track.getFirstTimestamp(),
      track.computeDuration(),
      track.computePacketStats(120),
    ]);
    return {
      width,
      height,
      animated: true,
      duration: end - first,
      fps: stats.averagePacketRate,
      async *frames(times) {
        const sink = new CanvasSink(track, { alpha: true, poolSize: 1 });
        for await (const frame of sink.canvasesAtTimestamps(times.map((t) => first + t)))
          if (frame) yield frame.canvas;
      },
      close: () => input.dispose(),
    };
  } catch (error) {
    input.dispose();
    throw error instanceof UserError ? error : new UserError("這個影片檔案打不開。");
  }
}
