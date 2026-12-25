import { createRequire } from "node:module";
import { expect, test } from "@playwright/test";

const { GIFEncoder } = createRequire(import.meta.url)("gifenc");
const palette = Array.from({ length: 256 }, (_, i) => [i, (i * 7) % 256, (i * 31) % 256]);

function longGif(width: number, height: number, frames: number): Buffer {
  const pixels = Uint8Array.from({ length: width * height }, (_, i) => (i * 2654435761) >>> 24);
  const gif = GIFEncoder();
  gif.writeFrame(pixels, width, height, { palette, delay: 50 });
  const first = gif.bytes().length;
  gif.writeFrame(pixels, width, height, { palette, delay: 50 });
  const bytes = Buffer.from(gif.bytes());
  const again = Array.from({ length: frames - 1 }, () => bytes.subarray(first));
  return Buffer.concat([bytes.subarray(0, first), ...again, Buffer.from([0x3b])]);
}

test("fb20261226a: choosing the end of a long GIF does not freeze the page", async ({ page }) => {
  await page.goto("/");
  const buffer = longGif(640, 480, 400);
  await page.setInputFiles("#files", { name: "long.gif", mimeType: "image/gif", buffer });
  await expect(page.locator('#sheet li[data-status="done"]')).toHaveCount(1, { timeout: 30_000 });
  await page.getByRole("button", { name: "裁切 long.gif" }).click();
  const longest = await page.evaluate(async () => {
    const start = document.querySelector<HTMLInputElement>("#start")!;
    let last = performance.now();
    let worst = 0;
    const timer = setInterval(() => {
      worst = Math.max(worst, performance.now() - last);
      last = performance.now();
    }, 5);
    for (const value of [16, 15, 16]) {
      start.value = String(value);
      start.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    clearInterval(timer);
    return worst;
  });
  expect(longest).toBeLessThan(400);
});

test.describe("the decoder", () => {
  test.use({ baseURL: "http://localhost:5199" });

  test("shows the same picture whichever moment was shown before", async ({ page }) => {
    const side = 48;
    const gif = GIFEncoder();
    for (let i = 0; i < 60; i++) {
      const pixels = new Uint8Array(side * side);
      for (let k = 0; k < side * 4; k++) pixels[(i * 97 + k * 13) % pixels.length] = i + 1;
      const dispose = (i % 3) + 1;
      const options = { palette, delay: 100, dispose, transparent: true, transparentIndex: 0 };
      gif.writeFrame(pixels, side, side, options);
    }
    gif.finish();
    await page.goto("/");
    const wrong = await page.evaluate(
      async (bytes) => {
        const { openGif } = await import("/src/source-gif.ts" as string);
        const open = () => openGif(new Uint8Array(bytes).buffer);
        const pictureAt = async (source: ReturnType<typeof open>, time: number) => {
          for await (const canvas of source.frames([time + 1e-4]))
            return String(canvas.getContext("2d").getImageData(0, 0, 48, 48).data);
        };
        const used = open();
        const wrong: number[] = [];
        for (const time of [5.9, 0.3, 2.5, 2.4, 3.1, 5.5, 1.2, 0, 4, 2, 1, 3, 2.9])
          if ((await pictureAt(used, time)) !== (await pictureAt(open(), time))) wrong.push(time);
        return wrong;
      },
      [...gif.bytes()],
    );
    expect(wrong).toEqual([]);
  });
});
