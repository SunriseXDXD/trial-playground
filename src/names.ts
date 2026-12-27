import type { Character } from "./story.ts";

/** 稿子里用来指这个人的所有写法 */
export const namesOf = (c: Character) => [...new Set([c.name, c.key, ...c.former, ...c.aliases])];

/** 找出旧名字出现的每一处。others 是别人的名字和新名字，里面碰巧含有旧名字的不算 */
export function findNames(text: string, old: string[], others: string[]): number[] {
  const all = [...new Set([...old, ...others])].filter(Boolean).sort((a, b) => b.length - a.length);
  const pattern = new RegExp(all.map((name) => name.replace(/[\\^$.*+?()[\]{}|\/-]/g, "\\$&")).join("|"), "g");
  return [...text.matchAll(pattern)].filter(([name]) => !others.includes(name)).map((match) => match.index);
}
