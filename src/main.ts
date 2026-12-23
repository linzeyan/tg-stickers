import { download } from "./download";
import { createEditor } from "./editor";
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

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const drop = $("drop");
const files = $<HTMLInputElement>("files");
const work = $<HTMLFieldSetElement>("work");
const sheet = $("sheet");
const bar = $("bar");
const status = $("status");
const make = $<HTMLButtonElement>("make");
const stop = $<HTMLButtonElement>("stop");
const downloadButton = $<HTMLButtonElement>("download");

const THUMB = 320;
let items: Item[] = [];
let tiles = new Map<number, HTMLElement>();
let loading = Promise.resolve();
let working = false;
let stopping = false;
let message = "";
let openPack: ((done: Item[]) => Promise<void>) | null = null;
let connection = inTelegram ? "正在連接 Telegram" : "";

const editable = () => items.filter((item) => item.poster);
const pending = () => items.filter((item) => item.status === "ready");
const finished = () => items.filter((item) => item.result);

function createTile(item: Item): HTMLElement {
  const tile = document.createElement("li");
  tile.innerHTML = `
    <button type="button" class="sticker"><span class="paper"><canvas></canvas><span class="peel"></span></span></button>
    <p class="name"></p>
    <p class="state"></p>
    <button type="button" class="icon-button remove">
      <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
    </button>`;
  tile.querySelector(".name")!.textContent = item.file.name;
  tile.querySelector(".sticker")!.setAttribute("aria-label", `裁切 ${item.file.name}`);
  tile.querySelector(".remove")!.setAttribute("aria-label", `移除 ${item.file.name}`);
  tile.querySelector(".sticker")!.addEventListener("click", () => editor.open(item));
  tile.querySelector(".remove")!.addEventListener("click", () => {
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
  if (item.result) {
    const size = `完成，${Math.ceil(item.result.blob.size / 1000)} KB`;
    return item.result.note ? `${size}。${item.result.note}` : size;
  }
  const kind = item.animated ? "動態" : "靜態";
  if (item.duration > item.length + 0.05) return `${kind}，取其中 ${item.length.toFixed(1)} 秒`;
  return kind;
}

function paint(item: Item) {
  const tile = tiles.get(item.id);
  if (!tile) return;
  tile.dataset.status = item.status;
  tile.querySelector(".state")!.textContent = describe(item);
  tile.querySelector<HTMLButtonElement>(".sticker")!.disabled = !item.poster;
  drawThumb(item, tile.querySelector("canvas")!, THUMB);
}

function render() {
  const any = items.length > 0;
  document.body.classList.toggle("has-items", any);
  work.hidden = bar.hidden = !any;
  work.disabled = working;
  files.disabled = working;
  const todo = pending().length;
  const done = finished().length;
  const busy = items.some((item) => item.status === "loading");
  make.hidden = working || (todo === 0 && done > 0);
  make.disabled = todo === 0 || busy;
  make.textContent = `製作 ${todo} 張貼圖`;
  downloadButton.hidden = working || done === 0;
  downloadButton.disabled = connection !== "";
  downloadButton.textContent = inTelegram ? `放進貼圖包（${done} 張）` : `下載 ${done} 張`;
  downloadButton.className = todo === 0 ? "primary" : "secondary";
  stop.hidden = !working;
  stop.disabled = stopping;
  if (working) return;
  const failed = items.filter((item) => item.status === "failed").length;
  status.textContent =
    message ||
    (todo === 0 && done > 0 && connection) ||
    (busy
      ? "正在讀取檔案"
      : [`共 ${items.length} 個檔案`, failed && `${failed} 個做不出來`].filter(Boolean).join("，"));
}

function changed(item: Item) {
  message = "";
  paint(item);
  render();
}

function add(list: Iterable<File>) {
  if (working) return;
  message = "";
  for (const file of list) {
    const item = createItem(file);
    const tile = createTile(item);
    items.push(item);
    tiles.set(item.id, tile);
    sheet.append(tile);
    paint(item);
    loading = loading.then(async () => {
      if (!tiles.has(item.id)) return;
      await loadItem(item);
      paint(item);
      render();
    });
  }
  render();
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
});

make.addEventListener("click", async () => {
  const queue = pending();
  working = true;
  stopping = false;
  message = "";
  render();
  stop.focus();
  for (const [index, item] of queue.entries()) {
    if (stopping) break;
    status.textContent = `正在製作第 ${index + 1} 張，共 ${queue.length} 張`;
    const done = convert(item);
    paint(item);
    await done;
    paint(item);
  }
  working = false;
  render();
  (downloadButton.hidden ? make : downloadButton).focus();
});

stop.addEventListener("click", () => {
  stopping = true;
  render();
});

downloadButton.addEventListener("click", () => {
  if (openPack) return void openPack(finished());
  download(items).catch((error) => {
    message = messageOf(error);
    render();
  });
  $<HTMLDetailsElement>("guide").open = true;
});

$("clear").addEventListener("click", () => {
  items = [];
  tiles = new Map();
  sheet.replaceChildren();
  message = "";
  render();
  files.focus();
});

files.addEventListener("change", () => {
  add([...(files.files ?? [])]);
  files.value = "";
});
addEventListener("paste", (event) => add(event.clipboardData?.files ?? []));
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
  add(event.dataTransfer?.files ?? []);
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
    openPack = createPackDialog(app).open;
    connection = "";
  } catch {
    connection = "連不上 Telegram。關掉後從聊天室重新打開。";
  }
  render();
}
