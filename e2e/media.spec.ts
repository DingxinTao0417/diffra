// Images, diagrams and math in the conversation, end to end on the faux model: the images a tool returned as
// thumbnails under a collapsed group and at a readable size in its step, an attached image in the user's message,
// the large view with ← →, Copy image and Save as… (recorded and saved into the test's folder); a Mermaid diagram
// that shows as code until its block is complete, its Diagram and Code switch, Copy, a diagram that does not parse,
// the dark theme; KaTeX math inline and as a block, and dollars in prose that stay text.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type ElectronApplication, expect, type Page, test } from "@playwright/test";
import { copiedTexts, launch, send, startSession, transcript } from "./helpers.ts";

// A 1×1 PNG.
const PIXEL = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
	"base64",
);

const viewer = (page: Page) => page.getByRole("dialog", { name: /^Image \d+ of \d+$/ });

/** The images the app put on the clipboard. */
function copiedImages(app: ElectronApplication): Promise<Array<{ mimeType: string; bytes: number }> | undefined> {
	return app.evaluate(
		() =>
			(globalThis as { diffraE2eCopiedImages?: Array<{ mimeType: string; bytes: number }> }).diffraE2eCopiedImages,
	);
}

/** Waits until the run that goes on has ended. */
async function settled(page: Page) {
	await expect(page.getByRole("button", { name: "Send" })).toBeVisible({ timeout: 30_000 });
}

test("shows a tool's images under its collapsed group and in its step, and one large with ← →, Copy and Save as…", async () => {
	const { app, page, dir, errors, close } = await launch();
	await startSession(page, "screens 6");
	await expect(transcript(page).getByText("Tool result: 6 screens")).toBeVisible();
	await settled(page);
	const group = transcript(page).locator(".tlg").first();
	await expect(group.locator(".tlg-h")).toHaveAttribute("aria-expanded", "false");
	// Four thumbnails, then how many more.
	const thumbnails = group.getByRole("group", { name: "Images the tools returned" });
	await expect(thumbnails.getByRole("button", { name: /^Open Image/ })).toHaveCount(4);
	await expect(thumbnails.locator("img")).toHaveCount(4);
	await expect(thumbnails.getByRole("button", { name: "+2" })).toBeVisible();

	await thumbnails.getByRole("button", { name: "Open Image 2 of 6" }).click();
	await expect(viewer(page)).toHaveAccessibleName("Image 2 of 6");
	await expect(viewer(page).locator(".image-view img")).toBeVisible();
	await page.keyboard.press("ArrowRight");
	await expect(viewer(page)).toHaveAccessibleName("Image 3 of 6");
	await page.keyboard.press("ArrowLeft");
	await page.keyboard.press("ArrowLeft");
	await expect(viewer(page)).toHaveAccessibleName("Image 1 of 6");
	await viewer(page).getByRole("button", { name: "Copy image" }).click();
	await expect.poll(() => copiedImages(app)).toEqual([{ mimeType: "image/png", bytes: expect.any(Number) }]);
	await viewer(page).getByRole("button", { name: "Save as…" }).click();
	await expect.poll(() => existsSync(join(dir, "exports", "image.png"))).toBe(true);
	expect(
		readFileSync(join(dir, "exports", "image.png"))
			.subarray(1, 4)
			.toString(),
	).toBe("PNG");
	await page.keyboard.press("Escape");
	await expect(viewer(page)).toBeHidden();
	// The session stays: Esc closed the image, not an answer to anything.
	await expect(page.getByRole("button", { name: "Send" })).toBeVisible();

	// "+2" opens at the fifth; a click outside closes it.
	await thumbnails.getByRole("button", { name: "+2" }).click();
	await expect(viewer(page)).toHaveAccessibleName("Image 5 of 6");
	await page.mouse.click(5, 450);
	await expect(viewer(page)).toBeHidden();

	// Opened, the group shows the step, which opens to its images at a readable size.
	await group.locator(".tlg-h").click();
	await expect(thumbnails).toBeHidden();
	await group.getByRole("button", { name: /^e2e_screens/ }).click();
	await expect(group.locator(".tli-images img")).toHaveCount(6);
	const size = await group
		.locator(".tli-images img")
		.first()
		.evaluate((image: HTMLImageElement) => image.naturalWidth);
	expect(size).toBe(96);
	await group.getByRole("button", { name: "Open Image 6 of 6" }).click();
	await expect(viewer(page)).toHaveAccessibleName("Image 6 of 6");
	await viewer(page).getByRole("button", { name: "Close" }).click();

	// An attached image shows in the user's message in place of a count.
	await page.locator('input[type="file"]').setInputFiles({ name: "dot.png", mimeType: "image/png", buffer: PIXEL });
	await expect(page.getByRole("list", { name: "Attachments" }).getByText("dot.png")).toBeVisible();
	await send(page, "what is this");
	await expect(transcript(page).getByText("Echo: what is this · 1 image")).toBeVisible();
	const attached = transcript(page).locator(".umsg").last().getByRole("group", { name: "Attached images" });
	await expect(attached.locator("img")).toHaveCount(1);
	await attached.getByRole("button", { name: "Open Image 1 of 1" }).click();
	await expect(viewer(page)).toHaveAccessibleName("Image 1 of 1");
	await expect(viewer(page).getByRole("button", { name: "Next image" })).toBeHidden();
	await page.keyboard.press("Escape");
	expect(errors).toEqual([]);
	await close();
});

test("draws a Mermaid block once it is complete, switches to its code, copies it, and says why one fails", async () => {
	const { app, page, errors, close } = await launch();
	await startSession(page, "first");
	await expect(transcript(page).getByText("Echo: first")).toBeVisible();
	await settled(page);
	// Which came first while the reply streamed: the block's code, or the diagram.
	await page.evaluate(() => {
		const seen: string[] = [];
		(window as { seen?: string[] }).seen = seen;
		new MutationObserver(() => {
			const code = [...document.querySelectorAll(".tx pre code")].some((element) =>
				element.textContent?.includes("flowchart LR"),
			);
			if (code && !seen.includes("code")) seen.push("code");
			if (document.querySelector(".tx .diagram svg") && !seen.includes("diagram")) seen.push("diagram");
		}).observe(document.body, { subtree: true, childList: true, characterData: true });
	});
	await send(page, "diagram");
	const block = transcript(page).locator(".diagram-box").first();
	await expect(block.locator(".diagram svg")).toBeVisible({ timeout: 20_000 });
	expect(await page.evaluate(() => (window as { seen?: string[] }).seen)).toEqual(["code", "diagram"]);
	await expect(block.locator(".diagram")).toHaveAttribute("role", "img");
	await expect(block.locator(".diagram svg")).toContainText("Tool call");
	// Strict mode: nothing in the SVG runs or links.
	expect(await block.locator(".diagram svg script, .diagram svg foreignObject").count()).toBe(0);

	const view = block.getByRole("group", { name: "Show as" });
	await view.getByRole("button", { name: "Code" }).click();
	await expect(block.locator("pre code")).toContainText("B -->|deny| D[Blocked]");
	await expect(block.locator(".diagram")).toBeHidden();
	await view.getByRole("button", { name: "Diagram" }).click();
	await expect(block.locator(".diagram svg")).toBeVisible();
	await block.getByRole("button", { name: "Copy the diagram's source" }).click();
	await expect
		.poll(async () => (await copiedTexts(app))?.at(-1))
		.toContain("flowchart LR\n  A[Tool call] --> B{Ask?}");

	// The diagram follows the dark theme.
	const light = await block.locator(".diagram svg").innerHTML();
	await page.emulateMedia({ colorScheme: "dark" });
	await expect.poll(() => block.locator(".diagram svg").innerHTML()).not.toBe(light);
	await page.emulateMedia({ colorScheme: "light" });

	await settled(page);
	await send(page, "bad-diagram");
	const broken = transcript(page).locator(".diagram-box").last();
	await expect(broken.getByRole("note")).toContainText("The diagram could not be drawn:");
	await expect(broken.locator("pre code")).toContainText("A -->");
	await expect(broken.getByRole("group", { name: "Show as" })).toBeHidden();
	expect(errors).toEqual([]);
	await close();
});

test("renders math inline and as a block, and leaves prices and shell variables as text", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "diagram");
	const reply = transcript(page).locator(".md").last();
	await expect(reply.locator(".katex-display")).toHaveCount(1, { timeout: 20_000 });
	// One inline formula and the block's: the dollars in prose made none.
	await expect(reply.locator(".katex")).toHaveCount(2);
	await expect(reply.locator(".katex-display .katex-mathml annotation")).toHaveText(
		"\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2}",
	);
	await expect(reply.locator("p .katex .katex-mathml annotation")).toHaveText("e^{i\\pi} + 1 = 0");
	await expect(reply.getByText(/The plan costs \$5 and \$10 a month;/)).toBeVisible();
	await expect(reply.locator("code", { hasText: "echo $HOME" })).toBeVisible();
	await expect(reply.getByText(/and \$HOME stays text in prose too\./)).toBeVisible();
	// KaTeX's own fonts, from the app: the bundled stylesheet names them, and nothing came from the network.
	const font = await reply
		.locator(".katex-display .katex")
		.first()
		.evaluate((element) => getComputedStyle(element).fontFamily);
	expect(font).toContain("KaTeX_Main");
	expect(errors).toEqual([]);
	await close();
});

test("shows a visual in a sandboxed frame that fits its page, runs its scripts, and reaches neither the app nor the network", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "visual");
	const card = transcript(page).getByRole("region", { name: "Visual: Counter" });
	await expect(card).toBeVisible({ timeout: 20_000 });
	const frame = card.locator("iframe.visual-frame");
	await expect(frame).toHaveAttribute("sandbox", "allow-scripts");
	const inner = frame.contentFrame();
	await expect(inner.getByRole("heading", { name: "Counter" })).toBeVisible();
	await expect(inner.getByText("parent: blocked")).toBeVisible();
	await expect(inner.getByText("fetch: blocked")).toBeVisible();
	// The app's theme reaches the page through its variables.
	expect(await inner.locator("h1").evaluate((element) => getComputedStyle(element).color)).toBe("rgb(109, 40, 217)");
	// The card grows to the page's height.
	await expect.poll(async () => (await frame.boundingBox())?.height ?? 0).toBeGreaterThan(400);
	// The run goes on after the call; the conversation stops scrolling once it ends.
	await settled(page);

	await inner.getByRole("button", { name: "Add" }).click();
	await expect(inner.locator("#count")).toHaveText("1");
	// A link in the page navigates nowhere.
	await inner.getByRole("link", { name: "away" }).click();
	await expect(inner.getByRole("button", { name: "Add" })).toBeVisible();
	await inner.getByRole("button", { name: "Add" }).click();
	await inner.getByRole("button", { name: "Add" }).click();
	await expect(card.getByText("The page reported an error:")).toContainText("three");
	// A script that navigates anyway reaches no other page: the app page's CSP stops the frame.
	await inner.locator("body").evaluate(() => {
		location.href = "https://example.com/";
	});
	await expect.poll(() => page.frames().map((frame) => frame.url())).toContain("chrome-error://chromewebdata/");
	expect(page.frames().some((frame) => frame.url().startsWith("https:"))).toBe(false);

	// Reload starts the page over.
	await card.getByRole("button", { name: "Reload" }).click();
	await expect(frame.contentFrame().locator("#count")).toHaveText("0");
	await expect(card.getByText("The page reported an error:")).toBeHidden();

	await card.getByRole("button", { name: "Open large" }).click();
	const dialog = page.getByRole("dialog", { name: "Counter" });
	await expect(
		dialog.locator("iframe.visual-frame").contentFrame().getByRole("button", { name: "Add" }),
	).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(dialog).toBeHidden();
	// The page threw on purpose and its fetch was blocked by its policy; nothing else went wrong.
	expect(errors.filter((error) => !/Content Security Policy|^three$/.test(error))).toEqual([]);
	await close();
});
