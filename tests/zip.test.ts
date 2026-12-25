import { zipSync } from "fflate";
import { expect, it } from "vitest";
import { readZip } from "../src/zip";

const encode = (text: string) => new TextEncoder().encode(text);
const blobOf = (bytes: Uint8Array) => new Blob([bytes as Uint8Array<ArrayBuffer>]);
const unpack = async (zip: Blob) =>
  Object.fromEntries(
    await Promise.all(
      (await readZip(zip)).map(async ({ name, read }) => [name, await (await read()).text()]),
    ),
  );

const files = {
  "stored.txt": "kept as it is",
  "😂.txt": "packed ".repeat(100),
  "large.txt": Array.from({ length: 200_000 }, (_, i) => (i * i).toString(36)).join(""),
};
const mixed = zipSync({
  "stored.txt": [encode(files["stored.txt"]), { level: 0 }],
  "😂.txt": encode(files["😂.txt"]),
  "large.txt": encode(files["large.txt"]),
});

it("unpacks stored, small and large packed files", async () => {
  expect(mixed.length).toBeGreaterThan(400_000);
  expect(await unpack(blobOf(mixed))).toEqual(files);
});

it("does not load the whole file: 120 photos in a ZIP would not fit in a phone's memory", async () => {
  const photo = new Uint8Array(5_000_000);
  const zip = blobOf(zipSync({ "a.jpg": photo, "b.jpg": photo }, { level: 0 }));
  let loaded = 0;
  const { arrayBuffer } = Blob.prototype;
  Blob.prototype.arrayBuffer = function () {
    loaded += this.size;
    return arrayBuffer.call(this);
  };
  try {
    const entries = await readZip(zip);
    expect(await Promise.all(entries.map(async ({ read }) => (await read()).size))).toEqual([
      5_000_000, 5_000_000,
    ]);
  } finally {
    Blob.prototype.arrayBuffer = arrayBuffer;
  }
  expect(loaded).toBeLessThan(100_000);
});

const ZIP64 =
  "UEsDBC0AAAAIAAAAAAB1a7JE//////////8FABQAYS50eHQBABAAMAAAAAAAAAALAAAAAAAAAMtIzcnJV8ggmgQAUEsDBC0AAAAAAAAAAADPYiAZ//////////8FABQAYi50eHQBABAABQAAAAAAAAAFAAAAAAAAAHBsYWluUEsBAi0ALQAAAAgAAAAAAHVrskT//////////wUAHAAAAAAAAAAAAAAA/////2EudHh0AQAYADAAAAAAAAAACwAAAAAAAAAAAAAAAAAAAFBLAQItAC0AAAAAAAAAAADPYiAZ//////////8FABwAAAAAAAAAAAAAAP////9iLnR4dAEAGAAFAAAAAAAAAAUAAAAAAAAAQgAAAAAAAABQSwYGLAAAAAAAAAAtAC0AAAAAAAAAAAACAAAAAAAAAAIAAAAAAAAAngAAAAAAAAB+AAAAAAAAAFBLBgcAAAAAHAEAAAAAAAABAAAAUEsFBgAAAAD///////////////8AAA==";

it("reads ZIP64, which some tools write for small files too", async () => {
  expect(await unpack(blobOf(Buffer.from(ZIP64, "base64")))).toEqual({
    "a.txt": "hello ".repeat(8),
    "b.txt": "plain",
  });
});

it("skips a comment at the end", async () => {
  const zip = Buffer.from(zipSync({ "a.txt": encode("a") }));
  zip.writeUInt16LE(5, zip.length - 2);
  expect(await unpack(blobOf(Buffer.concat([zip, Buffer.from("notes")])))).toEqual({
    "a.txt": "a",
  });
});

it.each([
  ["empty", new Uint8Array()],
  ["cut off", mixed.slice(0, -100)],
  ["not a ZIP", encode("x".repeat(100_000))],
])("fails for a file that is %s", (_, bytes) => expect(readZip(blobOf(bytes))).rejects.toThrow());
