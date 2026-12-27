import { MAX_CHAPTER_CHARS, MAX_QUOTE_CHARS, MIN_QUOTE_CHARS } from "./config.ts";
import { checkQuote, locateQuote, type Span } from "./quotes.ts";
import type { ReadAnswer } from "./schema.ts";

export type ExtractFact = { attr: string; value: string; quote: string };
export type ExtractCharacter = { name: string; aliases: string[]; facts: ExtractFact[]; stateAtEnd: string };
export type ExtractThread = { desc: string; action: "planted" | "mentioned" | "resolved"; quote: string };
/** 一章的整理结果，出处都核对过 */
export type Extract = { happened: string; changed: string; characters: ExtractCharacter[]; threads: ExtractThread[] };

const PRONOUN = /^[我你您他她它咱][们]?$/;

/** 按段落切开太长的章节。用换行接起来就是原文（一整段超长时除外，那一段会从中间切开） */
export function splitLong(text: string, limit = MAX_CHAPTER_CHARS): string[] {
  if (text.length <= limit) return [text];
  const parts: string[] = [];
  let part: string | null = null;
  for (const line of text.split("\n")) {
    if (part !== null && part.length + 1 + line.length <= limit) {
      part += `\n${line}`;
      continue;
    }
    if (part !== null) parts.push(part);
    part = line;
    while (part.length > limit) {
      parts.push(part.slice(0, limit));
      part = part.slice(limit);
    }
  }
  return [...parts, part!];
}

/** 核对 AI 整理的结果：出处找不到的、这一章里没出现的人物，都不记 */
export function checkExtract(answer: ReadAnswer, text: string): Extract {
  const characters: ExtractCharacter[] = [];
  for (const { name, aliases, facts, stateAtEnd } of answer.characters) {
    const names = [...new Set([name, ...aliases].map((n) => n.trim()))].filter((n) => n && !PRONOUN.test(n) && text.includes(n));
    if (names.length === 0) continue;
    characters.push({
      name: names[0]!,
      aliases: names.slice(1),
      facts: facts.flatMap((fact) => {
        const quote = checkQuote(text, fact.quote);
        const [attr, value] = [fact.attr.trim(), fact.value.trim()];
        return quote && attr && value ? [{ attr, value, quote: quote.text }] : [];
      }),
      stateAtEnd: stateAtEnd.trim(),
    });
  }
  const threads = answer.threads.flatMap((thread) => {
    const quote = checkQuote(text, thread.quote);
    return quote && thread.desc.trim() ? [{ ...thread, desc: thread.desc.trim(), quote: quote.text }] : [];
  });
  return { happened: answer.summary.happened.trim(), changed: answer.summary.changed.trim(), characters, threads };
}

/** 一章切成几部分读完之后，合成一份 */
export function joinExtracts(parts: Extract[]): Extract {
  const characters = new Map<string, ExtractCharacter>();
  for (const { name, aliases, facts, stateAtEnd } of parts.flatMap((part) => part.characters)) {
    const known = characters.get(name) ?? { name, aliases: [], facts: [], stateAtEnd: "" };
    const fresh = facts.filter((f) => !known.facts.some((k) => k.attr === f.attr && k.value === f.value));
    characters.set(name, {
      name,
      aliases: [...new Set([...known.aliases, ...aliases])],
      facts: [...known.facts, ...fresh],
      stateAtEnd: stateAtEnd || known.stateAtEnd,
    });
  }
  return {
    happened: parts.map((part) => part.happened).join(""),
    changed: parts.at(-1)!.changed,
    characters: [...characters.values()],
    threads: parts.flatMap((part) => part.threads),
  };
}

/** 改名之后，出处里的名字也换掉 */
export function renameExtract(extract: Extract, after: string, names: string[], to: string): Extract {
  const carry = <T extends { quote: string }>(item: T): T[] => {
    if (locateQuote(after, item.quote)) return [item];
    const quote = names.reduce((text, name) => text.replaceAll(name, () => to), item.quote);
    return locateQuote(after, quote) ? [{ ...item, quote }] : [];
  };
  return {
    ...extract,
    characters: extract.characters.map((character) => ({ ...character, facts: character.facts.flatMap(carry) })),
    threads: extract.threads.flatMap(carry),
  };
}

/** 作者改了一句之后，出处跟着改，这一章不用重新问 AI。span 是原文里被换掉的那一段，length 是换上去的长度 */
export function carryExtract(extract: Extract, before: string, after: string, span: Span, length: number): Extract {
  const carry = <T extends { quote: string }>(item: T): T[] => {
    if (locateQuote(after, item.quote)) return [item];
    const old = locateQuote(before, item.quote);
    if (!old) return [];
    const start = Math.min(old.start, span.start);
    const end = old.end > span.end ? old.end + length - (span.end - span.start) : span.start + length;
    const quote = after.slice(start, end).trim().slice(0, MAX_QUOTE_CHARS);
    return quote.length < MIN_QUOTE_CHARS ? [] : [{ ...item, quote }];
  };
  return {
    ...extract,
    characters: extract.characters.map((character) => ({ ...character, facts: character.facts.flatMap(carry) })),
    threads: extract.threads.flatMap(carry),
  };
}
