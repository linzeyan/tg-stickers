import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import worker from "../worker/index.ts";
import { BOT_TOKEN, BOT_USERNAME } from "./telegram-user.ts";

interface Sticker {
  sticker: string;
  format: string;
  emoji_list: string[];
}

const files = new Map<string, { user: string; type: string; size: number }>();
const packs = new Map<string, { user: string; title: string; stickers: Sticker[] }>();

async function toRequest(req: IncomingMessage, base: string) {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = chunks.length ? new Uint8Array(Buffer.concat(chunks)) : undefined;
  const headers = Object.entries(req.headers).map(([k, v]) => [k, String(v)] as [string, string]);
  return new Request(base + req.url, { method: req.method!, headers, body });
}

async function send(res: ServerResponse, response: Response) {
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}

const fail = (code: number, description: string) =>
  Response.json({ ok: false, error_code: code, description }, { status: code });

async function telegram(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/packs")
    return Response.json([...packs].map(([name, p]) => ({ name, ...p })));
  const [, token, method] = /^\/bot([^/]+)\/(\w+)$/.exec(url.pathname) ?? [];
  if (token !== BOT_TOKEN) return fail(401, "Unauthorized");
  const form = await request.formData();
  const text = (key: string) => String(form.get(key));
  if (method === "uploadStickerFile") {
    const file = form.get("sticker") as File;
    const id = `file${files.size + 1}`;
    files.set(id, { user: text("user_id"), type: file.type, size: file.size });
    return Response.json({ ok: true, result: { file_id: id } });
  }
  const name = text("name");
  if (method === "createNewStickerSet") {
    if (!/^[a-z](?:_?[a-z0-9])*$/i.test(name) || !name.endsWith(`_by_${BOT_USERNAME}`))
      return fail(400, "Bad Request: invalid sticker set name is specified");
    const stickers: Sticker[] = JSON.parse(text("stickers"));
    if (stickers.length < 1 || stickers.length > 50)
      return fail(400, "Bad Request: STICKERS_EMPTY");
    packs.set(name, { user: text("user_id"), title: text("title"), stickers });
    return Response.json({ ok: true, result: true });
  }
  if (method === "addStickerToSet") {
    packs.get(name)!.stickers.push(JSON.parse(text("sticker")));
    return Response.json({ ok: true, result: true });
  }
  return fail(404, "Not Found");
}

const env = {
  BOT_TOKEN,
  BOT_USERNAME,
  ALLOWED_ORIGIN: "http://localhost:5198",
  TELEGRAM_API: "http://localhost:5196",
  LIMITER: { limit: async () => ({ success: true }) },
};

createServer(async (req, res) =>
  send(res, await telegram(await toRequest(req, "http://localhost:5196"))),
).listen(5196);
createServer(async (req, res) =>
  send(res, await worker.fetch(await toRequest(req, "http://localhost:5197"), env)),
).listen(5197);
