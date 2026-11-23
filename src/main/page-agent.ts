/// <reference lib="dom" />
// What Diffra's browser tools run inside a tab's page, in an isolated world of its own: the page's scripts share
// the DOM with it but never see its functions or the elements it keeps (worldId below). It reads the page as text
// with numbered references to the elements Diffra can act on, clicks one and types into one. It never types into a
// password or one-time-code field: `isSecretField` decides that inside the page, in the same step that types, so a
// page cannot switch the field between the check and the typing.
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

/** The agent's calls, as `globalThis.__diffraAgent` in the isolated world. */
export interface PageAgent {
	read(limit: number): PageRead;
	/** The visible fields' facts, for the sign-in rule after an action. */
	fields(): FieldFacts[];
	click(ref: string, mark: string): ClickOutcome;
	type(ref: string, text: string, submit: boolean, mark: string): TypeOutcome;
}

/** The script that calls the agent in a page, installing it first when the page has none yet. */
export function agentScript<M extends keyof PageAgent>(method: M, args: Parameters<PageAgent[M]>): string {
	return `(${installPageAgent.toString()})(${isSecretField.toString()});
globalThis.__diffraAgent.${method}(...${JSON.stringify(args)});`;
}

// Installs the agent in the isolated world of the page it runs in. Everything it uses is inside it.
function installPageAgent(isSecret: (field: FieldFacts) => boolean): void {
	const holder = globalThis as typeof globalThis & { __diffraAgent?: PageAgent };
	if (holder.__diffraAgent) return;
	// The elements the last read numbered; a new read numbers them again.
	let refs = new Map<string, Element>();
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
	};
}
