import { loadPart } from "./source";

export const DEFAULT_EMOJI = "😀";

export type Names = Map<string, string>;

const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u;
const segmenter = new Intl.Segmenter();

export const emojisIn = (text: string): string[] =>
  [...segmenter.segment(text)].map(({ segment }) => segment).filter((part) => EMOJI.test(part));

const tidy = (name: string) =>
  name
    .normalize("NFC")
    .trim()
    .toLowerCase()
    .replace(/^:(.+):$/, "$1")
    .replace(/([^\s_-])[\s_-]+(?=[^\s_-])/g, "$1_");

function toEmoji(hexcode: string): string {
  const text = String.fromCodePoint(...hexcode.split("-").map((part) => parseInt(part, 16)));
  return hexcode.includes("-") || /\p{Emoji_Presentation}/u.test(text) ? text : `${text}\ufe0f`;
}

const usable = (name: string) => !/^(\d+|[\x00-\x7f])$/.test(name);

export function indexNames(...sets: Record<string, string | string[]>[]): Names {
  const names: Names = new Map();
  for (const set of sets)
    for (const [hexcode, given] of Object.entries(set))
      for (const name of [given].flat().map(tidy))
        if (usable(name) && !names.has(name)) names.set(name, toEmoji(hexcode));
  return names;
}

export async function loadNames(): Promise<Names> {
  const [english, chinese] = await loadPart(
    Promise.all([
      import("emojibase-data/en/shortcodes/github.json"),
      import("emojibase-data/zh-hant/shortcodes/cldr-native.json"),
    ]),
  );
  return indexNames(english.default, chinese.default);
}

export function emojiFor(text: string, names: Names): string | undefined {
  const [written] = emojisIn(text);
  if (written) return written;
  const tail = text.trim().replace(/[\s._-]*\(?\d+\)?$/, "");
  const head = (part: string) => part.replace(/^\d+[\s._-]+/, "");
  for (const candidate of [text, head(text), tail, head(tail)]) {
    const emoji = names.get(tidy(candidate));
    if (emoji) return emoji;
  }
}
