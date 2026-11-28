// Diffra Desktop's design tools (design §8, Designs), an inline extension the session host adds next to the desktop's
// other tools; the CLI has none of them. `design_write` makes a design or writes it again, `design_edit` replaces parts
// of one, `design_read` reads a design's HTML or a bundled design resource, and `design_screenshot` returns an
// artboard as an image. Writing and editing change no file but change what the user keeps, so the approval mode
// decides about them like about any tool that changes things; reading and screenshots are read-only.
//
// A design is not kept anywhere but on the session's branch: DesignStore replays the calls that succeeded. A call
// that fails throws, so its result is an error and replaying skips it. Writes and edits run one at a time, so a
// write and an edit of the same design in one message apply in order; reads and screenshots run with the other
// calls, and the renderer takes one screenshot at a time.
import { defineTool, type InlineExtension } from "@diffra-ai/cli";
import { Type } from "typebox";
import {
	type Artboard,
	DESIGN_HTML_LIMIT,
	DESIGN_KINDS,
	DESIGN_LIMIT,
	DESIGN_NAME_PATTERN,
	type DesignTheme,
	SLIDE_HEIGHT,
	SLIDE_WIDTH,
	VIEWPORT_WIDTH,
	VIEWPORTS,
} from "../shared/design.ts";
import {
	applyEdits,
	DESIGN_EDIT_TOOL_NAME,
	DESIGN_READ_TOOL_NAME,
	DESIGN_SCREENSHOT_TOOL_NAME,
	DESIGN_WRITE_TOOL_NAME,
	type Design,
	type DesignStore,
	readEditArgs,
	readWriteArgs,
	slideCount,
} from "./designs.ts";

/** What the tools do in the session whose tool ran, by the session's id. */
export interface DesignToolsHost {
	/** The session's designs; throws for a session that is not open. */
	designs(sessionId: string): DesignStore;
	/** A call changed a design: windows learn it, and the Design tab opens behind the tab on screen. */
	designChanged(sessionId: string): void;
	/**
	 * The entry id of the message that started the run that goes on, which the SDK names a turn by; the result carries
	 * it so designs go back with the same turn as the files (design-service.ts, designs.ts).
	 */
	turnId(sessionId: string): string | undefined;
	/** An artboard of a design drawn as a PNG, in base64. */
	screenshot(sessionId: string, design: Design, board: Artboard, theme: DesignTheme): Promise<string>;
	/** A bundled design resource by its path under `resources/design/`, or the list of them for "". */
	resource(path: string): Promise<string>;
}

const WRITE_DESCRIPTION = [
	"Make a design on the canvas of Diffra Desktop's Design tab, or write one again whole: a prototype of an interface (drawn at each viewport: desktop 1440, tablet 834, phone 390 pixels wide) or a deck of slides (each <section data-slide> is a 1920×1080 slide).",
	"The HTML is the page's body (a whole document works too), with inline <style> and <script>. Nothing loads from the network: no CDNs, web fonts or remote images. Files of the session's folder load as relative URLs starting with files/ (files/src/styles.css, files/public/logo.svg).",
	"Write in the user's language. Use design_edit for small changes; design_write replaces the whole design.",
].join(" ");

const EDIT_DESCRIPTION =
	"Change part of a design on the Design tab's canvas: each oldText must match exactly once in the design's HTML (as the edits before it left it), and is replaced by newText. Read the design with design_read first when you do not know its HTML exactly.";

const READ_DESCRIPTION =
	"Read a design's HTML from the Design tab's canvas by its name; without a name, list the session's designs. With resource, read a bundled design resource instead (the design skill as skill/SKILL.md, a design system's DESIGN.md, a deck template); resource \"\" lists them.";

const SCREENSHOT_DESCRIPTION =
	"Take a screenshot of one artboard of a design on the Design tab's canvas: a prototype at a viewport, or one slide of a deck, in the light or dark theme, to check how it looks.";

/** The design tools for every session. */
export function designTools(host: DesignToolsHost): InlineExtension {
	return {
		name: "desktop-design",
		hidden: true,
		factory: (diffra) => {
			diffra.registerTool(
				defineTool({
					name: DESIGN_WRITE_TOOL_NAME,
					label: "Design",
					description: WRITE_DESCRIPTION,
					promptSnippet: "Make or rewrite a prototype or a slide deck on the desktop's Design canvas",
					parameters: Type.Object({
						name: Type.String({
							pattern: DESIGN_NAME_PATTERN,
							description: "The design's name: lowercase letters, digits and dashes, unique in the session",
						}),
						title: Type.String({
							minLength: 1,
							maxLength: 200,
							description: "A short title, in the user's language",
						}),
						kind: Type.Enum([...DESIGN_KINDS], { description: "prototype, or deck for slides" }),
						html: Type.String({ minLength: 1, maxLength: DESIGN_HTML_LIMIT, description: "The page's HTML" }),
						viewports: Type.Optional(
							Type.Array(Type.Enum([...VIEWPORTS]), {
								minItems: 1,
								maxItems: VIEWPORTS.length,
								description: "A prototype's viewports (default all three)",
							}),
						),
						positions: Type.Optional(
							Type.Record(Type.String(), Type.Object({ x: Type.Number(), y: Type.Number() }), {
								description:
									'Where artboards go on the canvas, in pixels, by key "<name>/<viewport>" or "<name>/slide-<n>"; leave it out to place them in a row per design',
							}),
						),
					}),
					executionMode: "sequential",
					async execute(toolCallId, params, _signal, _onUpdate, ctx) {
						const sessionId = ctx.sessionManager.getSessionId();
						const written = readWriteArgs(params);
						if (!written) throw new Error("The design does not fit the tool's parameters.");
						const store = host.designs(sessionId);
						const known = store.current().designs;
						if (!known.some((design) => design.name === written.name) && known.length >= DESIGN_LIMIT) {
							throw new Error(`The session has ${known.length} designs, the most it can have.`);
						}
						if (written.kind === "deck" && slideCount(written.html) === 0) {
							throw new Error("A deck needs at least one <section data-slide> element.");
						}
						store.called(toolCallId, DESIGN_WRITE_TOOL_NAME, params);
						host.designChanged(sessionId);
						return {
							content: [{ type: "text", text: `${describe(written)} is on the Design canvas.` }],
							details: { name: written.name, turnId: host.turnId(sessionId) },
						};
					},
				}),
			);
			diffra.registerTool(
				defineTool({
					name: DESIGN_EDIT_TOOL_NAME,
					label: "Design",
					description: EDIT_DESCRIPTION,
					promptSnippet: "Replace parts of a design on the desktop's Design canvas",
					parameters: Type.Object({
						name: Type.String({ pattern: DESIGN_NAME_PATTERN, description: "The design's name" }),
						edits: Type.Array(
							Type.Object({
								oldText: Type.String({ minLength: 1, description: "Text that occurs exactly once" }),
								newText: Type.String({ description: "What replaces it" }),
							}),
							{ minItems: 1, maxItems: 50 },
						),
					}),
					executionMode: "sequential",
					async execute(toolCallId, params, _signal, _onUpdate, ctx) {
						const sessionId = ctx.sessionManager.getSessionId();
						const edit = readEditArgs(params);
						if (!edit) throw new Error("The edits do not fit the tool's parameters.");
						const store = host.designs(sessionId);
						const design = store.get(edit.name);
						if (!design) throw new Error(`There is no design ${edit.name}. ${namesText(store)}`);
						const result = applyEdits(design.html, edit.edits);
						if (result.kind === "failed") throw new Error(result.reason);
						if (design.kind === "deck" && slideCount(result.html) === 0) {
							throw new Error("The deck would have no <section data-slide> element left.");
						}
						store.called(toolCallId, DESIGN_EDIT_TOOL_NAME, params);
						host.designChanged(sessionId);
						const count = edit.edits.length;
						return {
							content: [
								{
									type: "text",
									text: `Changed ${describe({ ...design, html: result.html })} with ${count} ${count === 1 ? "edit" : "edits"}.`,
								},
							],
							details: { name: design.name, turnId: host.turnId(sessionId) },
						};
					},
				}),
			);
			diffra.registerTool(
				defineTool({
					name: DESIGN_READ_TOOL_NAME,
					label: "Design",
					description: READ_DESCRIPTION,
					promptSnippet: "Read a design of the desktop's Design canvas, or a bundled design resource",
					parameters: Type.Object({
						name: Type.Optional(Type.String({ pattern: DESIGN_NAME_PATTERN, description: "The design's name" })),
						resource: Type.Optional(
							Type.String({
								maxLength: 300,
								description: 'A bundled resource\'s path, such as "systems/<name>/DESIGN.md"; "" lists them',
							}),
						),
					}),
					annotations: { readOnlyHint: true },
					async execute(_toolCallId, { name, resource }, _signal, _onUpdate, ctx) {
						if (resource !== undefined) {
							return { content: [{ type: "text", text: await host.resource(resource) }], details: { resource } };
						}
						const store = host.designs(ctx.sessionManager.getSessionId());
						if (name === undefined) {
							return { content: [{ type: "text", text: namesText(store) }], details: { name: null } };
						}
						const design = store.get(name);
						if (!design) throw new Error(`There is no design ${name}. ${namesText(store)}`);
						return {
							content: [{ type: "text", text: `${describe(design)}\n\n${design.html}` }],
							details: { name },
						};
					},
				}),
			);
			diffra.registerTool(
				defineTool({
					name: DESIGN_SCREENSHOT_TOOL_NAME,
					label: "Design",
					description: SCREENSHOT_DESCRIPTION,
					promptSnippet: "Take a screenshot of an artboard of the desktop's Design canvas",
					parameters: Type.Object({
						name: Type.String({ pattern: DESIGN_NAME_PATTERN, description: "The design's name" }),
						viewport: Type.Optional(
							Type.Enum([...VIEWPORTS], { description: "A prototype's viewport (default its first)" }),
						),
						slide: Type.Optional(Type.Integer({ minimum: 1, description: "A deck's slide (default 1)" })),
						theme: Type.Optional(Type.Enum(["light", "dark"], { description: "The theme (default light)" })),
					}),
					annotations: { readOnlyHint: true },
					async execute(_toolCallId, { name, viewport, slide, theme }, _signal, _onUpdate, ctx) {
						if (!ctx.model?.input.includes("image")) {
							return {
								content: [
									{
										type: "text",
										text: "The current model takes no images, so no screenshot was taken. Ask the user to look at the Design tab.",
									},
								],
								details: { name, taken: false },
							};
						}
						const sessionId = ctx.sessionManager.getSessionId();
						const store = host.designs(sessionId);
						const design = store.get(name);
						if (!design) throw new Error(`There is no design ${name}. ${namesText(store)}`);
						const board = boardOf(design, viewport, slide);
						const png = await host.screenshot(sessionId, design, board, theme ?? "light");
						const where = board.kind === "slide" ? `slide ${board.slide}` : `the ${board.viewport} viewport`;
						return {
							content: [
								{ type: "text", text: `Screenshot of ${design.name} at ${where}, ${theme ?? "light"} theme.` },
								{ type: "image", data: png, mimeType: "image/png" },
							],
							details: { name, taken: true },
						};
					},
				}),
			);
		},
	};
}

// The artboard a screenshot names, or why it names none.
function boardOf(design: Design, viewport: string | undefined, slide: number | undefined): Artboard {
	if (design.kind === "deck") {
		if (viewport !== undefined) throw new Error(`${design.name} is a deck: give slide, not viewport.`);
		const count = slideCount(design.html);
		const number = slide ?? 1;
		if (number > count) throw new Error(`${design.name} has ${count} slides.`);
		return { kind: "slide", design: design.name, slide: number };
	}
	if (slide !== undefined) throw new Error(`${design.name} is a prototype: give viewport, not slide.`);
	const chosen = design.viewports.find((known) => known === (viewport ?? design.viewports[0]));
	if (!chosen) throw new Error(`${design.name} is drawn at ${design.viewports.join(", ")} only.`);
	return { kind: "viewport", design: design.name, viewport: chosen };
}

// What the model reads of a design besides its HTML.
function describe(design: Design): string {
	if (design.kind === "deck") {
		return `Deck ${design.name} ("${design.title}", ${slideCount(design.html)} slides of ${SLIDE_WIDTH}×${SLIDE_HEIGHT})`;
	}
	const widths = design.viewports.map((viewport) => `${viewport} ${VIEWPORT_WIDTH[viewport]}px`).join(", ");
	return `Prototype ${design.name} ("${design.title}", ${widths})`;
}

function namesText(store: DesignStore): string {
	const designs = store.current().designs;
	if (designs.length === 0) return "The session has no designs.";
	return `The session's designs: ${designs.map((design) => `${design.name} (${design.kind})`).join(", ")}.`;
}
