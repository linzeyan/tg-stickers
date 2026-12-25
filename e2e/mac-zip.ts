import { zipSync } from "fflate";

export function macZip(files: Record<string, Uint8Array>, { locked = false } = {}): Buffer {
  const zip = Buffer.from(zipSync(files, { level: 6 }));
  for (const [signature, flags] of [
    ["PK\x03\x04", 6],
    ["PK\x01\x02", 8],
  ] as const)
    for (let at = zip.indexOf(signature); at >= 0; at = zip.indexOf(signature, at + 4))
      zip.writeUInt16LE(locked ? 1 : 0, at + flags);
  return zip;
}
