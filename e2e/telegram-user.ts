import { createHmac } from "node:crypto";

export const BOT_TOKEN = "123456:TEST-token";
export const BOT_USERNAME = "tsk_skbot";

export function initDataFor(
  id: number,
  { token = BOT_TOKEN, at = Math.floor(Date.now() / 1000) } = {},
): string {
  const fields: Record<string, string> = {
    auth_date: String(at),
    query_id: "AAE",
    signature: "ed25519-part",
    user: JSON.stringify({ id, first_name: "測試 & 測試" }),
  };
  const message = Object.keys(fields)
    .sort()
    .map((key) => `${key}=${fields[key]}`)
    .join("\n");
  const secret = createHmac("sha256", "WebAppData").update(token).digest();
  const hash = createHmac("sha256", secret).update(message).digest("hex");
  return new URLSearchParams({ ...fields, hash }).toString();
}

export const FAKE_SDK = `
  const store = (key) => JSON.parse(localStorage.getItem("cloud") ?? "{}");
  window.opened = [];
  window.Telegram = { WebApp: {
    initData: new URLSearchParams(location.hash.slice(1)).get("tgWebAppData"),
    ready() {}, expand() {}, disableVerticalSwipes() { window.swipesOff = true },
    isVersionAtLeast: () => true,
    openTelegramLink: (url) => window.opened.push(url),
    CloudStorage: {
      getKeys: (done) => done(null, Object.keys(store())),
      getItems: (keys, done) => done(null, store()),
      removeItem: (key) => { const { [key]: _, ...rest } = store(); localStorage.setItem("cloud", JSON.stringify(rest)); },
      setItem: (key, value) => localStorage.setItem("cloud", JSON.stringify({ ...store(), [key]: value })),
    },
  } };`;
