// The interface language for the components below it, and a hook to look strings up.
import { createContext, type ReactNode, useContext } from "react";
import type { Language } from "../shared/ipc.ts";
import { type StringKey, translate } from "../shared/strings.ts";

const LanguageContext = createContext<Language>("en");

/** Sets the language for everything inside it. */
export function LanguageProvider({ language, children }: { language: Language; children: ReactNode }) {
	return <LanguageContext.Provider value={language}>{children}</LanguageContext.Provider>;
}

/** Returns a function that looks a string up in the current language. */
export function useT(): (key: StringKey, values?: Record<string, string>) => string {
	const language = useContext(LanguageContext);
	return (key, values) => translate(language, key, values);
}
