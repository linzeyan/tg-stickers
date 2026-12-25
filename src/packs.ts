import { DEFAULT_EMOJI } from "./emoji";
import type { Item } from "./item";
import { UserError } from "./source";
import { API_URL, type WebApp } from "./telegram";

export interface Pack {
  name: string;
  title: string;
}

export const MAX_PACK = 120;
const MAX_FIRST = 50;

export class PackGone extends UserError {}

const REASONS: [RegExp, string][] = [
  [/UNAUTHORIZED/, "這個畫面開太久了。關掉後從聊天室重新打開，再試一次。"],
  [/STICKERS_TOO_MUCH/, `這個貼圖包滿了，最多 ${MAX_PACK} 張。`],
  [/PEER_ID_INVALID|user not found|blocked/i, "先回聊天室按「開始」，再試一次。"],
  [/TELEGRAM_UNREACHABLE/, "連不上 Telegram，等一下再試。"],
];

export function createPacks(app: WebApp) {
  const uploaded = new WeakMap<Blob, string>();

  async function call<T>(path: string, body: Blob | object): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(API_URL + path, {
        method: "POST",
        headers: { authorization: `tma ${app.initData}` },
        body: body instanceof Blob ? body : JSON.stringify(body),
      }).catch(() => {
        throw new UserError("連線斷了，檢查網路後再試一次。");
      });
      const reply = await response.json().catch(() => ({ error: `HTTP ${response.status}` }));
      if (response.ok) return reply as T;
      if (response.status === 429 && attempt < 3 && (reply.retryAfter ?? 5) <= 60) {
        await new Promise((resolve) => setTimeout(resolve, (reply.retryAfter ?? 5) * 1000));
        continue;
      }
      if (/STICKERSET_INVALID/.test(reply.error))
        throw new PackGone("找不到這個貼圖包，可能已經刪掉了。");
      const reason = REASONS.find(([pattern]) => pattern.test(reply.error));
      throw new UserError(reason?.[1] ?? `Telegram 沒有收下：${reply.error}`);
    }
  }

  const formatOf = (blob: Blob) => (blob.type.startsWith("video/") ? "video" : "static");
  const describe = ({ result, emoji }: Item) => ({
    file_id: uploaded.get(result!.blob)!,
    format: formatOf(result!.blob),
    emoji: emoji || DEFAULT_EMOJI,
  });

  return {
    async list(): Promise<Pack[]> {
      const keys = await new Promise<string[]>((resolve) =>
        app.CloudStorage.getKeys((_, found) => resolve(found ?? [])),
      );
      if (!keys.length) return [];
      const values = await new Promise<Record<string, string>>((resolve) =>
        app.CloudStorage.getItems(keys, (_, found) => resolve(found ?? {})),
      );
      return keys.filter((name) => values[name]).map((name) => ({ name, title: values[name]! }));
    },

    forget: ({ name }: Pack) => app.CloudStorage.removeItem(name),

    async place(
      target: Pack | null,
      title: string,
      items: Item[],
      progress: (text: string) => void,
      created: (pack: Pack) => void,
    ): Promise<Pack> {
      for (const [index, { result }] of items.entries()) {
        progress(`正在上傳第 ${index + 1} 張，共 ${items.length} 張`);
        const { blob } = result!;
        if (uploaded.has(blob)) continue;
        const { file_id } = await call<{ file_id: string }>(
          `/stickers?format=${formatOf(blob)}`,
          blob,
        );
        uploaded.set(blob, file_id);
      }
      let pack = target;
      let rest = items;
      if (!pack) {
        progress("正在建立貼圖包");
        const first = items.slice(0, MAX_FIRST);
        const { name } = await call<{ name: string }>("/packs", {
          title,
          stickers: first.map(describe),
        });
        pack = { name, title };
        app.CloudStorage.setItem(name, title);
        for (const item of first) item.pack = title;
        created(pack);
        rest = items.slice(MAX_FIRST);
      }
      for (const [index, item] of rest.entries()) {
        progress(`正在放進第 ${index + 1} 張，共 ${rest.length} 張`);
        await call(`/packs/${pack.name}`, describe(item));
        item.pack = pack.title;
      }
      return pack;
    },
  };
}
