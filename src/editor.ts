import { createCanvas, drawFitted } from "./canvas";
import {
  centeredRatio,
  fullRect,
  moveBy,
  outputSize,
  resize,
  withSize,
  type Handle,
  type Rect,
} from "./geometry";
import { invalidate, makePoster, setCrop, type Item, type RatioMode } from "./item";
import { MAX_SECONDS } from "./limits";
import { openSource, type Source } from "./source";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const dialog = $<HTMLDialogElement>("editor");
const stage = $("stage");
const stageCanvas = $<HTMLCanvasElement>("stage-canvas");
const frame = $("frame");
const widthInput = $<HTMLInputElement>("crop-width");
const heightInput = $<HTMLInputElement>("crop-height");
const startInput = $<HTMLInputElement>("start");
const lengthInput = $<HTMLInputElement>("length");
const preview = $<HTMLCanvasElement>("preview");
const previous = $<HTMLButtonElement>("previous");
const next = $<HTMLButtonElement>("next");
const ratios = [...dialog.querySelectorAll<HTMLInputElement>("input[name=ratio]")];

const STAGE_PIXELS = 1400;

interface Host {
  items(): Item[];
  changed(item: Item): void;
  applyToAll(from: Item): void;
  closed(): void;
}

export function createEditor(host: Host) {
  let item: Item;
  let source: Source | null = null;
  let playing = new AbortController();
  let seeking = false;
  let wanted = 0;

  const ratioOf = (mode: RatioMode) =>
    mode === "square" ? 1 : mode === "original" ? item.width / item.height : null;

  function showPreview() {
    playing.abort();
    playing = new AbortController();
    const { signal } = playing;
    if (item.result && item.animated) {
      const { blob } = item.result;
      void import("./play").then(({ playLoop }) => playLoop(blob, preview, signal)).catch(() => {});
      return;
    }
    const scale = stageCanvas.width / item.width;
    const { crop } = item;
    const cut = createCanvas(outputSize(crop, false));
    cut.context.drawImage(
      stageCanvas,
      crop.x * scale,
      crop.y * scale,
      crop.width * scale,
      crop.height * scale,
      0,
      0,
      cut.canvas.width,
      cut.canvas.height,
    );
    drawFitted(preview, cut.canvas, cut.canvas);
  }

  function show() {
    const { crop } = item;
    const percent = (value: number, total: number) => `${(value / total) * 100}%`;
    frame.style.left = percent(crop.x, item.width);
    frame.style.top = percent(crop.y, item.height);
    frame.style.width = percent(crop.width, item.width);
    frame.style.height = percent(crop.height, item.height);
    widthInput.value = String(crop.width);
    heightInput.value = String(crop.height);
    const size = outputSize(crop, item.animated);
    $("output-size").textContent = `${size.width} × ${size.height}`;
    for (const radio of ratios) radio.checked = radio.value === item.ratio;
    $("start-value").textContent = item.start.toFixed(1);
    $("length-value").textContent = item.length.toFixed(1);
    showPreview();
  }

  function update(crop: Rect, ratio = item.ratio) {
    setCrop(item, crop, ratio);
    show();
    host.changed(item);
  }

  function drawStage(image: CanvasImageSource) {
    const scale = Math.min(1, STAGE_PIXELS / Math.max(item.width, item.height));
    stageCanvas.width = Math.max(1, Math.round(item.width * scale));
    stageCanvas.height = Math.max(1, Math.round(item.height * scale));
    const context = stageCanvas.getContext("2d")!;
    context.imageSmoothingQuality = "high";
    context.drawImage(image, 0, 0, stageCanvas.width, stageCanvas.height);
  }

  async function seek() {
    if (seeking || !source) return;
    seeking = true;
    try {
      for (let time = -1; source && time !== wanted;) {
        time = wanted;
        const from: Source = source;
        for await (const image of from.frames([time + 1e-4])) {
          if (source !== from) break;
          drawStage(image);
          if (item.animated) item.poster = makePoster(image, item);
        }
      }
    } finally {
      seeking = false;
    }
    if (!source) return;
    showPreview();
    host.changed(item);
  }

  function release() {
    playing.abort();
    source?.close();
    source = null;
  }

  async function load(target: Item) {
    release();
    item = target;
    const all = host.items();
    const index = all.indexOf(item);
    $("editor-name").textContent = item.file.name;
    $("position").textContent = `${index + 1} / ${all.length}`;
    previous.disabled = index === 0;
    next.disabled = index === all.length - 1;
    $("apply-all").hidden = all.length < 2;
    $("clip").hidden = !item.animated;
    startInput.max = String(Math.max(0, item.duration - item.length));
    startInput.value = String(item.start);
    startInput.disabled = item.duration <= 0.3;
    lengthInput.max = String(Math.min(MAX_SECONDS, item.duration));
    lengthInput.value = String(item.length);
    stage.style.aspectRatio = `${item.width} / ${item.height}`;
    stage.style.setProperty("--ratio", String(item.width / item.height));
    drawStage(item.poster!);
    show();
    wanted = item.start;
    const opened = await openSource(item.file).catch(() => null);
    if (item !== target || !dialog.open) return opened?.close();
    source = opened;
    await seek();
  }

  const step = (offset: number) => {
    const all = host.items();
    const target = all[all.indexOf(item) + offset];
    if (target) void load(target);
  };

  frame.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    frame.focus({ preventScroll: true });
    frame.setPointerCapture(event.pointerId);
    const handle = (event.target as HTMLElement).dataset.handle as Handle | undefined;
    const origin = item.crop;
    const scale = item.width / stage.clientWidth;
    const drag = (move: PointerEvent) => {
      const dx = (move.clientX - event.clientX) * scale;
      const dy = (move.clientY - event.clientY) * scale;
      update(
        handle
          ? resize(origin, handle, dx, dy, item, ratioOf(item.ratio))
          : moveBy(origin, dx, dy, item),
      );
    };
    const end = () => {
      frame.removeEventListener("pointermove", drag);
      frame.removeEventListener("pointerup", end);
      frame.removeEventListener("pointercancel", end);
    };
    frame.addEventListener("pointermove", drag);
    frame.addEventListener("pointerup", end);
    frame.addEventListener("pointercancel", end);
  });

  frame.addEventListener("keydown", (event) => {
    const direction = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    }[event.key];
    if (!direction) return;
    event.preventDefault();
    const amount = Math.max(1, Math.round(Math.max(item.width, item.height) / 100));
    const [dx, dy] = direction.map((d) => d * amount) as [number, number];
    if (!event.shiftKey) return update(moveBy(item.crop, dx, dy, item));
    update(resize(item.crop, dx ? "e" : "s", dx, dy, item, ratioOf(item.ratio)));
  });

  for (const radio of ratios)
    radio.addEventListener("change", () => {
      const mode = radio.value as RatioMode;
      const ratio = ratioOf(mode);
      update(
        mode === "original" ? fullRect(item) : ratio ? centeredRatio(item, ratio) : item.crop,
        mode,
      );
    });

  widthInput.addEventListener("change", () => {
    const width = widthInput.valueAsNumber || item.crop.width;
    update(withSize(item.crop, { width }, item, ratioOf(item.ratio)));
  });
  heightInput.addEventListener("change", () => {
    const height = heightInput.valueAsNumber || item.crop.height;
    update(withSize(item.crop, { height }, item, ratioOf(item.ratio)));
  });

  startInput.addEventListener("input", () => {
    item.start = wanted = startInput.valueAsNumber;
    invalidate(item);
    show();
    void seek();
  });
  lengthInput.addEventListener("input", () => {
    item.length = lengthInput.valueAsNumber;
    startInput.max = String(Math.max(0, item.duration - item.length));
    const moved = startInput.valueAsNumber !== item.start;
    item.start = wanted = startInput.valueAsNumber;
    invalidate(item);
    show();
    host.changed(item);
    if (moved) void seek();
  });

  previous.addEventListener("click", () => step(-1));
  next.addEventListener("click", () => step(1));
  $("apply-all").addEventListener("click", () => host.applyToAll(item));
  $("finish").addEventListener("click", () => dialog.close());
  $("editor-close").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => {
    release();
    host.closed();
  });

  return {
    isOpen: () => dialog.open,
    open(target: Item) {
      dialog.showModal();
      void load(target);
    },
  };
}
