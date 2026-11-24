/// <reference lib="dom" />
// What Diffra's browser tools run inside a tab's page, in an isolated world of its own: the page's scripts share
// the DOM with it but never see its functions or the elements it keeps (worldId below). It reads the page as text
// with numbered references to the elements Diffra can act on, clicks one, types into one, chooses a select's
// options, finds where an element is for the pointer, marks a file input for an upload, and checks what a wait
// waits for. It never types into a password or one-time-code field: `isSecretField` decides that inside the page,
// in the same step that types, so a page cannot switch the field between the check and the typing. Key presses come
// from main through the debugger, so for them the agent guards the page while they arrive: a key whose target is
// such a field is stopped there, wherever the page moved the focus meanwhile.
// The agent is a self-contained function sent to the page as its source text, which is why it repeats small
// helpers instead of importing them; the DOM types it needs are why this file references the DOM library (main's
// own code uses none of it).

/** The isolated world the agent runs in (0 is the page's own world, 999 Electron's for preload scripts). */
export const AGENT_WORLD = 1077;

/** What the agent tells about a field, for the secret-field and sign-in rules. */
export interface FieldFacts {
	/** The element's tag in lower case: `input`, `textarea`, or another for an editable element. */
	tag: string;
	/** An input's type in lower case; empty for other elements. */
	type: string;
	autocomplete: string;
	name: string;
	id: string;
	/** The field's name as a reader hears it: its label, placeholder or title. */
	label: string;
	visible: boolean;
}

/**
 * Whether a field holds a password or a one-time code: a password input, a field the page marks as one (the
 * `autocomplete` tokens), or one whose name or label says so (a password field shown as text keeps its label).
 * Self-contained: the agent runs it inside the page.
 */
export function isSecretField(field: FieldFacts): boolean {
	if (field.type === "password") return true;
	if (/(^|\s)(one-time-code|current-password|new-password)(\s|$)/i.test(field.autocomplete)) return true;
	const words = `${field.name} ${field.id} ${field.label}`.toLowerCase();
	return (
		/(^|[^a-z])(password|passwd|passcode|otp|totp|mfa|2fa|one[\s_-]?time[\s_-]?(code|password|pin)|(verification|authentication|auth|security|sms|login)[\s_-]?code)([^a-z]|$)/.test(
			words,
		) || /密码|验证码|校验码|动态码|口令/.test(words)
	);
}

/** Whether a page asks for a password or a code: Diffra stops there and the user signs in. */
export function isSignInPage(fields: readonly FieldFacts[]): boolean {
	return fields.some((field) => field.visible && isSecretField(field));
}

/** The page as text: its title and address, its content with `[e1]` references, and its fields' facts. */
export interface PageRead {
	title: string;
	url: string;
	text: string;
	/** Lines left out past the limit. */
	more: number;
	fields: FieldFacts[];
}

/** An element as the page names it: its role (button, link, textbox) and its name, which may be empty. */
export interface ElementName {
	role: string;
	name: string;
}

/** How an element reads in Diffra's results: `button “Sign in”`, or its role alone. */
export function elementText(element: ElementName): string {
	return element.name ? `${element.role} “${element.name}”` : element.role;
}

/** How a click went: the element was clicked, is disabled, or is gone. */
export type ClickOutcome =
	| { kind: "clicked"; target: ElementName }
	| { kind: "disabled"; target: ElementName }
	| { kind: "missing" };

/** How typing went; `secret` and `not-editable` typed nothing. */
export type TypeOutcome =
	| { kind: "typed"; target: ElementName }
	| { kind: "secret"; target: ElementName }
	| { kind: "not-editable"; target: ElementName }
	| { kind: "missing" };

/**
 * Where the pointer goes for an element: its middle, in the viewport's CSS pixels, once it scrolled into view; or
 * why it cannot: it has no box, or another element covers its middle.
 */
export type PointOutcome =
	| { kind: "point"; target: ElementName; x: number; y: number }
	| { kind: "hidden"; target: ElementName }
	| { kind: "covered"; target: ElementName; by: ElementName }
	| { kind: "missing" };

/**
 * Whether key presses may go: to the element named (focused first) or to what has the focus (`target` null: the
 * page itself). Nothing is pressed into a password or code field, an element that takes no focus, or a frame.
 */
export type KeysOutcome =
	| { kind: "ready"; target: ElementName | null }
	| { kind: "secret"; target: ElementName }
	| { kind: "frame"; target: ElementName }
	| { kind: "not-focusable"; target: ElementName }
	| { kind: "missing" };

/** How choosing a select's options went, with the options it offers when one named is not among them. */
export type SelectOutcome =
	| { kind: "selected"; target: ElementName; chosen: string[] }
	| { kind: "no-option"; target: ElementName; value: string; options: string[] }
	| { kind: "not-select"; target: ElementName }
	| { kind: "one-option"; target: ElementName }
	| { kind: "disabled"; target: ElementName }
	| { kind: "missing" };

/** Whether an element takes the files of an upload; a `marked` one carries `UPLOAD_MARKER` until main found it. */
export type FileInputOutcome =
	| { kind: "marked"; target: ElementName }
	| { kind: "not-file"; target: ElementName }
	| { kind: "one-file"; target: ElementName }
	| { kind: "disabled"; target: ElementName }
	| { kind: "missing" };

/** What a wait waits for on the page: text to show, text to go, or an element (a CSS selector) to show. */
export type WaitCondition =
	| { kind: "text"; text: string }
	| { kind: "text-gone"; text: string }
	| { kind: "selector"; selector: string };

/** Whether the page meets a wait's condition; a selector the page cannot parse is refused. */
export type WaitCheck = { kind: "met" } | { kind: "unmet" } | { kind: "bad-selector"; error: string };

/** Why the agent did not act on an element. */
export type Refusal = Exclude<
	ClickOutcome | TypeOutcome | PointOutcome | KeysOutcome | SelectOutcome | FileInputOutcome,
	{
		kind: "clicked" | "typed" | "point" | "ready" | "selected" | "marked";
	}
>;

/** The attribute that marks a file input for main to find, for one upload. */
export const UPLOAD_MARKER = "data-diffra-upload";

/** The agent's calls, as `globalThis.__diffraAgent` in the isolated world. */
export interface PageAgent {
	read(limit: number): PageRead;
	/** The visible fields' facts, for the sign-in rule after an action. */
	fields(): FieldFacts[];
	click(ref: string, mark: string): ClickOutcome;
	type(ref: string, text: string, submit: boolean, mark: string): TypeOutcome;
	point(ref: string, mark: string): PointOutcome;
	/** Readies key presses and guards the page until `keysDone`. */
	keys(ref: string | null, mark: string): KeysOutcome;
	/** Ends the guard; `blocked` says it stopped a key that reached a password or code field. */
	keysDone(): { blocked: boolean };
	select(ref: string, values: string[], mark: string): SelectOutcome;
	fileInput(ref: string, files: number, marker: string, mark: string): FileInputOutcome;
	check(condition: WaitCondition): WaitCheck;
}

/**
 * What Diffra reads when a tab's page does not answer its agent in time. With DevTools open on the tab their
 * debugger may hold the page at a breakpoint, and then no script of the page's runs until the user resumes it.
 */
export function silentPage(tab: string, seconds: number, devtools: boolean): string {
	if (devtools) {
		return `The page in tab ${tab} does not answer: DevTools are open on this tab, and their debugger may have paused it (a breakpoint or a debugger statement). Ask the user to resume the page in DevTools or close them, then try again.`;
	}
	return `The page in tab ${tab} did not answer within ${seconds}s: its scripts may be busy. Try again in a moment.`;
}

/** The script that calls the agent in a page, installing it first when the page has none yet. */
export function agentScript<M extends keyof PageAgent>(method: M, args: Parameters<PageAgent[M]>): string {
	return `(${installPageAgent.toString()})(${isSecretField.toString()}, ${JSON.stringify(UPLOAD_MARKER)});
globalThis.__diffraAgent.${method}(...${JSON.stringify(args)});`;
}

// Installs the agent in the isolated world of the page it runs in. Everything it uses is inside it.
function installPageAgent(isSecret: (field: FieldFacts) => boolean, marker: string): void {
	const holder = globalThis as typeof globalThis & { __diffraAgent?: PageAgent };
	if (holder.__diffraAgent) return;
	// The elements the last read numbered; a new read numbers them again.
	let refs = new Map<string, Element>();
	// While key presses arrive from main: the listener that stops those aimed at a secret field, and whether it did.
	let guard: { stop: (event: Event) => void; blocked: boolean } | null = null;
	const GUARDED = ["keydown", "keypress", "keyup", "beforeinput"];
	const ACTIONABLE =
		"a[href], button, input:not([type=hidden]), select, textarea, summary, [contenteditable=''], [contenteditable=true], [role=button], [role=link], [role=checkbox], [role=radio], [role=switch], [role=tab], [role=menuitem], [role=option], [role=textbox], [role=combobox]";
	const SKIPPED = new Set(["script", "style", "noscript", "template", "head", "iframe", "svg", "canvas"]);
	const LONG = 80;
	const clean = (text: string) => text.replace(/\s+/g, " ").trim();
	const short = (text: string) => (text.length > LONG ? `${text.slice(0, LONG - 1)}…` : text);
	// display: contents has no box of its own, yet its children show.
	const shown = (element: Element) =>
		getComputedStyle(element).display === "contents" ||
		element.checkVisibility({ checkOpacity: false, checkVisibilityCSS: true });
	const nameOf = (element: Element): string => {
		const aria = element.getAttribute("aria-label");
		if (aria?.trim()) return short(clean(aria));
		const labelledBy = element.getAttribute("aria-labelledby");
		if (labelledBy) {
			const text = labelledBy
				.split(/\s+/)
				.map((id) => document.getElementById(id)?.textContent ?? "")
				.join(" ");
			if (clean(text)) return short(clean(text));
		}
		if (
			element instanceof HTMLInputElement ||
			element instanceof HTMLTextAreaElement ||
			element instanceof HTMLSelectElement
		) {
			const label = [...(element.labels ?? [])].map((each) => each.textContent ?? "").join(" ");
			if (clean(label)) return short(clean(label));
			if (element instanceof HTMLInputElement && ["submit", "button", "reset"].includes(element.type))
				return short(clean(element.value));
			const placeholder = element.getAttribute("placeholder");
			if (placeholder?.trim()) return short(clean(placeholder));
		}
		if (element instanceof HTMLImageElement) return short(clean(element.alt));
		const title = element.getAttribute("title");
		const text = element instanceof HTMLElement ? clean(element.innerText) : clean(element.textContent ?? "");
		return short(text || clean(title ?? ""));
	};
	const roleOf = (element: Element): string => {
		const role = element.getAttribute("role");
		if (role) return role;
		const tag = element.tagName.toLowerCase();
		if (tag === "a") return "link";
		if (tag === "button" || tag === "summary") return "button";
		if (tag === "select") return "combobox";
		if (tag === "textarea") return "textbox";
		if (tag === "iframe") return "frame";
		if (element instanceof HTMLInputElement) {
			if (["submit", "button", "reset", "image"].includes(element.type)) return "button";
			if (["checkbox", "radio", "range", "file", "color", "password"].includes(element.type)) return element.type;
			return "textbox";
		}
		return "textbox";
	};
	const factsOf = (element: Element): FieldFacts => ({
		tag: element.tagName.toLowerCase(),
		type: element instanceof HTMLInputElement ? element.type.toLowerCase() : "",
		autocomplete: element.getAttribute("autocomplete") ?? "",
		name: element.getAttribute("name") ?? "",
		id: element.id,
		label: nameOf(element),
		visible: element.checkVisibility({ checkVisibilityCSS: true }) && element.getClientRects().length > 0,
	});
	const describe = (element: Element): ElementName => ({ role: roleOf(element), name: nameOf(element) });
	const fieldElements = () => [...document.querySelectorAll("input:not([type=hidden]), textarea, [contenteditable]")];
	const lineOf = (ref: string, element: Element): string => {
		const { role, name } = describe(element);
		let line = name ? `[${ref}] ${role} “${name}”` : `[${ref}] ${role}`;
		const field = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement;
		if (field || element instanceof HTMLSelectElement) {
			if (isSecret(factsOf(element))) return `${line} (a password or code field: the user types it, never Diffra)`;
			if (element instanceof HTMLInputElement && ["checkbox", "radio"].includes(element.type)) {
				line += element.checked ? " (checked)" : " (not checked)";
			} else if (element instanceof HTMLSelectElement) {
				line += ` = “${short(clean(element.selectedOptions[0]?.textContent ?? ""))}”`;
			} else if (element.value !== "") {
				line += ` = “${short(element.value)}”`;
			}
			if (element.disabled) line += " (disabled)";
		} else if (element instanceof HTMLAnchorElement) {
			line += ` → ${element.href.startsWith(location.origin) ? element.href.slice(location.origin.length) || "/" : element.href}`;
		} else if (element instanceof HTMLButtonElement && element.disabled) {
			line += " (disabled)";
		}
		return line;
	};
	// Outlines what Diffra acted on, with a small tag, for a moment; outside the page's own nodes.
	const markElement = (element: Element, text: string) => {
		if (!(element instanceof HTMLElement)) return;
		const { outline, outlineOffset } = element.style;
		element.style.outline = "2px solid #2563EB";
		element.style.outlineOffset = "3px";
		const rect = element.getBoundingClientRect();
		const tag = document.createElement("div");
		tag.textContent = text;
		Object.assign(tag.style, {
			position: "fixed",
			left: `${Math.max(4, rect.right - 110)}px`,
			top: `${rect.bottom + 6}px`,
			zIndex: "2147483647",
			padding: "2px 6px",
			borderRadius: "6px",
			background: "#2563EB",
			color: "#fff",
			font: "11px system-ui, sans-serif",
			pointerEvents: "none",
		});
		document.documentElement.append(tag);
		setTimeout(() => {
			tag.remove();
			element.style.outline = outline;
			element.style.outlineOffset = outlineOffset;
		}, 1500);
	};
	// The element that has the focus, inside open shadow roots too.
	const focused = (): Element | null => {
		let element = document.activeElement;
		while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
		return element;
	};
	// Whether keys typed at an element would write into it: the rule for secret fields is about those only (the
	// page's own text, such as "Forgot your password?", says nothing about where keys go).
	const writable = (element: Element) =>
		(element instanceof HTMLInputElement && element.type !== "hidden") ||
		element instanceof HTMLTextAreaElement ||
		(element instanceof HTMLElement && element.isContentEditable);
	const secretTarget = (element: Element) => writable(element) && isSecret(factsOf(element));
	// The element under a point, inside open shadow roots too.
	const hitAt = (x: number, y: number): Element | null => {
		let hit = document.elementFromPoint(x, y);
		while (hit?.shadowRoot) {
			const inner = hit.shadowRoot.elementFromPoint(x, y);
			if (!inner || inner === hit) break;
			hit = inner;
		}
		return hit;
	};

	holder.__diffraAgent = {
		read(limit) {
			refs = new Map();
			const lines: string[] = [];
			let buffer = "";
			const flush = () => {
				const text = clean(buffer);
				if (text) lines.push(text);
				buffer = "";
			};
			const walk = (node: Node) => {
				if (node.nodeType === Node.TEXT_NODE) {
					buffer += ` ${node.textContent ?? ""}`;
					return;
				}
				if (!(node instanceof Element) || SKIPPED.has(node.tagName.toLowerCase()) || !shown(node)) return;
				if (node.matches(ACTIONABLE)) {
					flush();
					const ref = `e${refs.size + 1}`;
					refs.set(ref, node);
					lines.push(lineOf(ref, node));
					return;
				}
				const tag = node.tagName.toLowerCase();
				if (/^h[1-6]$/.test(tag) && node instanceof HTMLElement) {
					flush();
					lines.push(`heading “${short(clean(node.innerText))}”`);
					return;
				}
				if (node instanceof HTMLImageElement) {
					if (clean(node.alt)) buffer += ` [image “${short(clean(node.alt))}”]`;
					return;
				}
				const block = !getComputedStyle(node).display.startsWith("inline");
				if (block) flush();
				for (const child of (node.shadowRoot ?? node).childNodes) walk(child);
				if (block) flush();
			};
			walk(document.body ?? document.documentElement);
			flush();
			let size = 0;
			let kept = 0;
			while (kept < lines.length && size + (lines[kept]?.length ?? 0) <= limit) {
				size += (lines[kept]?.length ?? 0) + 1;
				kept += 1;
			}
			return {
				title: document.title,
				url: location.href,
				text: lines.slice(0, kept).join("\n"),
				more: lines.length - kept,
				fields: fieldElements().map(factsOf),
			};
		},
		fields: () => fieldElements().map(factsOf),
		click(ref, mark) {
			const element = refs.get(ref);
			if (!element?.isConnected) return { kind: "missing" };
			const target = describe(element);
			if (element.matches(":disabled, [aria-disabled=true]")) return { kind: "disabled", target };
			element.scrollIntoView({ block: "center", inline: "nearest" });
			markElement(element, mark);
			if (element instanceof HTMLElement) {
				element.focus({ preventScroll: true });
				element.click();
			} else {
				element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
			}
			return { kind: "clicked", target };
		},
		type(ref, text, submit, mark) {
			const element = refs.get(ref);
			if (!element?.isConnected) return { kind: "missing" };
			const target = describe(element);
			if (isSecret(factsOf(element))) return { kind: "secret", target };
			const editable =
				element instanceof HTMLInputElement
					? !["checkbox", "radio", "submit", "button", "reset", "file", "image", "range", "color"].includes(
							element.type,
						) &&
						!element.readOnly &&
						!element.disabled
					: element instanceof HTMLTextAreaElement
						? !element.readOnly && !element.disabled
						: element instanceof HTMLElement && element.isContentEditable;
			if (!editable || !(element instanceof HTMLElement)) return { kind: "not-editable", target };
			element.scrollIntoView({ block: "center", inline: "nearest" });
			element.focus({ preventScroll: true });
			if (!element.matches(":focus")) return { kind: "not-editable", target };
			// The text replaces what the field holds.
			if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
				try {
					element.select();
				} catch {
					element.value = "";
				}
			} else {
				const range = document.createRange();
				range.selectNodeContents(element);
				getSelection()?.removeAllRanges();
				getSelection()?.addRange(range);
			}
			// insertText types as the user would (input events, undo); a field that refuses it gets its value set.
			if (!document.execCommand("insertText", false, text)) {
				if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
					const prototype =
						element instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
					Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(element, text);
				} else {
					element.textContent = text;
				}
				element.dispatchEvent(new Event("input", { bubbles: true }));
			}
			element.dispatchEvent(new Event("change", { bubbles: true }));
			markElement(element, mark);
			if (submit) {
				const form = element instanceof HTMLInputElement ? element.form : null;
				if (form) form.requestSubmit();
				else {
					for (const type of ["keydown", "keypress", "keyup"]) {
						element.dispatchEvent(
							new KeyboardEvent(type, {
								key: "Enter",
								code: "Enter",
								keyCode: 13,
								bubbles: true,
								cancelable: true,
							}),
						);
					}
				}
			}
			return { kind: "typed", target };
		},
		point(ref, mark) {
			const element = refs.get(ref);
			if (!element?.isConnected) return { kind: "missing" };
			const target = describe(element);
			element.scrollIntoView({ block: "center", inline: "center" });
			const rect = element.getBoundingClientRect();
			if (rect.width === 0 || rect.height === 0) return { kind: "hidden", target };
			const x = rect.left + rect.width / 2;
			const y = rect.top + rect.height / 2;
			const hit = hitAt(x, y);
			if (hit && hit !== element && !element.contains(hit)) return { kind: "covered", target, by: describe(hit) };
			markElement(element, mark);
			return { kind: "point", target, x, y };
		},
		keys(ref, mark) {
			let target: ElementName | null = null;
			if (ref !== null) {
				const element = refs.get(ref);
				if (!element?.isConnected) return { kind: "missing" };
				target = describe(element);
				if (secretTarget(element)) return { kind: "secret", target };
				element.scrollIntoView({ block: "center", inline: "nearest" });
				if (element instanceof HTMLElement) element.focus({ preventScroll: true });
				if (focused() !== element) return { kind: "not-focusable", target };
				markElement(element, mark);
			}
			const at = focused();
			if (at && secretTarget(at)) return { kind: "secret", target: describe(at) };
			// Keys for a frame go to its own document, which Diffra does not read and its guard does not reach.
			if (at instanceof HTMLIFrameElement) return { kind: "frame", target: describe(at) };
			if (ref === null && at && at !== document.body && at !== document.documentElement) target = describe(at);
			const stop = (event: Event) => {
				const reached = event.composedPath()[0];
				if (!(reached instanceof Element) || !secretTarget(reached) || !guard) return;
				event.preventDefault();
				event.stopImmediatePropagation();
				guard.blocked = true;
			};
			guard = { stop, blocked: false };
			for (const type of GUARDED) window.addEventListener(type, stop, true);
			return { kind: "ready", target };
		},
		keysDone() {
			if (!guard) return { blocked: false };
			for (const type of GUARDED) window.removeEventListener(type, guard.stop, true);
			const { blocked } = guard;
			guard = null;
			return { blocked };
		},
		select(ref, values, mark) {
			const element = refs.get(ref);
			if (!element?.isConnected) return { kind: "missing" };
			const target = describe(element);
			if (!(element instanceof HTMLSelectElement)) return { kind: "not-select", target };
			if (element.disabled) return { kind: "disabled", target };
			if (values.length > 1 && !element.multiple) return { kind: "one-option", target };
			const options = [...element.options];
			const label = (option: HTMLOptionElement) => clean(option.label || option.textContent || "");
			const chosen: HTMLOptionElement[] = [];
			for (const value of values) {
				// An option by its value, else by the label the user sees.
				const option =
					options.find((each) => each.value === value) ?? options.find((each) => label(each) === clean(value));
				if (!option || option.disabled) {
					const offered = options.filter((each) => !each.disabled).map((each) => short(label(each)));
					return { kind: "no-option", target, value, options: offered.slice(0, 30) };
				}
				chosen.push(option);
			}
			for (const option of options) option.selected = chosen.includes(option);
			element.dispatchEvent(new Event("input", { bubbles: true }));
			element.dispatchEvent(new Event("change", { bubbles: true }));
			markElement(element, mark);
			return { kind: "selected", target, chosen: chosen.map((option) => short(label(option))) };
		},
		fileInput(ref, files, nonce, mark) {
			const element = refs.get(ref);
			if (!element?.isConnected) return { kind: "missing" };
			const target = describe(element);
			if (!(element instanceof HTMLInputElement) || element.type !== "file") return { kind: "not-file", target };
			if (element.disabled) return { kind: "disabled", target };
			if (files > 1 && !element.multiple) return { kind: "one-file", target };
			element.setAttribute(marker, nonce);
			markElement(element, mark);
			return { kind: "marked", target };
		},
		check(condition) {
			if (condition.kind === "selector") {
				let element: Element | null;
				try {
					element = document.querySelector(condition.selector);
				} catch (error) {
					return { kind: "bad-selector", error: error instanceof Error ? error.message : String(error) };
				}
				const visible =
					element?.checkVisibility({ checkVisibilityCSS: true }) && element.getClientRects().length > 0;
				return visible ? { kind: "met" } : { kind: "unmet" };
			}
			// innerText is the text the page shows: hidden elements leave theirs out.
			const shows = (document.body?.innerText ?? "").includes(condition.text);
			return shows === (condition.kind === "text") ? { kind: "met" } : { kind: "unmet" };
		},
	};
}
