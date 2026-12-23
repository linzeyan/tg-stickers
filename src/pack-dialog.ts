import { drawThumb, messageOf, type Item } from "./item";
import { createPacks, MAX_PACK, type Pack } from "./packs";
import type { WebApp } from "./telegram";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const dialog = $<HTMLDialogElement>("pack");
const form = $<HTMLFormElement>("pack-form");
const fields = $<HTMLFieldSetElement>("pack-fields");
const target = $<HTMLSelectElement>("pack-target");
const title = $<HTMLInputElement>("pack-title");
const list = $("pack-stickers");
const palette = $("pack-palette");
const other = $<HTMLInputElement>("pack-emoji");
const status = $("pack-status");
const submit = $<HTMLButtonElement>("pack-submit");
const open = $<HTMLButtonElement>("pack-open");
const close = $<HTMLButtonElement>("pack-close");

const EMOJI = [..."😀😂🥹😍😘😎🤔😴😭😡😱🥳👍👎👏🙏💪👋🔥🎉💯✨🐱🐶"];
const THUMB = 144;

const lastEmoji = (text: string) =>
  [...new Intl.Segmenter().segment(text)]
    .map(({ segment }) => segment)
    .filter((part) => /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(part))
    .at(-1);

export function createPackDialog(app: WebApp) {
  const packs = createPacks(app);
  let items: Item[] = [];
  let known: Pack[] = [];
  let current = 0;
  let finished: Pack | null = null;
  let busy = false;

  const chosen = () => known.find(({ name }) => name === target.value) ?? null;
  const entries = () => items.map(({ result, emoji }) => ({ blob: result!.blob, emoji }));

  function showTargets(selected = "") {
    const fresh = new Option("新的貼圖包", "");
    target.replaceChildren(fresh, ...known.map((pack) => new Option(pack.title, pack.name)));
    target.value = selected;
    $("pack-target-row").hidden = known.length === 0;
  }

  function render() {
    const pack = chosen();
    const count = packs.missing(pack, entries()).length;
    $("pack-title-row").hidden = pack !== null;
    title.required = pack === null;
    fields.disabled = close.disabled = busy;
    submit.hidden = finished !== null;
    submit.disabled = busy || count === 0;
    submit.textContent = pack ? `加進 ${count} 張` : `用 ${count} 張建立貼圖包`;
    open.hidden = finished === null;
    for (const [index, button] of [...list.children].entries()) {
      button.setAttribute("aria-pressed", String(index === current));
      button.querySelector("span")!.textContent = items[index]!.emoji;
    }
  }

  function assign(emoji: string) {
    items[current]!.emoji = emoji;
    current = Math.min(current + 1, items.length - 1);
    render();
    list.children[current]?.scrollIntoView({ block: "nearest", inline: "nearest" });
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
    const emoji = lastEmoji(other.value);
    if (!emoji) return;
    other.value = "";
    assign(emoji);
  });

  $("pack-same").addEventListener("click", () => {
    for (const item of items) item.emoji = items[current]!.emoji;
    render();
  });

  target.addEventListener("change", () => {
    status.textContent = "";
    finished = null;
    render();
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    const pack = chosen();
    const missing = packs.missing(pack, entries());
    busy = true;
    render();
    try {
      finished = await packs.place(
        pack,
        title.value.trim(),
        missing,
        (text) => (status.textContent = text),
        (created) => {
          known.push(created);
          showTargets(created.name);
        },
      );
      status.textContent = `「${finished.title}」${pack ? `加了 ${missing.length} 張` : `做好了，共 ${missing.length} 張`}`;
    } catch (error) {
      status.textContent = messageOf(error);
    }
    busy = false;
    render();
    (finished ? open : submit).focus();
  });

  open.addEventListener("click", () =>
    app.openTelegramLink(`https://t.me/addstickers/${finished!.name}`),
  );
  close.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", (event) => {
    if (busy) event.preventDefault();
  });

  return {
    async open(done: Item[]) {
      items = done.slice(0, MAX_PACK);
      current = 0;
      finished = null;
      status.textContent =
        done.length > MAX_PACK ? `一個貼圖包最多 ${MAX_PACK} 張，這次先放前 ${MAX_PACK} 張。` : "";
      list.replaceChildren(
        ...items.map((item, index) => {
          const button = document.createElement("button");
          button.type = "button";
          button.append(document.createElement("canvas"), document.createElement("span"));
          button.setAttribute("aria-label", `第 ${index + 1} 張，${item.file.name}`);
          drawThumb(item, button.querySelector("canvas")!, THUMB);
          button.addEventListener("click", () => {
            current = index;
            render();
          });
          return button;
        }),
      );
      showTargets();
      render();
      dialog.showModal();
      if (known.length) return;
      known = await packs.list();
      if (!busy) showTargets();
      render();
    },
  };
}
