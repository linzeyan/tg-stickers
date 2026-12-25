import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { matchEmoji, readList, readName } from "../src/batch";
import { emojiFor, indexNames } from "../src/emoji";

const data = (path: string) =>
  JSON.parse(readFileSync(`node_modules/emojibase-data/${path}`, "utf8"));
const names = indexNames(
  data("en/shortcodes/github.json"),
  data("zh-hant/shortcodes/cldr-native.json"),
);

describe("emojiFor", () => {
  it.each([
    ["😂", "😂"],
    ["01-😂 貓", "😂"],
    ["👨‍👩‍👦 2", "👨‍👩‍👦"],
    ["joy", "😂"],
    [":joy:", "😂"],
    ["Joy (2)", "😂"],
    ["03_joy", "😂"],
    ["3 joy-2", "😂"],
    ["thumbsup", "👍"],
    ["+1", "👍"],
    ["-1", "👎"],
    ["smiling face with three hearts", "🥰"],
    ["heart", "❤️"],
    ["生氣", "😡"],
    ["貓 2", "🐈"],
  ])("reads %s as %s", (name, emoji) => expect(emojiFor(name, names)).toBe(emoji));

  it.each(["IMG_0001", "100", "1234", "7", "a", "cat-turned", "my joy", ""])(
    "leaves %s alone, so numbered or ordinary files do not get a surprise emoji",
    (name) => expect(emojiFor(name, names)).toBeUndefined(),
  );
});

describe("readList", () => {
  const files = ["cat.png", "my cat.png", "1.gif", "10.gif", "😎.png"];
  it.each([
    ["cat.png 😂", "cat.png", "😂"],
    ["cat.png,😂", "cat.png", "😂"],
    ['"cat.png","😂"', "cat.png", "😂"],
    ["CAT.PNG = :joy:", "cat.png", "😂"],
    ["cat: joy", "cat.png", "😂"],
    ["😂 cat.png", "cat.png", "😂"],
    ["my cat.png\t🐱", "my cat.png", "🐱"],
    ["1 🔥", "1.gif", "🔥"],
    ["10 🔥", "10.gif", "🔥"],
    ["😎.png 🐼", "😎.png", "🐼"],
  ])("reads the line %s", (line, file, emoji) =>
    expect(readList(line, files, names)).toEqual({
      emojis: new Map([[file, emoji]]),
      unknown: [],
    }),
  );

  it("reports the lines it could not use, but not a header", () => {
    const text = "檔名,emoji\r\ndog.png 🐶\r\n\r\ncat.png,???\r\n";
    expect(readList(text, files, names).unknown).toEqual(["dog.png 🐶", "cat.png,???"]);
  });
});

it("follows the list when it disagrees with the file name", () => {
  const files = [new File([], "joy.png"), new File([], "fire.png")];
  expect(matchEmoji({ files, lists: ["joy.png 🐼"] }, names).emojis).toEqual(["🐼", "🔥"]);
});

describe("readName", () => {
  const as = (bytes: Uint8Array) => String.fromCharCode(...bytes);
  it("reads names from a Mac ZIP, which holds UTF-8 without saying so", () =>
    expect(readName(as(new TextEncoder().encode("貓/😂.png")))).toBe("貓/😂.png"));
  it("reads names from an older Windows ZIP in Big5", () =>
    expect(readName(as(new Uint8Array([0xbf, 0xdf, 0x2e, 0x70, 0x6e, 0x67])))).toBe("貓.png"));
  it("keeps a name that was already read correctly", () => {
    expect(readName("😂 é.png")).toBe("😂 é.png");
    expect(readName("é.png")).toBe("é.png");
  });
});
