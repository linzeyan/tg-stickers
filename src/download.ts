import type { Item } from "./item";
import { loadPart } from "./source";

const extension = (blob: Blob) => blob.type.split("/")[1]!;
const stem = (name: string) => name.replace(/\.[^.]+$/, "").replace(/[\\/:*?"<>|]/g, "_");

export function save(blob: Blob, name: string): void {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

export async function download(items: Item[]): Promise<void> {
  const done = items.filter((item) => item.result);
  if (done.length === 1) {
    const { file, result } = done[0]!;
    return save(result!.blob, `${stem(file.name)}.${extension(result!.blob)}`);
  }
  const { zipSync } = await loadPart(import("fflate"));
  const entries: Record<string, Uint8Array> = {};
  for (const [index, { file, result }] of done.entries()) {
    const number = String(index + 1).padStart(String(done.length).length, "0");
    entries[`${number}-${stem(file.name)}.${extension(result!.blob)}`] = new Uint8Array(
      await result!.blob.arrayBuffer(),
    );
  }
  save(
    new Blob([zipSync(entries, { level: 0 }) as Uint8Array<ArrayBuffer>]),
    "telegram-stickers.zip",
  );
}
