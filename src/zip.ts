import { loadPart, UserError } from "./source";

export interface Entry {
  name: string;
  read(): Promise<Blob>;
}

const MAX16 = 0xffff;
const MAX32 = 0xffffffff;
const LARGE = 320_000;

const viewOf = async (blob: Blob) => new DataView(await blob.arrayBuffer());
const big = (view: DataView, at: number) => Number(view.getBigUint64(at, true));

function check(view: DataView, at: number, signature: number) {
  if (view.getUint32(at, true) !== signature) throw new Error("not a ZIP");
}

async function findIndex(zip: Blob) {
  const tail = await viewOf(zip.slice(-(22 + MAX16)));
  let at = tail.byteLength - 22;
  while (tail.getUint32(at, true) !== 0x06054b50) at--;
  const count = tail.getUint16(at + 10, true);
  const size = tail.getUint32(at + 12, true);
  const offset = tail.getUint32(at + 16, true);
  if (count < MAX16 && size < MAX32 && offset < MAX32) return { count, size, offset };
  check(tail, at - 20, 0x07064b50);
  const wide = big(tail, at - 12);
  const end = await viewOf(zip.slice(wide, wide + 56));
  check(end, 0, 0x06064b50);
  return { count: big(end, 32), size: big(end, 40), offset: big(end, 48) };
}

export async function readZip(zip: Blob): Promise<Entry[]> {
  const { strFromU8, inflate, inflateSync } = await loadPart(import("fflate"));
  const { count, size, offset } = await findIndex(zip);
  const index = await viewOf(zip.slice(offset, offset + size));
  const entries: Entry[] = [];
  for (let at = 0; entries.length < count;) {
    check(index, at, 0x02014b50);
    const [flags, method] = [index.getUint16(at + 8, true), index.getUint16(at + 10, true)];
    if (flags & 1) throw new UserError("這個 ZIP 有密碼。壓縮時不要設密碼，再試一次。");
    const name = at + 46;
    const extra = name + index.getUint16(at + 28, true);
    const comment = extra + index.getUint16(at + 30, true);
    let wide = extra;
    while (wide < comment && index.getUint16(wide, true) !== 1)
      wide += 4 + index.getUint16(wide + 2, true);
    wide += 4;
    const field = (from: number) => {
      const value = index.getUint32(at + from, true);
      if (value < MAX32) return value;
      wide += 8;
      return big(index, wide - 8);
    };
    const [full, packed, header] = [field(24), field(20), field(42)];

    entries.push({
      name: strFromU8(new Uint8Array(index.buffer, name, extra - name), !(flags & 2048)),
      async read() {
        const local = await viewOf(zip.slice(header, header + 30));
        check(local, 0, 0x04034b50);
        const from = header + 30 + local.getUint16(26, true) + local.getUint16(28, true);
        const part = zip.slice(from, from + packed);
        if (method === 0) return part;
        if (method !== 8) throw new Error(`compression ${method}`);
        const bytes = new Uint8Array(await part.arrayBuffer());
        if (packed < LARGE) return new Blob([inflateSync(bytes, { out: new Uint8Array(full) })]);
        return new Promise((resolve, reject) =>
          inflate(bytes, { size: full, consume: true }, (error, out) =>
            error ? reject(error) : resolve(new Blob([out as Uint8Array<ArrayBuffer>])),
          ),
        );
      },
    });
    at = comment + index.getUint16(at + 32, true);
  }
  return entries;
}
