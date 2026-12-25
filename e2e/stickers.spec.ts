import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { unzipSync } from "fflate";
import { macZip } from "./mac-zip";
import { ALL_FORMATS, BufferSource, EncodedPacketSink, Input } from "mediabunny";

const fixture = (name: string) => `e2e/fixtures/${name}`;

async function addFiles(page: Page, ...names: string[]) {
  await page.goto("/");
  await page.setInputFiles("#files", names.map(fixture));
  await expect(page.locator("#sheet .sticker:enabled")).toHaveCount(names.length);
}

async function takeAll(page: Page, count: number) {
  await expect(page.locator('#sheet li[data-status="done"]')).toHaveCount(count, {
    timeout: 30_000,
  });
  const [saved] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: `下載 ${count} 張` }).click(),
  ]);
  return { name: saved.suggestedFilename(), bytes: await readFile(await saved.path()) };
}

async function inspectVideo(bytes: Uint8Array) {
  const input = new Input({ source: new BufferSource(bytes), formats: ALL_FORMATS });
  const track = (await input.getPrimaryVideoTrack())!;
  const packet = await new EncodedPacketSink(track).getFirstPacket();
  return {
    codec: await track.getCodec(),
    width: await track.getDisplayWidth(),
    height: await track.getDisplayHeight(),
    duration: await track.computeDuration(),
    fps: (await track.computePacketStats()).averagePacketRate,
    tracks: (await input.getTracks()).length,
    transparent: !!packet!.sideData.alpha,
  };
}

const inspectImage = (page: Page, bytes: Uint8Array) =>
  page.evaluate(
    async (data) => {
      const bitmap = await createImageBitmap(new Blob([new Uint8Array(data)]));
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d")!;
      context.drawImage(bitmap, 0, 0);
      return {
        width: bitmap.width,
        height: bitmap.height,
        cornerAlpha: context.getImageData(0, 0, 1, 1).data[3],
      };
    },
    [...bytes],
  );

test("a mixed batch comes out as one ZIP that meets Telegram's rules", async ({ page }) => {
  await addFiles(page, "badge.png", "photo.jpg", "ball.gif", "clip.webm");
  await page.getByRole("button", { name: "正方形" }).click();
  const { name, bytes } = await takeAll(page, 4);
  expect(name).toBe("telegram-stickers.zip");
  const files = Object.entries(unzipSync(bytes));
  expect(files.map(([file]) => file.replace(/\.(png|webp)$/, ".img"))).toEqual([
    "1-badge.img",
    "2-photo.img",
    "3-ball.webm",
    "4-clip.webm",
  ]);
  for (const [file, data] of files) {
    if (file.endsWith(".webm")) {
      const video = await inspectVideo(data);
      expect(video).toMatchObject({ codec: "vp9", width: 512, height: 512, tracks: 1 });
      expect(video.duration).toBeLessThanOrEqual(3);
      expect(video.fps).toBeLessThanOrEqual(30.01);
      expect(video.transparent).toBe(true);
      expect(data.length).toBeLessThanOrEqual(256_000);
    } else {
      expect(await inspectImage(page, data)).toMatchObject({ width: 512, height: 512 });
      expect(data.length).toBeLessThanOrEqual(512_000);
    }
  }
});

test("the crop typed in the editor is the crop in the file", async ({ page }) => {
  await addFiles(page, "photo.jpg");
  await page.getByRole("button", { name: "裁切 photo.jpg" }).click();
  await page.getByText("輸入寬高").click();
  await page.getByLabel("寬").fill("600");
  await page.getByLabel("高").fill("300");
  await page.getByLabel("高").press("Tab");
  await expect(page.locator("#output-size")).toHaveText("512 × 256");
  await page.getByRole("button", { name: "完成" }).click();
  const { name, bytes } = await takeAll(page, 1);
  expect(name).toMatch(/^photo\.(webp|png)$/);
  expect(await inspectImage(page, bytes)).toMatchObject({ width: 512, height: 256 });
});

test("dragging a corner resizes the crop, and finished stickers are made again", async ({
  page,
}) => {
  await addFiles(page, "photo.jpg", "badge.png");
  const before = unzipSync((await takeAll(page, 2)).bytes);
  await page.getByRole("button", { name: "裁切 photo.jpg" }).click();
  const box = (await page.locator("#frame").boundingBox())!;
  await page.mouse.move(box.x + box.width - 5, box.y + box.height - 5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  const width = Number(await page.getByLabel("寬").inputValue());
  expect(width).toBeGreaterThan(560);
  expect(width).toBeLessThan(640);
  await page.locator("#frame").press("ArrowRight");
  await page.getByRole("button", { name: "套用這個裁切到全部" }).click();
  await page.getByRole("button", { name: "下一張" }).click();
  expect(Number(await page.getByLabel("寬").inputValue())).toBeLessThan(500);
  await page.getByRole("button", { name: "完成" }).click();
  const after = unzipSync((await takeAll(page, 2)).bytes);
  for (const name of Object.keys(before)) expect(after[name]).not.toEqual(before[name]);
});

test("fb20261226b: the clear button is not covered by the ZIP field beside it", async ({
  page,
}) => {
  await addFiles(page, "badge.png");
  await page.getByRole("button", { name: "全部清掉" }).click({ timeout: 5000 });
  await expect(page.locator("#sheet li")).toHaveCount(0);
});

test("removing transparent edges only touches images that have them", async ({ page }) => {
  await addFiles(page, "badge.png", "photo.jpg");
  await page.getByRole("button", { name: "去透明邊" }).click();
  await expect(page.getByRole("status")).toHaveText("去掉了 1 張的透明邊");
  await page.getByRole("button", { name: "裁切 badge.png" }).click();
  const width = Number(await page.getByLabel("寬").inputValue());
  expect(width).toBeGreaterThanOrEqual(360);
  expect(width).toBeLessThan(372);
});

test("choosing another part of a video changes what is encoded", async ({ page }) => {
  await addFiles(page, "clip.webm");
  await page.getByRole("button", { name: "裁切 clip.webm" }).click();
  await page.locator("#length").fill("1.5");
  await page.locator("#start").fill("3");
  await expect(page.locator("#start-value")).toHaveText("3.0");
  await page.getByRole("button", { name: "完成" }).click();
  const { bytes } = await takeAll(page, 1);
  const video = await inspectVideo(bytes);
  expect(video.duration).toBeCloseTo(1.5, 1);
  expect(video).toMatchObject({ width: 512, height: 288 });
});

test("fb20261225b: a screen reader can tell the two trim sliders apart", async ({ page }) => {
  await addFiles(page, "clip.webm");
  await page.getByRole("button", { name: "裁切 clip.webm" }).click();
  await expect(page.getByRole("slider", { name: /^從第 .+ 秒開始/ })).toHaveId("start");
  await expect(page.getByRole("slider", { name: /^長度 .+ 秒/ })).toHaveId("length");
});

test("a broken file says so and does not hold up the rest", async ({ page }) => {
  await page.goto("/");
  await page.setInputFiles("#files", [
    { name: "broken.png", mimeType: "image/png", buffer: Buffer.from("nope") },
    { name: "broken.mp4", mimeType: "video/mp4", buffer: Buffer.from("nope") },
    { name: "photo.jpg", mimeType: "image/jpeg", buffer: await readFile(fixture("photo.jpg")) },
  ]);
  await expect(page.locator('#sheet li[data-status="failed"]')).toHaveCount(2);
  await expect(page.getByText("這個影片檔案打不開。")).toBeVisible();
  await takeAll(page, 1);
});

test("fb20261223b: a lost connection is not blamed on the file", async ({ page }) => {
  await page.route(/encode-video/, (route) => route.abort());
  await addFiles(page, "ball.gif");
  await expect(page.locator(".state")).toHaveText("網頁沒有載入完。檢查網路，重新整理後再試一次。");
});

test("cropping while a sticker is being made never keeps the old shape", async ({ page }) => {
  await addFiles(page, "clip.webm");
  await expect(page.locator('#sheet li[data-status="working"]')).toHaveCount(1);
  await page.getByRole("button", { name: "正方形" }).click();
  const { bytes } = await takeAll(page, 1);
  expect(await inspectVideo(bytes)).toMatchObject({ width: 512, height: 512 });
});

test("a ZIP is unpacked, and what cannot be used is reported", async ({ page }) => {
  await page.goto("/");
  const photo = new Uint8Array(await readFile(fixture("photo.jpg")));
  await page.setInputFiles("#zip", {
    name: "一批.zip",
    mimeType: "application/zip",
    buffer: macZip({
      "一批/photo 10.jpg": photo,
      "一批/photo 9.jpg": photo,
      "一批/說明.pdf": new Uint8Array(4),
      "__MACOSX/一批/._photo 9.jpg": new Uint8Array(4),
      "一批/.DS_Store": new Uint8Array(4),
    }),
  });
  const { bytes } = await takeAll(page, 2);
  const names = Object.keys(unzipSync(bytes)).map((name) => name.replace(/\.\w+$/, ""));
  expect(names).toEqual(["1-photo 9", "2-photo 10"]);
  await expect(page.getByRole("status")).toContainText("略過 1 個不是圖片或影片的檔案");

  const zip = { mimeType: "application/zip", name: "壞掉.zip" };
  await page.setInputFiles("#zip", { ...zip, buffer: Buffer.from("PK nope") });
  await expect(page.getByRole("status")).toHaveText("這個 ZIP 打不開，請重新壓縮一次。");
  await page.setInputFiles("#zip", {
    ...zip,
    buffer: macZip({ "a.jpg": photo }, { locked: true }),
  });
  await expect(page.getByRole("status")).toContainText("這個 ZIP 有密碼");
  await expect(page.locator("#sheet li")).toHaveCount(2);
});
