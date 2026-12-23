import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BOT_TOKEN, BOT_USERNAME, initDataFor } from "../e2e/telegram-user";
import worker from "../worker/index";

const env = {
  BOT_TOKEN,
  BOT_USERNAME,
  ALLOWED_ORIGIN: "https://linzeyan.github.io",
  TELEGRAM_API: "https://api.telegram.org",
  LIMITER: { limit: vi.fn(async () => ({ success: true })) },
};

const telegram = vi.fn<(url: string, init: { body: FormData }) => Promise<Response>>();

const call = (path: string, body: BodyInit, initData = initDataFor(7)) =>
  worker.fetch(
    new Request(`https://worker.test${path}`, {
      method: "POST",
      headers: { authorization: `tma ${initData}` },
      body,
    }),
    env,
  );

const sticker = { file_id: "f1", format: "video", emoji: "🔥" };
const newPack = JSON.stringify({ title: "貓", stickers: [sticker] });

beforeEach(() => {
  telegram.mockImplementation(async () => Response.json({ ok: true, result: { file_id: "f1" } }));
  vi.stubGlobal("fetch", telegram);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("lets in only people whose init data Telegram signed for this bot, recently", async () => {
  const forged = initDataFor(7).replace("%22id%22%3A7", "%22id%22%3A8");
  const stale = initDataFor(7, { at: Math.floor(Date.now() / 1000) - 25 * 60 * 60 });
  const otherBot = initDataFor(7, { token: "999:other" });
  for (const initData of ["", "hash=00", forged, stale, otherBot])
    expect((await call("/packs", newPack, initData)).status).toBe(401);
  expect(telegram).not.toHaveBeenCalled();
  expect((await call("/packs", newPack)).status).toBe(200);
});

it("makes the signed-in user the owner, whatever the request says", async () => {
  await call("/packs", JSON.stringify({ title: "貓", stickers: [sticker], user_id: 999 }));
  const { body } = telegram.mock.calls[0]![1];
  expect(body.get("user_id")).toBe("7");
  expect(body.get("name")).toMatch(/^p[a-z0-9]+_[a-z0-9]+_by_tsk_skbot$/);
  expect(JSON.parse(String(body.get("stickers")))).toEqual([
    { sticker: "f1", format: "video", emoji_list: ["🔥"] },
  ]);
});

it("refuses to add to a pack somebody else made", async () => {
  const { name } = (await (await call("/packs", newPack)).json()) as { name: string };
  const add = (user: number) => call(`/packs/${name}`, JSON.stringify(sticker), initDataFor(user));
  expect((await add(7)).status).toBe(200);
  telegram.mockClear();
  expect((await add(8)).status).toBe(403);
  expect(telegram).not.toHaveBeenCalled();
});

it("turns away files larger than a sticker can be", async () => {
  expect((await call("/stickers?format=static", new Uint8Array(512_001))).status).toBe(413);
  expect((await call("/stickers?format=exe", new Uint8Array(10))).status).toBe(400);
  expect((await call("/stickers?format=static", new Uint8Array(512_000))).status).toBe(200);
});

it("passes on Telegram's reason and how long to wait, never the token", async () => {
  telegram.mockImplementation(async () =>
    Response.json({
      ok: false,
      error_code: 429,
      description: "Too Many Requests: retry after 9",
      parameters: { retry_after: 9 },
    }),
  );
  const limited = await call("/packs", newPack);
  expect(limited.status).toBe(429);
  expect(await limited.json()).toMatchObject({ retryAfter: 9 });
  telegram.mockRejectedValue(new Error(`connect failed: /bot${BOT_TOKEN}/x`));
  const broken = await call("/packs", newPack);
  expect(broken.status).toBe(502);
  expect(await broken.text()).not.toContain(BOT_TOKEN);
});

it("limits each user separately", async () => {
  env.LIMITER.limit.mockResolvedValueOnce({ success: false });
  expect((await call("/packs", newPack)).status).toBe(429);
  expect(env.LIMITER.limit).toHaveBeenCalledWith({ key: "7" });
});

it("answers the browser's preflight for the site only", async () => {
  const reply = await worker.fetch(
    new Request("https://worker.test/packs", { method: "OPTIONS" }),
    env,
  );
  expect(reply.status).toBe(204);
  expect(reply.headers.get("access-control-allow-origin")).toBe("https://linzeyan.github.io");
  expect(reply.headers.get("access-control-allow-headers")).toContain("authorization");
});
