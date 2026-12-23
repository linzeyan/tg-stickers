import { UserError } from "./source";
import { API_URL, type WebApp } from "./telegram";

export interface Pack {
  name: string;
  title: string;
}

export interface Entry {
  blob: Blob;
  emoji: string;
}

export const MAX_PACK = 120;
const MAX_FIRST = 50;

const REASONS: [RegExp, string][] = [
  [/UNAUTHORIZED/, "這個畫面開太久了。關掉後從聊天室重新打開，再試一次。"],
  [/STICKERS_TOO_MUCH/, `這個貼圖包滿了，最多 ${MAX_PACK} 張。`],
  [/STICKERSET_INVALID/, "找不到這個貼圖包，可能已經刪掉了。"],
  [/PEER_ID_INVALID|user not found|blocked/i, "先回聊天室按「開始」，再試一次。"],
  [/TELEGRAM_UNREACHABLE/, "連不上 Telegram，等一下再試。"],
];

export function createPacks(app: WebApp) {
  const uploaded = new WeakMap<Blob, string>();
  const placed = new Map<string, WeakSet<Blob>>();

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
      const reason = REASONS.find(([pattern]) => pattern.test(reply.error));
      throw new UserError(reason?.[1] ?? `Telegram 沒有收下：${reply.error}`);
    }
  }

  const formatOf = (blob: Blob) => (blob.type.startsWith("video/") ? "video" : "static");
  const describe = ({ blob, emoji }: Entry) => ({
    file_id: uploaded.get(blob)!,
    format: formatOf(blob),
    emoji,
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

    missing: (target: Pack | null, entries: Entry[]) =>
      entries.filter(({ blob }) => !target || !placed.get(target.name)?.has(blob)),

    async place(
      target: Pack | null,
      title: string,
      entries: Entry[],
      progress: (text: string) => void,
      created: (pack: Pack) => void,
    ): Promise<Pack> {
      for (const [index, { blob }] of entries.entries()) {
        progress(`正在上傳第 ${index + 1} 張，共 ${entries.length} 張`);
        if (uploaded.has(blob)) continue;
        const { file_id } = await call<{ file_id: string }>(
          `/stickers?format=${formatOf(blob)}`,
          blob,
        );
        uploaded.set(blob, file_id);
      }
      let pack = target;
      let rest = entries;
      if (!pack) {
        progress("正在建立貼圖包");
        const first = entries.slice(0, MAX_FIRST);
        const { name } = await call<{ name: string }>("/packs", {
          title,
          stickers: first.map(describe),
        });
        pack = { name, title };
        app.CloudStorage.setItem(name, title);
        placed.set(name, new WeakSet(first.map(({ blob }) => blob)));
        created(pack);
        rest = entries.slice(MAX_FIRST);
      }
      const inside = placed.get(pack.name) ?? new WeakSet<Blob>();
      placed.set(pack.name, inside);
      for (const [index, entry] of rest.entries()) {
        progress(`正在放進第 ${index + 1} 張，共 ${rest.length} 張`);
        await call(`/packs/${pack.name}`, describe(entry));
        inside.add(entry.blob);
      }
      return pack;
    },
  };
}
