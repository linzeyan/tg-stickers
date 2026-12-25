import { matchEmoji, readBatch } from "./batch";
import { download } from "./download";
import { createEditor } from "./editor";
import { loadNames } from "./emoji";
import { centeredRatio, fullRect, rescale } from "./geometry";
import { API_URL, BOT_URL, inTelegram, loadTelegram } from "./telegram";
import {
  contentCrop,
  convert,
  createItem,
  drawThumb,
  loadItem,
  messageOf,
  setCrop,
  type Item,
} from "./item";
import type { createPackDialog } from "./pack-dialog";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const drop = $("drop");
const files = $<HTMLInputElement>("files");
const zip = $<HTMLInputElement>("zip");
const work = $("work");
const sheet = $("sheet");
const bar = $("bar");
const status = $("status");
const action = $<HTMLButtonElement>("action");

const THUMB = 320;
const PACK_TITLE = "我的貼圖";
let items: Item[] = [];
let tiles = new Map<number, HTMLElement>();
const pictures = new WeakMap<HTMLElement, Pick<Item, "poster" | "crop">>();
const lanes = [Promise.resolve(), Promise.resolve()];
let opening = 0;
let pumping = false;
let message = "";
let packTitle = PACK_TITLE;
let pack: ReturnType<typeof createPackDialog> | null = null;
let connection = inTelegram ? "正在連接 Telegram" : "";

const editable = () => items.filter((item) => item.poster);
const usable = () => items.filter((item) => item.status !== "failed" && !item.pack);

function discard(item: Item) {
  item.making?.abort();
  if (item.poster) item.poster.width = 0;
  tiles.get(item.id)!.querySelector("canvas")!.width = 0;
}

function createTile(item: Item): HTMLElement {
  const tile = document.createElement("li");
  tile.innerHTML = `
    <button type="button" class="sticker"><span class="paper"><canvas></canvas><span class="peel"></span></span
      ><svg class="icon crop" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3v14h14M3 7h14v14" /></svg></button>
    <button type="button" class="icon-button remove">
      <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
    </button>
    <p class="name"></p>
    <p class="state"></p>`;
  tile.querySelector(".name")!.textContent = item.file.name;
  tile.querySelector(".sticker")!.setAttribute("aria-label", `裁切 ${item.file.name}`);
  tile.querySelector(".remove")!.setAttribute("aria-label", `移除 ${item.file.name}`);
  tile.querySelector(".sticker")!.addEventListener("click", () => editor.open(item));
  tile.querySelector(".remove")!.addEventListener("click", () => {
    discard(item);
    items = items.filter((other) => other !== item);
    tiles.delete(item.id);
    tile.remove();
    message = "";
    render();
  });
  return tile;
}

function describe(item: Item): string {
  if (item.status === "loading") return "讀取中";
  if (item.status === "failed") return item.error;
  if (item.status === "working") return "製作中";
  if (item.pack) return "已放進貼圖包";
  const parts = [item.result?.note];
  if (item.animated) parts.push(`動態 ${item.length.toFixed(1)} 秒`);
  return [item.emoji, parts.filter(Boolean).join("，")].filter(Boolean).join(" ");
}

function paint(item: Item) {
  const tile = tiles.get(item.id);
  if (!tile) return;
  tile.dataset.status = item.status;
  tile.classList.toggle("packed", item.pack !== "");
  tile.querySelector(".state")!.textContent = describe(item);
  tile.querySelector<HTMLButtonElement>(".sticker")!.disabled = !item.poster;
  const shown = pictures.get(tile);
  if (shown?.poster === item.poster && shown.crop === item.crop) return;
  pictures.set(tile, { poster: item.poster, crop: item.crop });
  drawThumb(item, tile.querySelector("canvas")!, THUMB);
}

function actionText(count: number): string {
  if (!inTelegram) return `下載 ${count} 張`;
  if (count === 0) return "再做一包";
  const aim = pack?.aim();
  return aim ? `加進「${aim.title}」（${count} 張）` : `放進貼圖包（${count} 張）`;
}

function render() {
  const any = items.length > 0;
  document.body.classList.toggle("has-items", any);
  work.hidden = !any;
  bar.hidden = !any && !opening && !message;
  $("drop-title").textContent = any ? "再加檔案" : "選擇圖片或影片";
  $("zip-title").textContent = any ? "ZIP" : "上傳 ZIP";
  const wanted = usable();
  const ready = wanted.filter((item) => item.result).length;
  const making = ready < wanted.length;
  const packed = items.filter((item) => item.pack).length;
  action.hidden = wanted.length === 0 && packed === 0;
  action.disabled = opening > 0 || making || connection !== "";
  action.textContent = actionText(wanted.length);
  const failed = items.filter((item) => item.status === "failed").length;
  status.textContent = opening
    ? "正在打開檔案"
    : making
      ? `正在製作第 ${ready + 1} 張，共 ${wanted.length} 張`
      : message ||
        (any && connection) ||
        (packed && !wanted.length
          ? "都放進貼圖包了。"
          : [failed && `${failed} 個做不出來。`, ready && "做好了。點圖片可以裁切。"]
              .filter(Boolean)
              .join(""));
}

async function pump() {
  if (pumping) return;
  pumping = true;
  for (;;) {
    const item = !editor.isOpen() && items.find(({ status }) => status === "ready");
    if (!item) break;
    const done = convert(item);
    paint(item);
    render();
    await done;
    paint(item);
  }
  pumping = false;
  render();
}

function changed(item: Item) {
  message = "";
  paint(item);
  render();
}

function addItem(file: File): Item {
  const item = createItem(file);
  const tile = createTile(item);
  items.push(item);
  tiles.set(item.id, tile);
  sheet.append(tile);
  paint(item);
  const lane = item.id % lanes.length;
  lanes[lane] = lanes[lane]!.then(async () => {
    if (!tiles.has(item.id)) return;
    await loadItem(item, !editor.isOpen());
    paint(item);
    render();
    void pump();
  });
  return item;
}

async function add(list: Iterable<File>) {
  const given = [...list];
  if (!given.length) return;
  message = "";
  opening++;
  render();
  try {
    const batch = await readBatch(given);
    if (batch.title && packTitle === PACK_TITLE) packTitle = batch.title;
    const added = batch.files.map(addItem);
    render();
    const guided = batch.zipped || batch.lists.length > 0;
    const names = await loadNames().catch((error) => {
      if (guided) throw error;
      return new Map<string, string>();
    });
    const { emojis, unknown } = matchEmoji(batch, names);
    for (const [index, item] of added.entries()) {
      item.emoji ||= emojis[index] ?? "";
      paint(item);
    }
    const matched = added.filter((item) => item.emoji).length;
    message = [
      batch.zipped && !added.length && "這個 ZIP 裡沒有圖片或影片。",
      guided && added.length && matched === added.length && `${matched} 張都配好 emoji 了。`,
      guided &&
        matched < added.length &&
        `${matched} 張配好 emoji，另外 ${added.length - matched} 張先用 😀。`,
      unknown.length &&
        `清單有 ${unknown.length} 行對不上：${unknown.slice(0, 2).join("、")}${unknown.length > 2 ? "…" : ""}。`,
      batch.skipped && added.length && `略過 ${batch.skipped} 個不是圖片或影片的檔案。`,
    ]
      .filter(Boolean)
      .join("");
  } catch (error) {
    message = messageOf(error);
  }
  opening--;
  render();
}

function clear() {
  items.forEach(discard);
  items = [];
  tiles = new Map();
  sheet.replaceChildren();
  message = "";
  packTitle = PACK_TITLE;
  pack?.forgetAim();
  render();
  scrollTo(0, 0);
  files.focus();
}

const editor = createEditor({
  items: editable,
  changed,
  applyToAll(from) {
    for (const item of editable()) {
      if (item === from) continue;
      setCrop(item, rescale(from.crop, from, item), "free");
      paint(item);
    }
    message = `已套用到 ${editable().length} 張`;
    render();
  },
  closed: () => void pump(),
});

work.addEventListener("click", (event) => {
  const mode = (event.target as HTMLElement).closest<HTMLElement>("[data-crop]")?.dataset.crop;
  if (!mode) return;
  let trimmed = 0;
  for (const item of editable()) {
    if (mode === "full") setCrop(item, fullRect(item), "free");
    if (mode === "square") setCrop(item, centeredRatio(item, 1), "square");
    if (mode === "content") {
      const crop = contentCrop(item);
      if (!crop) continue;
      setCrop(item, crop, "free");
      trimmed++;
    }
    paint(item);
  }
  message =
    mode !== "content"
      ? ""
      : trimmed
        ? `去掉了 ${trimmed} 張的透明邊`
        : "這批圖片沒有透明邊可以去掉";
  render();
  void pump();
});

action.addEventListener("click", () => {
  if (inTelegram) return usable().length ? pack!.show() : clear();
  download(items).catch((error) => {
    message = messageOf(error);
    render();
  });
  $<HTMLDetailsElement>("guide").open = true;
});

$("clear").addEventListener("click", clear);

for (const input of [files, zip]) {
  input.addEventListener("change", () => {
    void add([...(input.files ?? [])]);
    input.value = "";
  });
}
files.addEventListener("cancel", () => {
  if (!items.length) pack?.forgetAim();
});
addEventListener("paste", (event) => void add(event.clipboardData?.files ?? []));
addEventListener("dragover", (event) => {
  event.preventDefault();
  drop.classList.add("over");
});
addEventListener("dragleave", (event) => {
  if (!event.relatedTarget) drop.classList.remove("over");
});
addEventListener("drop", (event) => {
  event.preventDefault();
  drop.classList.remove("over");
  void add(event.dataTransfer?.files ?? []);
});

$("bot-hint").hidden = API_URL === "" || inTelegram;
$<HTMLAnchorElement>("bot-link").href = BOT_URL;

if (inTelegram) {
  $("guide").hidden = true;
  $("privacy").textContent = "在你的裝置上製作，放進貼圖包時才傳給 Telegram。";
  try {
    const [app, { createPackDialog }] = await Promise.all([
      loadTelegram(),
      import("./pack-dialog"),
    ]);
    pack = createPackDialog(app, {
      waiting: usable,
      title: () => packTitle,
      pick: () => files.click(),
      clear,
      changed() {
        items.forEach(paint);
        render();
      },
    });
    connection = "";
  } catch {
    connection = "連不上 Telegram。關掉後從聊天室重新打開。";
  }
  render();
}
