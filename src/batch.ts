import { emojiFor, emojisIn, type Names } from "./emoji";
import { loadPart, UserError } from "./source";

export interface Batch {
  files: File[];
  lists: string[];
  title: string;
  skipped: number;
  zipped: boolean;
}

const TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
  avif: "image/avif",
  bmp: "image/bmp",
  gif: "image/gif",
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mkv: "video/x-matroska",
};

const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const extension = (path: string) => /\.([^./]+)$/.exec(path)?.[1]!.toLowerCase() ?? "";
export const stem = (path: string) => baseName(path).replace(/\.[^.]+$/, "");

const isZip = (file: File) => extension(file.name) === "zip";
const isList = (path: string) => ["txt", "csv"].includes(extension(path));
const isHidden = (path: string) => /(^|\/)(\.|__MACOSX\/)/.test(path);

function decode(bytes: Uint8Array): string | null {
  const [first, second] = bytes;
  const marked =
    first === 0xff && second === 0xfe
      ? "utf-16le"
      : first === 0xfe && second === 0xff
        ? "utf-16be"
        : null;
  for (const encoding of marked ? [marked] : ["utf-8", "big5"])
    try {
      return new TextDecoder(encoding, { fatal: true }).decode(bytes);
    } catch {}
  return null;
}

export function readName(name: string): string {
  const codes = Array.from(name, (letter) => letter.codePointAt(0)!);
  const text = codes.every((code) => code < 256) ? decode(Uint8Array.from(codes)) : null;
  return (text ?? name).normalize("NFC");
}

async function unpack(zip: File): Promise<Map<string, Uint8Array<ArrayBuffer>>> {
  const { unzip } = await loadPart(import("fflate"));
  const data = new Uint8Array(await zip.arrayBuffer());
  const isEntry = [0x50, 0x4b, 3, 4].every((byte, index) => data[index] === byte);
  if (isEntry && data[6]! & 1) throw new UserError("這個 ZIP 有密碼。壓縮時不要設密碼，再試一次。");
  const found = await new Promise<Record<string, Uint8Array>>((resolve, reject) =>
    unzip(data, { filter: ({ name }) => !name.endsWith("/") }, (error, files) =>
      error ? reject(error) : resolve(files),
    ),
  ).catch(() => {
    throw new UserError("這個 ZIP 打不開，請重新壓縮一次。");
  });
  return new Map(
    Object.entries(found)
      .map(([name, bytes]) => [readName(name), bytes as Uint8Array<ArrayBuffer>] as const)
      .filter(([path]) => !isHidden(path))
      .sort(([a], [b]) => a.localeCompare(b, "zh-Hant-TW", { numeric: true })),
  );
}

export async function readBatch(given: File[]): Promise<Batch> {
  const batch: Batch = { files: [], lists: [], title: "", skipped: 0, zipped: false };
  for (const file of given) {
    if (isZip(file)) {
      batch.zipped = true;
      batch.title ||= stem(file.name).trim();
      for (const [path, bytes] of await unpack(file)) {
        const type = TYPES[extension(path)];
        if (type) batch.files.push(new File([bytes], baseName(path), { type }));
        else if (isList(path)) batch.lists.push(decode(bytes) ?? "");
        else batch.skipped++;
      }
    } else if (isList(file.name)) {
      batch.lists.push(decode(new Uint8Array(await file.arrayBuffer())) ?? "");
    } else batch.files.push(file);
  }
  return batch;
}

const isEdge = (letter: string | undefined) => !letter || /[\s,;:=|"']/.test(letter);

export function readList(text: string, fileNames: string[], names: Names) {
  const keys = new Map<string, string[]>();
  for (const name of fileNames)
    for (const key of new Set([name, stem(name)].map((n) => n.normalize("NFC").toLowerCase())))
      keys.set(key, [...(keys.get(key) ?? []), name]);
  const ordered = [...keys].sort(([a], [b]) => b.length - a.length);
  const emojis = new Map<string, string>();
  const unknown: string[] = [];
  for (const raw of text.split(/\r\n?|\n/)) {
    const line = raw
      .normalize("NFC")
      .replace(/^[\s"']+|[\s"']+$/g, "")
      .toLowerCase();
    if (!line) continue;
    const first = ordered.find(([key]) => line.startsWith(key) && isEdge(line[key.length]));
    const last = ordered.find(([key]) => line.endsWith(key) && isEdge(line.at(-key.length - 1)));
    const match = first ?? last;
    const rest = !match
      ? ""
      : match === first
        ? line.slice(match[0].length)
        : line.slice(0, -match[0].length);
    const word = rest.replace(/^[\s,;=|"']+|[\s,;=|"']+$/g, "").replace(/^:\s+/, "");
    const emoji = emojiFor(word, names);
    if (match && emoji) for (const name of match[1]) emojis.set(name, emoji);
    else if (match || emojisIn(line).length || /\.\w{3,4}\b/.test(line)) unknown.push(raw.trim());
  }
  return { emojis, unknown };
}

export function matchEmoji({ files, lists }: Pick<Batch, "files" | "lists">, names: Names) {
  const listed = lists.map((text) =>
    readList(
      text,
      files.map(({ name }) => name),
      names,
    ),
  );
  return {
    emojis: files.map(
      ({ name }) =>
        listed.map(({ emojis }) => emojis.get(name)).find(Boolean) ?? emojiFor(stem(name), names),
    ),
    unknown: listed.flatMap(({ unknown }) => unknown),
  };
}
