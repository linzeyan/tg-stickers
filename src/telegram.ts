interface CloudStorage {
  getKeys(done: (error: string | null, keys?: string[]) => void): void;
  getItems(
    keys: string[],
    done: (error: string | null, values?: Record<string, string>) => void,
  ): void;
  setItem(key: string, value: string, done?: (error: string | null) => void): void;
  removeItem(key: string): void;
}

export interface WebApp {
  initData: string;
  CloudStorage: CloudStorage;
  ready(): void;
  expand(): void;
  isVersionAtLeast(version: string): boolean;
  disableVerticalSwipes(): void;
  openTelegramLink(url: string): void;
}

export const API_URL: string = import.meta.env.VITE_API_URL ?? "";
export const BOT_URL = "https://t.me/tsk_skbot";
export const inTelegram = API_URL !== "" && location.hash.includes("tgWebAppData=");

export async function loadTelegram(): Promise<WebApp> {
  await new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://telegram.org/js/telegram-web-app.js?65";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("telegram-web-app.js did not load"));
    document.head.append(script);
  });
  const app = (globalThis as unknown as { Telegram: { WebApp: WebApp } }).Telegram.WebApp;
  app.ready();
  app.expand();
  if (app.isVersionAtLeast("7.7")) app.disableVerticalSwipes();
  return app;
}
