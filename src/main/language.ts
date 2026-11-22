// Picks the interface language from the setting and the system's preferred languages.
import type { Language } from "../shared/ipc.ts";
import type { LanguageSetting } from "./store.ts";

/** "system" means Chinese when the system's first preferred language is Chinese, English otherwise. */
export function resolveLanguage(setting: LanguageSetting, preferred: readonly string[]): Language {
	if (setting !== "system") return setting;
	return preferred[0]?.toLowerCase().startsWith("zh") ? "zh-CN" : "en";
}
