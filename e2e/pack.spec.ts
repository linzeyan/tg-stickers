import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { macZip } from "./mac-zip";
import { FAKE_SDK, initDataFor } from "./telegram-user";

async function openInTelegram(page: Page, user: number) {
  await page.route("https://telegram.org/js/telegram-web-app.js*", (route) =>
    route.fulfill({ contentType: "text/javascript", body: FAKE_SDK }),
  );
  await page.goto(`/#tgWebAppData=${encodeURIComponent(initDataFor(user))}`);
  await page.waitForFunction(() => "swipesOff" in window);
}

async function openPack(page: Page, user: number, names: string[]) {
  await openInTelegram(page, user);
  await page.setInputFiles(
    "#files",
    names.map((name) => `e2e/fixtures/${name}`),
  );
  await page.getByRole("button", { name: `放進貼圖包（${names.length} 張）` }).click();
}

interface Saved {
  name: string;
  user: string;
  title: string;
  stickers: { format: string; emoji_list: string[] }[];
}

const packsOf = async (page: Page, user: number) =>
  ((await (await page.request.get("http://localhost:5196/packs")).json()) as Saved[]).filter(
    (pack) => pack.user === String(user),
  );

const userFor = (project: string, n: number) => (project === "webkit" ? 2000 : 1000) + n;

test("a mixed batch becomes a sticker pack without leaving Telegram", async ({ page }, info) => {
  const user = userFor(info.project.name, 1);
  await openPack(page, user, ["badge.png", "ball.gif", "clip.webm"]);
  await expect(page.locator("#privacy")).not.toContainText("不會上傳");
  await page.getByRole("button", { name: /第 1 張/ }).click();
  await page.getByRole("button", { name: "🔥" }).click();
  await page.getByLabel("其他").fill("🦄");
  await page.getByRole("button", { name: "選好了" }).click();
  await page.getByRole("button", { name: "用 3 張建立貼圖包" }).click();
  await expect(page.getByRole("heading", { name: "「我的貼圖」做好了" })).toBeVisible();
  const [pack] = await packsOf(page, user);
  expect(pack!.title).toBe("我的貼圖");
  expect(pack!.stickers.map((s) => [s.format, ...s.emoji_list])).toEqual([
    ["static", "🔥"],
    ["video", "🦄"],
    ["video", "😀"],
  ]);
  await page.getByRole("button", { name: "在 Telegram 打開" }).click();
  expect(await page.evaluate(() => (window as unknown as { opened: string[] }).opened)).toEqual([
    `https://t.me/addstickers/${pack!.name}`,
  ]);
});

test("a pack made before is on the first screen, and a failure can be retried", async ({
  page,
}, info) => {
  const user = userFor(info.project.name, 2);
  await openPack(page, user, ["badge.png"]);
  await page.getByLabel("貼圖包名稱").fill("會長大的包");
  await page.getByRole("button", { name: "用 1 張建立貼圖包" }).click();
  await expect(page.locator("#pack-finish-title")).toContainText("做好了");

  await page.reload();
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("button", { name: "加貼圖到「會長大的包」" }).click(),
  ]);
  await chooser.setFiles(["e2e/fixtures/photo.jpg", "e2e/fixtures/ball.gif"]);
  await page.getByRole("button", { name: "加進「會長大的包」（2 張）" }).click();
  await page.route("http://localhost:5197/packs/*", (route) => route.abort(), { times: 1 });
  await page.getByRole("button", { name: "加進 2 張" }).click();
  await expect(page.locator("#pack-status")).toHaveText("連線斷了，檢查網路後再試一次。");
  await page.getByRole("button", { name: "加進 2 張" }).click();
  await expect(page.locator("#pack-finish-title")).toHaveText("加進「會長大的包」了");
  const packs = await packsOf(page, user);
  expect(packs).toHaveLength(1);
  expect(packs[0]!.stickers).toHaveLength(3);
});

test("fb20261225a: stickers already in a pack are not offered again", async ({ page }, info) => {
  const user = userFor(info.project.name, 3);
  await openPack(page, user, ["badge.png"]);
  await page.getByRole("button", { name: "用 1 張建立貼圖包" }).click();
  await expect(page.locator("#pack-finish-title")).toContainText("做好了");
  await page.locator("#pack-close").click();
  await expect(page.locator("#action")).toHaveText("再做一包");

  await page.setInputFiles("#files", "e2e/fixtures/photo.jpg");
  await page.getByRole("button", { name: "加進「我的貼圖」（1 張）" }).click();
  await page.getByRole("button", { name: "加進 1 張" }).click();
  await expect(page.locator("#pack-finish-title")).toContainText("加進「我的貼圖」了");
  const packs = await packsOf(page, user);
  expect(packs.map(({ stickers }) => stickers.length)).toEqual([2]);
  await page.locator("#pack-again").click();
  await expect(page.locator("#sheet li")).toHaveCount(0);
  await expect(page.locator("#drop-title")).toHaveText("選擇圖片或影片");
});

test("a ZIP made on a Mac brings its own emoji, order and pack name", async ({ page }, info) => {
  const user = userFor(info.project.name, 4);
  const image = new Uint8Array(await readFile("e2e/fixtures/badge.png"));
  await openInTelegram(page, user);
  await page.setInputFiles("#zip", {
    name: "辦公室貓咪.zip",
    mimeType: "application/zip",
    buffer: macZip({
      "10-joy.png": image,
      "2 😎.png": image,
      "3 生氣.png": image,
      "IMG_4.png": image,
      "IMG_5.png": image,
      "清單.txt": new TextEncoder().encode("IMG_4.png 🐼\n3 生氣.png fire\n不見了.png 😎\n"),
    }),
  });
  await expect(page.getByRole("status").first()).toHaveText(
    "4 張配好 emoji，另外 1 張先用 😀。清單有 1 行對不上：不見了.png 😎。",
  );
  await page.getByRole("button", { name: "放進貼圖包（5 張）" }).click();
  await page.getByRole("button", { name: "用 5 張建立貼圖包" }).click();
  await expect(page.locator("#pack-finish-title")).toHaveText("「辦公室貓咪」做好了");
  const [pack] = await packsOf(page, user);
  expect(pack!.stickers.flatMap((sticker) => sticker.emoji_list)).toEqual([
    "😎",
    "🔥",
    "😂",
    "🐼",
    "😀",
  ]);
});

test("what does not fit in one pack goes into the next one", async ({ page }, info) => {
  const user = userFor(info.project.name, 5);
  const image = new Uint8Array(await readFile("e2e/fixtures/badge.png"));
  await openInTelegram(page, user);
  const files = Object.fromEntries(Array.from({ length: 122 }, (_, i) => [`${i}.png`, image]));
  await page.setInputFiles("#zip", {
    name: "很多.zip",
    mimeType: "application/zip",
    buffer: macZip(files),
  });
  await page.getByRole("button", { name: "放進貼圖包（122 張）" }).click({ timeout: 30_000 });
  await page.getByRole("button", { name: "用 120 張建立貼圖包" }).click();
  await page.getByRole("button", { name: "放剩下的 2 張" }).click({ timeout: 20_000 });
  await expect(page.getByLabel("貼圖包名稱")).toHaveValue("很多 2");
  await page.getByRole("button", { name: "用 2 張建立貼圖包" }).click();
  await expect(page.locator("#pack-finish-title")).toHaveText("「很多 2」做好了");
  const packs = await packsOf(page, user);
  expect(packs.map(({ stickers }) => stickers.length)).toEqual([120, 2]);
});

test("a pack deleted in Telegram is dropped from the list", async ({ page }, info) => {
  await openInTelegram(page, userFor(info.project.name, 6));
  await page.evaluate(() => localStorage.setItem("cloud", '{"p1_x_by_tsk_skbot":"刪掉的包"}'));
  await page.reload();
  const row = page.getByRole("button", { name: "加貼圖到「刪掉的包」" });
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), row.click()]);
  await chooser.setFiles("e2e/fixtures/badge.png");
  await page.getByRole("button", { name: "加進「刪掉的包」（1 張）" }).click();
  await page.route("http://localhost:5197/packs/*", (route) =>
    route.fulfill({ status: 400, json: { error: "Bad Request: STICKERSET_INVALID" } }),
  );
  await page.getByRole("button", { name: "加進 1 張" }).click();
  await expect(page.locator("#pack-status")).toContainText("可能已經刪掉了");
  await expect(page.getByRole("button", { name: "用 1 張建立貼圖包" })).toBeEnabled();
  await page.reload();
  await page.waitForFunction(() => "swipesOff" in window);
  await expect(page.locator("#drop-title")).toBeVisible();
  await expect(row).toHaveCount(0);
});

test("fb20261223a: the pack button waits for Telegram instead of downloading", async ({ page }) => {
  let connect = () => {};
  const held = new Promise<void>((resolve) => (connect = resolve));
  await page.route("https://telegram.org/js/telegram-web-app.js*", async (route) => {
    await held;
    await route.fulfill({ contentType: "text/javascript", body: FAKE_SDK });
  });
  await page.goto(`/#tgWebAppData=${encodeURIComponent(initDataFor(1))}`, {
    waitUntil: "domcontentloaded",
  });
  await page.setInputFiles("#files", "e2e/fixtures/badge.png");
  const put = page.getByRole("button", { name: "放進貼圖包（1 張）" });
  await expect(put).toBeDisabled();
  await expect(page.locator("#status")).toHaveText("正在連接 Telegram");
  connect();
  await put.click();
  await expect(page.getByLabel("貼圖包名稱")).toBeVisible();
});

test("says so when Telegram cannot be reached", async ({ page }) => {
  await page.route("https://telegram.org/js/telegram-web-app.js*", (route) => route.abort());
  await page.goto(`/#tgWebAppData=${encodeURIComponent(initDataFor(1))}`);
  await page.setInputFiles("#files", "e2e/fixtures/badge.png");
  await expect(page.locator("#status")).toHaveText("連不上 Telegram。關掉後從聊天室重新打開。");
});

test("the ordinary web page never loads Telegram's script", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await page.goto("/");
  await expect(page.getByRole("link", { name: "@tsk_skbot" })).toHaveAttribute(
    "href",
    "https://t.me/tsk_skbot",
  );
  expect(requests.filter((url) => !url.startsWith("http://localhost:5198"))).toEqual([]);
});
