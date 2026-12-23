import { expect, test, type Page } from "@playwright/test";
import { FAKE_SDK, initDataFor } from "./telegram-user";

async function openInTelegram(page: Page, user: number, names: string[]) {
  await page.route("https://telegram.org/js/telegram-web-app.js*", (route) =>
    route.fulfill({ contentType: "text/javascript", body: FAKE_SDK }),
  );
  await page.goto(`/#tgWebAppData=${encodeURIComponent(initDataFor(user))}`);
  await page.waitForFunction(() => "swipesOff" in window);
  await page.setInputFiles(
    "#files",
    names.map((name) => `e2e/fixtures/${name}`),
  );
  await page.getByRole("button", { name: `製作 ${names.length} 張貼圖` }).click();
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
  await openInTelegram(page, user, ["badge.png", "ball.gif", "clip.webm"]);
  await expect(page.locator("#privacy")).not.toContainText("不會上傳");
  await page.getByLabel("貼圖包名稱").fill("我的貼圖");
  await page.getByRole("button", { name: "🔥" }).click();
  await page.getByLabel("其他").fill("🦄");
  await page.getByRole("button", { name: "用 3 張建立貼圖包" }).click();
  await expect(page.locator("#pack-status")).toHaveText("「我的貼圖」做好了，共 3 張");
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

test("a later batch can go into the same pack, and a failure can be retried", async ({
  page,
}, info) => {
  const user = userFor(info.project.name, 2);
  await openInTelegram(page, user, ["badge.png"]);
  await page.getByLabel("貼圖包名稱").fill("會長大的包");
  await page.getByRole("button", { name: "用 1 張建立貼圖包" }).click();
  await expect(page.locator("#pack-status")).toContainText("做好了");

  await page.reload();
  await page.waitForFunction(() => "swipesOff" in window);
  await page.setInputFiles("#files", ["e2e/fixtures/photo.jpg", "e2e/fixtures/ball.gif"]);
  await page.getByRole("button", { name: "製作 2 張貼圖" }).click();
  await page.getByRole("button", { name: "放進貼圖包（2 張）" }).click();
  await page.getByLabel("放到哪裡").selectOption({ label: "會長大的包" });
  await page.route("http://localhost:5197/packs/*", (route) => route.abort(), { times: 1 });
  await page.getByRole("button", { name: "加進 2 張" }).click();
  await expect(page.locator("#pack-status")).toHaveText("連線斷了，檢查網路後再試一次。");
  await page.getByRole("button", { name: "加進 2 張" }).click();
  await expect(page.locator("#pack-status")).toHaveText("「會長大的包」加了 2 張");
  const packs = await packsOf(page, user);
  expect(packs).toHaveLength(1);
  expect(packs[0]!.stickers).toHaveLength(3);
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
  await page.getByRole("button", { name: "製作 1 張貼圖" }).click();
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
  await page.getByRole("button", { name: "製作 1 張貼圖" }).click();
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
