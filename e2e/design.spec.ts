// The Design tab end to end on the faux model: design_write puts a prototype on the canvas and opens the tab, its
// artboards show as live sandboxed frames that link the session's files and reach neither the app nor the network,
// design_edit changes it, a deck draws a slide per artboard, Comment picks an element and sends the comment, the
// exports land in the test's folder, Save to project writes into the session's folder, and Undo last turn takes the
// last turn's designs back.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type ElectronApplication, expect, type Page, test } from "@playwright/test";
import { launch, openedLinks, send, startSession, transcript } from "./helpers.ts";

/** Waits until the run that goes on has ended. */
async function settled(page: Page) {
	await expect(page.getByRole("button", { name: "Send" })).toBeVisible({ timeout: 30_000 });
}

const pane = (page: Page) => page.getByRole("tabpanel", { name: "Design" });

/** Waits until the hidden windows that draw snapshots are gone: quitting while one draws waits for it. */
async function snapshotsDrawn(app: ElectronApplication) {
	await expect
		.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), { timeout: 20_000 })
		.toBe(1);
}

test("draws designs on the canvas, comments on an element, exports and saves them, and undoes a turn", async () => {
	const { app, page, dir, project, errors, close } = await launch();
	writeFileSync(join(project, "design.css"), "#title { color: rgb(1, 2, 3); }");
	await startSession(page, "design-write home");
	await expect(transcript(page).getByText("Tool result: Prototype home")).toBeVisible({ timeout: 20_000 });
	await settled(page);

	// The tool opened the tab behind the one on screen, with a dot; it shows once picked.
	await page.getByRole("tab", { name: "Design" }).click();
	const canvas = pane(page).locator(".dsg-canvas");
	await expect(pane(page).locator(".dsg-board")).toHaveCount(3);
	await expect(pane(page).getByRole("button", { name: "Landing · Phone" })).toBeVisible();

	// Fit all and zoom in until the artboards are live frames.
	await pane(page).getByRole("button", { name: "Zoom to 100%" }).click();
	const frame = pane(page).locator("iframe.dsg-frame").first();
	await expect(frame).toHaveAttribute("sandbox", "allow-scripts");
	const inner = frame.contentFrame();
	await expect(inner.getByRole("heading", { name: "Hello canvas" })).toBeVisible();
	await expect(inner.getByText("fetch: blocked")).toBeVisible();
	// The page linked the session's stylesheet.
	await expect
		.poll(() => inner.locator("#title").evaluate((element) => getComputedStyle(element).color))
		.toBe("rgb(1, 2, 3)");

	// A comment on the heading, sent as a message.
	await pane(page).getByRole("button", { name: "Comment" }).click();
	await expect.poll(() => inner.locator("html").evaluate((element) => element.style.cursor)).toBe("crosshair");
	// The artboard is wider than the pane at 100%, so the click goes to the element itself, not to a point on screen.
	await inner.locator("#title").dispatchEvent("click");
	const draft = pane(page).locator(".dsg-draft");
	await expect(draft.locator("code")).toHaveText("#title");
	await draft.getByRole("textbox").fill("Make it bigger.");
	await draft.getByRole("button", { name: "Add comment" }).click();
	await expect(pane(page).locator(".dsg-cmts .cmt")).toHaveCount(1);
	await pane(page).getByRole("button", { name: "Send comments to Diffra" }).click();
	await expect(transcript(page).getByText("1 review comment · home")).toBeVisible({ timeout: 20_000 });
	await settled(page);

	// An edit changes the frame.
	await send(page, "design-edit home");
	await expect(transcript(page).getByText("Tool result: Changed Prototype home")).toBeVisible({ timeout: 20_000 });
	await settled(page);
	await expect(pane(page).locator("iframe.dsg-frame").first().contentFrame().getByRole("heading")).toHaveText(
		"Hello again",
	);

	// A deck adds a slide per artboard.
	await send(page, "design-deck pitch");
	await settled(page);
	await expect(pane(page).locator(".dsg-board")).toHaveCount(6);
	await pane(page).getByRole("button", { name: "Fit all" }).click();

	// Present shows a slide full screen; the arrow keys move and Esc closes it. Its page is read in main: the window is
	// made there, and a key goes in as the system sends it, before the page sees it.
	await pane(page).getByRole("button", { name: "Pitch · Slide 1" }).click();
	await pane(page).getByRole("button", { name: "Present" }).click();
	const presentHeading = () =>
		app.evaluate(async ({ BrowserWindow }) => {
			const window = BrowserWindow.getAllWindows().find((each) => each.isFullScreen() && !each.isDestroyed());
			if (!window) return null;
			// The deck's page shows one slide: the script marks it, and the others stay in the document.
			return window.webContents.executeJavaScript(
				"document.querySelector('section[data-slide][data-diffra-shown] h1')?.textContent ?? null",
			);
		});
	const key = (keyCode: string) =>
		app.evaluate(({ BrowserWindow }, code) => {
			const window = BrowserWindow.getAllWindows().find((each) => each.isFullScreen() && !each.isDestroyed());
			window?.webContents.sendInputEvent({ type: "keyDown", keyCode: code });
		}, keyCode);
	await expect.poll(presentHeading, { timeout: 20_000 }).toBe("One");
	await key("Right");
	await expect.poll(presentHeading).toBe("Two");
	await key("Escape");
	await expect
		.poll(() =>
			app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((each) => each.isFullScreen())),
		)
		.toBe(false);

	// A deck's PDF has a page per slide.
	await pane(page).getByRole("button", { name: "Export" }).click();
	await page.getByRole("menuitem", { name: "PDF, one slide a page" }).click();
	await expect.poll(() => existsSync(join(dir, "exports", "pitch.pdf"))).toBe(true);
	await expect
		.poll(() => (readFileSync(join(dir, "exports", "pitch.pdf"), "latin1").match(/\/Type\s*\/Page\b/g) ?? []).length)
		.toBe(3);

	// Exports go where the save dialog says (the test's folder).
	await pane(page).getByRole("button", { name: "Landing · Phone" }).click();
	await pane(page).getByRole("button", { name: "Export" }).click();
	await page.getByRole("menuitem", { name: "HTML file" }).click();
	await expect.poll(() => existsSync(join(dir, "exports", "home.html"))).toBe(true);
	expect(readFileSync(join(dir, "exports", "home.html"), "utf8")).toContain("<style>#title { color: rgb(1, 2, 3); }");
	await pane(page).getByRole("button", { name: "Export" }).click();
	await page.getByRole("menuitem", { name: /^PNG of/ }).click();
	await expect.poll(() => existsSync(join(dir, "exports", "home-phone.png"))).toBe(true);
	expect(
		readFileSync(join(dir, "exports", "home-phone.png"))
			.subarray(1, 4)
			.toString(),
	).toBe("PNG");

	// Save to project writes into the session's folder, and asks before replacing.
	await pane(page).getByRole("button", { name: "Save to project" }).click();
	await page.getByRole("menuitem", { name: /^Whole canvas/ }).click();
	await expect(pane(page).getByText("Saved to design/canvas.diffra-design.")).toBeVisible();
	const manifest = JSON.parse(readFileSync(join(project, "design", "canvas.diffra-design", "manifest.json"), "utf8"));
	expect(manifest.designs.map((design: { name: string }) => design.name)).toEqual(["home", "pitch"]);
	await pane(page).getByRole("button", { name: "Save to project" }).click();
	await page.getByRole("menuitem", { name: /^Whole canvas/ }).click();
	await page.getByRole("dialog", { name: "Replace it?" }).getByRole("button", { name: "Replace" }).click();
	await expect(pane(page).getByText("Saved to design/canvas.diffra-design.")).toBeVisible();

	// Undo last turn takes the deck back.
	await pane(page).getByRole("button", { name: "Undo last turn" }).click();
	const undo = page.getByRole("dialog", { name: "Undo this turn?" });
	await expect(undo.getByText("pitch")).toBeVisible();
	await undo.getByRole("button", { name: "Undo this turn" }).click();
	await expect(undo).toBeHidden();
	await expect(pane(page).locator(".dsg-board")).toHaveCount(3);
	await expect(canvas).toBeVisible();

	// The page's fetch was blocked by its policy on purpose; nothing else went wrong.
	expect(errors.filter((error) => !/Content Security Policy/.test(error))).toEqual([]);
	await snapshotsDrawn(app);
	await close();
});

/** A PNG's width and height, from its IHDR chunk. */
function pngSize(bytes: Buffer): { width: number; height: number } {
	return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** The designs' limit error a window shows, as its toast. */
const alert = (page: Page) => page.getByRole("alert");

test("keeps a design's page from navigating away, refreshing or opening a window", async () => {
	const { app, page, close } = await launch();
	// What the design windows asked Electron to navigate to, and where they went: the guard stops a page's own
	// navigation (design-windows.ts), so only main's loads arrive.
	await app.evaluate(({ app }) => {
		const records = { navigations: [] as string[], navigated: [] as string[] };
		(globalThis as unknown as { diffraE2eDesign: typeof records }).diffraE2eDesign = records;
		app.on("web-contents-created", (_event, contents) => {
			contents.on("will-navigate", (_event, url) => records.navigations.push(url));
			contents.on("did-navigate", (_event, url) => records.navigated.push(url));
		});
	});
	await startSession(page, "design-hostile hostile");
	await expect(transcript(page).getByText("Tool result: Prototype hostile")).toBeVisible({ timeout: 20_000 });
	await settled(page);

	// The artboards on screen are live frames; Fit all draws the rest in the hidden window, whose page then tries to
	// leave with location.href, a refresh and a popup.
	await page.getByRole("tab", { name: "Design" }).click();
	const canvas = pane(page).locator(".dsg-canvas");
	await pane(page).getByRole("button", { name: "Fit all" }).click();
	await expect.poll(() => pane(page).locator("img.dsg-shot").count()).toBeGreaterThan(0);
	type Records = { navigations: string[]; navigated: string[] };
	const records = async () =>
		app.evaluate(() => (globalThis as unknown as { diffraE2eDesign: Records }).diffraE2eDesign);
	await expect
		.poll(async () => (await records()).navigations.filter((url) => url.includes("example.com")).length, {
			timeout: 20_000,
		})
		.toBeGreaterThan(0);
	expect((await records()).navigated.filter((url) => url.includes("example.com"))).toEqual([]);
	expect(await openedLinks(app)).toEqual([]);
	await expect.poll(() => app.windows().filter((window) => window.url().includes("example.com")).length).toBe(0);
	// The page was drawn as it was: the snapshot is a picture of the design, not of a browser's error page.
	await expect(pane(page).locator("img.dsg-shot").first()).toHaveAttribute("src", /^data:image\/png;base64,/);
	await expect(canvas).toBeVisible();

	// Present is the other window a page runs at the top of: its slide's navigation is stopped too, and the keys still
	// page the deck.
	await send(page, "design-hostile-deck show");
	await expect(transcript(page).getByText("Tool result: Deck show")).toBeVisible({ timeout: 20_000 });
	await settled(page);
	await pane(page).getByRole("button", { name: "Hostile deck · Slide 1" }).click();
	await pane(page).getByRole("button", { name: "Present" }).click();
	const shown = () =>
		app.evaluate(async ({ BrowserWindow }) => {
			const window = BrowserWindow.getAllWindows().find((each) => each.isFullScreen() && !each.isDestroyed());
			if (!window) return null;
			return window.webContents.executeJavaScript(
				"document.querySelector('section[data-slide][data-diffra-shown] h1')?.textContent ?? null",
			);
		});
	await expect.poll(shown, { timeout: 20_000 }).toBe("Hostile one");
	await expect
		.poll(async () => (await records()).navigations.filter((url) => url.includes("present-secret")).length, {
			timeout: 20_000,
		})
		.toBeGreaterThan(0);
	expect((await records()).navigated.filter((url) => url.includes("example.com"))).toEqual([]);
	await app.evaluate(({ BrowserWindow }) => {
		const window = BrowserWindow.getAllWindows().find((each) => each.isFullScreen() && !each.isDestroyed());
		window?.webContents.sendInputEvent({ type: "keyDown", keyCode: "Right" });
	});
	await expect.poll(shown).toBe("Hostile two");
	await app.evaluate(({ BrowserWindow }) => {
		const window = BrowserWindow.getAllWindows().find((each) => each.isFullScreen() && !each.isDestroyed());
		window?.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
	});
	await expect
		.poll(() =>
			app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((each) => each.isFullScreen())),
		)
		.toBe(false);
	await snapshotsDrawn(app);
	await close();
});

test("shows a tall prototype's snapshot at its width and exports the whole page as a PNG", async () => {
	const { app, page, dir, close } = await launch();
	await startSession(page, "design-tall tall");
	await expect(transcript(page).getByText("Tool result: Prototype tall")).toBeVisible({ timeout: 20_000 });
	await settled(page);

	// Fit all draws the artboards as snapshots (below 25% zoom). A snapshot is drawn at a quarter of the page and cut
	// at 4,000 pixels: it fills the artboard's width, keeps its ratio, and starts at the top; object-fit: cover
	// stretched it to the tall artboard instead.
	await page.getByRole("tab", { name: "Design" }).click();
	await pane(page).getByRole("button", { name: "Fit all" }).click();
	const board = pane(page).locator(".dsg-board").first();
	const shot = board.locator("img.dsg-shot");
	await expect(shot).toBeVisible({ timeout: 20_000 });
	const boardBox = await board.boundingBox();
	const shotBox = await shot.boundingBox();
	if (!boardBox || !shotBox) throw new Error("The artboard is not drawn.");
	// The page is 1,440 pixels wide and the snapshot was cut at 4,000 of its 10,000 pixels: 1000 / 360 in its PNG.
	expect(shotBox.height / shotBox.width).toBeCloseTo(1000 / 360, 1);
	expect(Math.abs(shotBox.y - boardBox.y)).toBeLessThan(1);
	// An artboard no frame has measured is as tall as the snapshot it shows, not the default height.
	const measured = await board.boundingBox();
	expect(measured && Math.abs(measured.height - shotBox.height)).toBeLessThan(1);

	// Export draws the whole page: 10,000 device pixels at 2× would be cut at 16,384, so it is drawn at 1.6384×, whose
	// width says the scale was reduced (2× would be 2,880) and whose bottom is the page's green end, not its red middle.
	await pane(page).getByRole("button", { name: "Export" }).click();
	await page.getByRole("menuitem", { name: /^PNG of/ }).click();
	const file = join(dir, "exports", "tall-desktop.png");
	await expect.poll(() => existsSync(file), { timeout: 20_000 }).toBe(true);
	const png = readFileSync(file);
	const size = pngSize(png);
	expect(size.height).toBe(16_384);
	expect(size.width).toBeGreaterThan(2350);
	expect(size.width).toBeLessThan(2370);
	const bottom = await app.evaluate(({ nativeImage }, data) => {
		const image = nativeImage.createFromBuffer(Buffer.from(data, "base64"));
		const { width, height } = image.getSize();
		const bitmap = image.toBitmap();
		const at = ((height - 1) * width + Math.floor(width / 2)) * 4;
		return { b: bitmap[at] ?? 0, g: bitmap[at + 1] ?? 0, r: bitmap[at + 2] ?? 0 };
	}, png.toString("base64"));
	expect(bottom.g).toBeGreaterThan(150);
	expect(bottom.r).toBeLessThan(100);
	await snapshotsDrawn(app);
	await close();
});

test("imports a canvas under new names, and refuses one over the designs' limit", async () => {
	const { app, page, project, close } = await launch();
	await startSession(page, "design-write home");
	await expect(transcript(page).getByText("Tool result: Prototype home")).toBeVisible({ timeout: 20_000 });
	await settled(page);

	// The folder picker answers the project folder (e2e/helpers.ts): a canvas with a design named like the session's.
	const design = (name: string, title: string, file: string) => ({
		name,
		title,
		kind: "prototype",
		viewports: [],
		file,
	});
	writeFileSync(join(project, "home.html"), "<h1>Imported home</h1>");
	writeFileSync(
		join(project, "manifest.json"),
		JSON.stringify({
			version: 1,
			designs: [design("home", "Home", "home.html")],
			places: { "home/desktop": { x: 40, y: 50, user: true }, "gone/desktop": { x: 1, y: 2, user: false } },
		}),
	);
	await page.getByRole("tab", { name: "Design" }).click();
	await pane(page).getByRole("button", { name: "Import canvas…" }).click();
	await expect(pane(page).getByText("1 designs put on the canvas.")).toBeVisible({ timeout: 20_000 });
	await expect(pane(page).getByRole("button", { name: "Home · Desktop" })).toBeVisible();
	await expect(pane(page).locator(".dsg-board")).toHaveCount(6);

	// A canvas that would bring the session past its 50 designs is refused whole.
	const fillers = Array.from({ length: 50 }, (_, index) => `other-${index}`);
	for (const name of fillers) writeFileSync(join(project, `${name}.html`), `<h1>${name}</h1>`);
	writeFileSync(
		join(project, "manifest.json"),
		JSON.stringify({
			version: 1,
			designs: fillers.map((name) => design(name, name, `${name}.html`)),
			places: {},
		}),
	);
	await pane(page).getByRole("button", { name: "Import canvas…" }).click();
	await expect(alert(page)).toContainText("A session keeps at most 50 designs");
	await expect(pane(page).locator(".dsg-board")).toHaveCount(6);
	await snapshotsDrawn(app);
	await close();
});
