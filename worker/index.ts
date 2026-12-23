interface Env {
  BOT_TOKEN: string;
  BOT_USERNAME: string;
  ALLOWED_ORIGIN: string;
  TELEGRAM_API: string;
  LIMITER: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

interface InputSticker {
  file_id: string;
  format: string;
  emoji: string;
}

const MAX_AGE_SECONDS = 24 * 60 * 60;
const MAX_UPLOAD_BYTES = 512_000;
const FORMATS: Record<string, string> = { static: "webp", video: "webm" };

class HttpError extends Error {
  status: number;
  retryAfter?: number;
  constructor(status: number, message: string, retryAfter?: number) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

const encoder = new TextEncoder();

const hmacKey = (secret: BufferSource) =>
  crypto.subtle.importKey("raw", secret, { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);

const sign = async (secret: BufferSource, message: string) =>
  crypto.subtle.sign("HMAC", await hmacKey(secret), encoder.encode(message));

async function authenticate(request: Request, env: Env): Promise<number> {
  const [scheme, initData = ""] = (request.headers.get("authorization") ?? "").split(/ (.*)/s);
  const fields = new URLSearchParams(initData);
  const hash = fields.get("hash") ?? "";
  fields.delete("hash");
  if (scheme !== "tma" || !/^[0-9a-f]{64}$/.test(hash)) throw new HttpError(401, "UNAUTHORIZED");
  const message = [...fields]
    .map(([key, value]) => `${key}=${value}`)
    .sort()
    .join("\n");
  const secret = await sign(encoder.encode("WebAppData"), env.BOT_TOKEN);
  const expected = Uint8Array.from(hash.match(/../g)!, (byte) => parseInt(byte, 16));
  const valid = await crypto.subtle.verify(
    "HMAC",
    await hmacKey(secret),
    expected,
    encoder.encode(message),
  );
  const age = Date.now() / 1000 - Number(fields.get("auth_date"));
  if (!valid || !(age < MAX_AGE_SECONDS)) throw new HttpError(401, "UNAUTHORIZED");
  const id: unknown = JSON.parse(fields.get("user") ?? "{}").id;
  if (typeof id !== "number") throw new HttpError(401, "UNAUTHORIZED");
  return id;
}

async function telegram<T>(env: Env, method: string, body: FormData): Promise<T> {
  const response = await fetch(`${env.TELEGRAM_API}/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    body,
  }).catch(() => null);
  const reply: {
    ok: boolean;
    result: T;
    description: string;
    error_code: number;
    parameters?: { retry_after?: number };
  } | null = await response?.json().catch(() => null);
  if (!reply) throw new HttpError(502, "TELEGRAM_UNREACHABLE");
  if (reply.ok) return reply.result;
  const status = reply.error_code === 429 ? 429 : reply.error_code === 400 ? 400 : 502;
  throw new HttpError(status, reply.description, reply.parameters?.retry_after);
}

function form(fields: Record<string, string | number | Blob>): FormData {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields))
    if (value instanceof Blob) body.append(key, value, `sticker.${value.type.split("/")[1]}`);
    else body.append(key, String(value));
  return body;
}

const base36 = (bytes: Uint8Array) =>
  bytes.reduce((total, byte) => total * 256 + byte, 0).toString(36);

const ownerSuffix = async (env: Env, user: number) => {
  const tag = await sign(encoder.encode(env.BOT_TOKEN), `pack-owner:${user}`);
  return `_${base36(new Uint8Array(tag, 0, 4))}_by_${env.BOT_USERNAME}`;
};

function inputSticker(sticker: InputSticker) {
  if (!sticker?.file_id || !(sticker.format in FORMATS) || !sticker.emoji)
    throw new HttpError(400, "BAD_STICKER");
  return { sticker: sticker.file_id, format: sticker.format, emoji_list: [sticker.emoji] };
}

async function upload(request: Request, env: Env, user: number, format: string | null) {
  const extension = FORMATS[format ?? ""];
  if (!extension) throw new HttpError(400, "BAD_FORMAT");
  if (Number(request.headers.get("content-length")) > MAX_UPLOAD_BYTES)
    throw new HttpError(413, "FILE_TOO_BIG");
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > MAX_UPLOAD_BYTES) throw new HttpError(413, "FILE_TOO_BIG");
  const type = `${format === "video" ? "video" : "image"}/${extension}`;
  const { file_id } = await telegram<{ file_id: string }>(
    env,
    "uploadStickerFile",
    form({ user_id: user, sticker_format: format!, sticker: new Blob([bytes], { type }) }),
  );
  return { file_id };
}

async function createPack(request: Request, env: Env, user: number) {
  const { title, stickers }: { title: string; stickers: InputSticker[] } = await request.json();
  if (typeof title !== "string" || !title.trim() || !Array.isArray(stickers))
    throw new HttpError(400, "BAD_PACK");
  const random = base36(crypto.getRandomValues(new Uint8Array(4)));
  const name = `p${random}${await ownerSuffix(env, user)}`;
  await telegram(
    env,
    "createNewStickerSet",
    form({
      user_id: user,
      name,
      title: title.trim(),
      stickers: JSON.stringify(stickers.map(inputSticker)),
    }),
  );
  return { name };
}

async function addToPack(request: Request, env: Env, user: number, name: string) {
  if (!name.endsWith(await ownerSuffix(env, user))) throw new HttpError(403, "NOT_YOUR_PACK");
  const sticker = inputSticker(await request.json());
  await telegram(
    env,
    "addStickerToSet",
    form({ user_id: user, name, sticker: JSON.stringify(sticker) }),
  );
  return { name };
}

async function route(request: Request, env: Env) {
  const url = new URL(request.url);
  if (request.method !== "POST") throw new HttpError(404, "NOT_FOUND");
  const user = await authenticate(request, env);
  const { success } = await env.LIMITER.limit({ key: String(user) });
  if (!success) throw new HttpError(429, "RATE_LIMITED", 20);
  if (url.pathname === "/stickers")
    return upload(request, env, user, url.searchParams.get("format"));
  if (url.pathname === "/packs") return createPack(request, env, user);
  const pack = /^\/packs\/(\w{1,64})$/.exec(url.pathname);
  if (pack) return addToPack(request, env, user, pack[1]!);
  throw new HttpError(404, "NOT_FOUND");
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const headers = {
      "access-control-allow-origin": env.ALLOWED_ORIGIN,
      "access-control-allow-headers": "authorization, content-type",
      "access-control-max-age": "86400",
    };
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    try {
      return Response.json(await route(request, env), { headers });
    } catch (error) {
      const known = error instanceof HttpError;
      if (!known) console.error(error instanceof Error ? error.name : "unknown error");
      return Response.json(
        known ? { error: error.message, retryAfter: error.retryAfter } : { error: "BAD_REQUEST" },
        { status: known ? error.status : 400, headers },
      );
    }
  },
};
