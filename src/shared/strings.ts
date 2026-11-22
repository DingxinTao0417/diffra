// The interface strings in both languages; the Chinese table must have every English key.
import type { Language } from "./ipc.ts";
import en from "./strings/en.json";
import zhCN from "./strings/zh-CN.json";

export type StringKey = keyof typeof en;

const tables: Record<Language, Record<StringKey, string>> = { en, "zh-CN": zhCN };

/** Returns the string for `key`, with `{name}` placeholders filled from `values`. */
export function translate(language: Language, key: StringKey, values: Record<string, string> = {}): string {
	return tables[language][key].replace(/\{(\w+)\}/g, (match, name: string) => values[name] ?? match);
}
