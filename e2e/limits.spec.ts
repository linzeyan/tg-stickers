import { expect, test } from "@playwright/test";

test.use({ baseURL: "http://localhost:5199" });

test("the busiest clip still fits in 256 KB", async ({ page }) => {
  await page.goto("/");
  const result = await page.evaluate(async () => {
    const { encodeVideo } = await import("/src/encode-video.ts" as string);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 512;
    const context = canvas.getContext("2d")!;
    const source = {
      width: 512,
      height: 512,
      animated: true,
      duration: 3,
      fps: 30,
      async *frames(times: number[]) {
        for (const time of times) {
          const turn = (time / 3) * Math.PI * 2;
          context.clearRect(0, 0, 512, 512);
          for (let k = 0; k < 160; k++) {
            const angle = k * 2.4 + turn;
            context.fillStyle = `hsl(${(k * 37 + time * 120) % 360} 80% ${40 + (k % 30)}%)`;
            context.beginPath();
            context.arc(256 + Math.cos(angle) * k * 1.4, 256 + Math.sin(angle) * k * 1.4, 16, 0, 7);
            context.fill();
          }
          yield canvas;
        }
      },
      close() {},
    };
    const crop = { x: 0, y: 0, width: 512, height: 512 };
    const { blob, fps, softened } = await encodeVideo(source, { crop, start: 0, length: 3 });
    return { bytes: blob.size, fps, softened };
  });
  test.info().annotations.push({ type: "result", description: JSON.stringify(result) });
  console.log(test.info().project.name, result);
  expect(result.bytes).toBeLessThanOrEqual(256_000);
});

test("a noisy photo still fits in 512 KB", async ({ page }) => {
  await page.goto("/");
  const result = await page.evaluate(async () => {
    const { encodeStatic } = await import("/src/encode-static.ts" as string);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 512;
    const context = canvas.getContext("2d")!;
    const noise = context.createImageData(512, 512);
    for (let i = 0; i < noise.data.length; i++)
      noise.data[i] = i % 4 === 3 ? 255 : Math.floor(Math.random() * 256);
    context.putImageData(noise, 0, 0);
    const blob: Blob = await encodeStatic(canvas, { x: 0, y: 0, width: 512, height: 512 });
    return { type: blob.type, bytes: blob.size };
  });
  console.log(test.info().project.name, result);
  expect(result.bytes).toBeLessThanOrEqual(512_000);
});
