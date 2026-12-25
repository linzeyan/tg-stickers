import { DEFAULT_EMOJI, emojisIn } from "./emoji";
import { drawThumb, messageOf, type Item } from "./item";
import { createPacks, MAX_PACK, PackGone, type Pack } from "./packs";
import type { WebApp } from "./telegram";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const dialog = $<HTMLDialogElement>("pack");
const form = $<HTMLFormElement>("pack-form");
const fields = $<HTMLFieldSetElement>("pack-fields");
const target = $<HTMLSelectElement>("pack-target");
const title = $<HTMLInputElement>("pack-title");
const list = $("pack-stickers");
const picker = $("pack-picker");
const palette = $("pack-palette");
const other = $<HTMLInputElement>("pack-emoji");
const finish = $("pack-finish");
const status = $("pack-status");
const footer = $("pack-footer");
const submit = $<HTMLButtonElement>("pack-submit");
const again = $<HTMLButtonElement>("pack-again");
const open = $<HTMLButtonElement>("pack-open");
const close = $<HTMLButtonElement>("pack-close");
const home = $("packs");

const EMOJI = [..."😀😂🥹😍😘😎🤔😴😭😡😱🥳👍👎👏🙏💪👋🔥🎉💯✨🐱🐶"];
const THUMB = 144;
const SHOWN = 5;
const MAX_TITLE = 64;

export interface PackHost {
  waiting(): Item[];
  title(): string;
  pick(): void;
  clear(): void;
  changed(): void;
}

export function createPackDialog(app: WebApp, host: PackHost) {
  const packs = createPacks(app);
  let known: Pack[] = [];
  let aim: Pack | null = null;
  let items: Item[] = [];
  let current = -1;
  let finished: Pack | null = null;
  let busy = false;

  const chosen = () => known.find(({ name }) => name === target.value) ?? null;

  function freshTitle(): string {
    const base = host.title().slice(0, MAX_TITLE - 4);
    const taken = new Set(known.map((pack) => pack.title));
    for (let n = 1; ; n++) {
      const text = n === 1 ? base : `${base} ${n}`;
      if (!taken.has(text)) return text;
    }
  }

  function openPack(pack: Pack) {
    app.openTelegramLink(`https://t.me/addstickers/${pack.name}`);
  }

  function showKnown() {
    home.hidden = known.length === 0;
    $("pack-list").replaceChildren(
      ...known.map((pack) => {
        const row = document.createElement("li");
        const name = document.createElement("span");
        const view = document.createElement("button");
        const add = document.createElement("button");
        name.textContent = pack.title;
        view.type = add.type = "button";
        view.className = "quiet";
        view.textContent = "打開";
        view.setAttribute("aria-label", `在 Telegram 打開「${pack.title}」`);
        view.addEventListener("click", () => openPack(pack));
        add.className = "secondary";
        add.textContent = "加貼圖";
        add.setAttribute("aria-label", `加貼圖到「${pack.title}」`);
        add.addEventListener("click", () => {
          aim = pack;
          host.pick();
        });
        row.append(name, view, add);
        return row;
      }),
    );
    target.replaceChildren(
      new Option("新的貼圖包", ""),
      ...known.map((pack) => new Option(pack.title, pack.name)),
    );
    target.value = aim?.name ?? "";
    $("pack-target-row").hidden = known.length === 0;
  }

  function thumb(item: Item) {
    const canvas = document.createElement("canvas");
    drawThumb(item, canvas, THUMB);
    return canvas;
  }

  function showStickers() {
    list.replaceChildren(
      ...items.map((item, index) => {
        const button = document.createElement("button");
        button.type = "button";
        button.append(thumb(item), document.createElement("span"));
        button.setAttribute("aria-label", `第 ${index + 1} 張，${item.file.name}，換 emoji`);
        button.addEventListener("click", () => {
          current = index;
          render();
          button.scrollIntoView({ block: "nearest" });
        });
        return button;
      }),
    );
  }

  function render() {
    const pack = chosen();
    $("pack-title-row").hidden = pack !== null;
    form.hidden = finished !== null;
    finish.hidden = again.hidden = open.hidden = finished === null;
    fields.disabled = close.disabled = busy;
    picker.hidden = busy || finished !== null || current < 0;
    footer.hidden = !picker.hidden;
    submit.hidden = finished !== null;
    submit.disabled = busy;
    submit.textContent = pack ? `加進 ${items.length} 張` : `用 ${items.length} 張建立貼圖包`;
    for (const [index, button] of [...list.children].entries()) {
      button.setAttribute("aria-pressed", String(index === current));
      button.querySelector("span")!.textContent = items[index]!.emoji || DEFAULT_EMOJI;
    }
  }

  function assign(emoji: string) {
    items[current]!.emoji = emoji;
    current = Math.min(current + 1, items.length - 1);
    render();
    list.children[current]?.scrollIntoView({ block: "nearest" });
  }

  function showFinish(pack: Pack, placed: Item[], created: boolean) {
    const rest = host.waiting().length;
    finished = pack;
    $("pack-fan").replaceChildren(...placed.slice(0, SHOWN).map(thumb));
    $("pack-finish-title").textContent = created
      ? `「${pack.title}」做好了`
      : `加進「${pack.title}」了`;
    $("pack-finish-text").textContent =
      `${placed.length} 張都放進去了。在 Telegram 打開後加到你的貼圖，聊天時就能用。` +
      (rest ? `還有 ${rest} 張放不下，可以再做一包。` : "");
    again.textContent = rest ? `放剩下的 ${rest} 張` : "再做一包";
    aim = rest ? null : pack;
  }

  function show() {
    const waiting = host.waiting();
    items = waiting.slice(0, MAX_PACK);
    current = -1;
    finished = null;
    title.value = freshTitle();
    status.textContent =
      waiting.length > MAX_PACK ? `一個貼圖包最多 ${MAX_PACK} 張，這次先放前 ${MAX_PACK} 張。` : "";
    showStickers();
    showKnown();
    render();
    if (!dialog.open) dialog.showModal();
  }

  palette.append(
    ...EMOJI.map((emoji) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = emoji;
      button.addEventListener("click", () => assign(emoji));
      return button;
    }),
  );

  other.addEventListener("input", () => {
    const emoji = emojisIn(other.value).at(-1);
    if (!emoji) return;
    other.value = "";
    assign(emoji);
  });

  $("pack-same").addEventListener("click", () => {
    const { emoji } = items[current]!;
    for (const item of items) item.emoji = emoji;
    render();
  });

  $("pack-picked").addEventListener("click", () => {
    current = -1;
    render();
    submit.focus();
  });

  title.addEventListener("focus", () => title.select());

  target.addEventListener("change", () => {
    status.textContent = "";
    aim = chosen();
    render();
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    const pack = chosen();
    const batch = items;
    busy = true;
    current = -1;
    render();
    try {
      const done = await packs.place(
        pack,
        title.value.trim() || freshTitle(),
        batch,
        (text) => (status.textContent = text),
        (created) => {
          known = [created, ...known];
          aim = created;
          showKnown();
        },
      );
      status.textContent = "";
      showFinish(done, batch, pack === null);
    } catch (error) {
      status.textContent = messageOf(error);
      if (error instanceof PackGone) {
        packs.forget(pack!);
        known = known.filter((other) => other !== pack);
        aim = null;
      }
      items = batch.filter((item) => !item.pack);
      showStickers();
    }
    busy = false;
    showKnown();
    render();
    host.changed();
    (finished ? open : submit).focus();
  });

  open.addEventListener("click", () => openPack(finished!));
  again.addEventListener("click", () => {
    if (host.waiting().length) return show();
    aim = null;
    dialog.close();
    host.clear();
  });
  close.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", (event) => {
    if (busy) event.preventDefault();
  });

  void packs.list().then((found) => {
    known = [...known, ...found.filter(({ name }) => known.every((pack) => pack.name !== name))];
    showKnown();
    render();
  });

  return {
    show,
    aim: () => aim,
    forgetAim: () => {
      aim = null;
    },
  };
}
