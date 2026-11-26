// The composer end to end: `/` and `@` completion, the ＋ menu with prompt templates, attaching an image
// (picked or dropped), the warning when the model can't read images, a long paste folded into a chip,
// and drafts that stay with their session when the composer unmounts.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { launch, openPane, openWorkspace, send, sidebar, startSession, transcript } from "./helpers.ts";

// A 1×1 PNG.
const PIXEL = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
	"base64",
);
const box = (page: Page) => page.getByRole("textbox", { name: "Message" });
const suggestions = (page: Page) => page.getByRole("listbox", { name: "Suggestions" });
const attachments = (page: Page) => page.getByRole("list", { name: "Attachments" });

test("keeps each session's unsent draft across sessions, Settings and the tree", async () => {
	const { page, errors, close } = await launch();
	try {
		const side = sidebar(page);
		const first = "Unsent prompt A\n第二行 ";
		const second = "Unsent prompt B";
		await startSession(page, "Draft session A");
		await expect(transcript(page).getByText("Echo: Draft session A")).toBeVisible();
		await box(page).fill(first);
		await page
			.locator('input[type="file"]')
			.setInputFiles({ name: "draft.png", mimeType: "image/png", buffer: PIXEL });
		await expect(attachments(page).getByText("draft.png")).toBeVisible();

		await side.getByRole("button", { name: "New session", exact: true }).click();
		await expect(box(page)).toHaveValue("");
		await send(page, "Draft session B");
		await expect(transcript(page).getByText("Echo: Draft session B")).toBeVisible();
		await box(page).fill(second);
		await side.getByRole("button", { name: "Settings", exact: true }).click();
		await expect(box(page)).toBeHidden();
		await page.getByRole("button", { name: "← Back to sessions" }).click();
		await expect(box(page)).toHaveValue(second);
		await expect(attachments(page)).toBeHidden();

		const switchTo = (name: string) => side.getByRole("button", { name: new RegExp(name) }).click();
		await switchTo("Draft session A");
		await expect(box(page)).toHaveValue(first);
		await expect(attachments(page).getByText("draft.png")).toBeVisible();
		await openPane(page, "Files");
		await page.getByRole("button", { name: "hello.txt", exact: true }).click();
		await page.getByRole("button", { name: "@ Mention" }).click();
		const mentioned = `${first}@hello.txt `;
		await expect(box(page)).toHaveValue(mentioned);
		await page.getByRole("button", { name: "Session menu" }).click();
		await page.getByRole("menuitem", { name: /Tree/ }).click();
		await expect(box(page)).toBeHidden();
		await page.getByRole("button", { name: "Back to the session" }).click();
		await expect(box(page)).toHaveValue(mentioned);
		await expect(attachments(page).getByText("draft.png")).toBeVisible();

		await page.getByRole("button", { name: "Send", exact: true }).click();
		await expect(box(page)).toHaveValue("");
		await expect(attachments(page)).toBeHidden();
		await switchTo("Draft session B");
		await expect(box(page)).toHaveValue(second);
		await switchTo("Draft session A");
		await expect(box(page)).toHaveValue("");
		await expect(attachments(page)).toBeHidden();
		expect(errors).toEqual([]);
	} finally {
		await close();
	}
});

test("keeps a separate draft on the new-session page until sent", async () => {
	const { page, errors, close } = await launch();
	try {
		const side = sidebar(page);
		const newSession = side.getByRole("button", { name: "New session", exact: true });
		await startSession(page, "Existing session");
		await expect(transcript(page).getByText("Echo: Existing session")).toBeVisible();
		await newSession.click();
		await box(page).fill("First message draft");
		await side.getByRole("button", { name: /Existing session/ }).click();
		await expect(box(page)).toHaveValue("");
		await newSession.click();
		await expect(box(page)).toHaveValue("First message draft");
		await box(page).press("Enter");
		await expect(transcript(page).getByText("Echo: First message draft")).toBeVisible();
		await newSession.click();
		await expect(box(page)).toHaveValue("");
		expect(errors).toEqual([]);
	} finally {
		await close();
	}
});

test("completes `/` commands and `@` files, and a command picked with Enter is sent", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();

	await box(page).fill("/e2e-p");
	await expect(suggestions(page).getByRole("option", { name: /^\/e2e-pick/ })).toBeVisible();
	await box(page).press("Tab");
	await expect(box(page)).toHaveValue("/e2e-pick ");
	await expect(suggestions(page)).toBeHidden();

	// `/` alone lists every command in groups, the recommended ones first and not again in their own group.
	await box(page).fill("/");
	const group = (name: string) => suggestions(page).getByRole("group", { name, exact: true });
	await expect(suggestions(page).getByRole("group").first()).toHaveAccessibleName("Recommended");
	await expect(group("Recommended").getByRole("option", { name: /^\/compact/ })).toBeVisible();
	await expect(group("Built-in").getByRole("option", { name: /^\/compact/ })).toHaveCount(0);
	await expect(group("Built-in").getByRole("option", { name: /^\/fork/ })).toBeVisible();
	await expect(group("Skills").getByRole("option").first()).toBeAttached();
	// Up from the first option goes to the last, which scrolls into view.
	await box(page).press("ArrowUp");
	await expect(suggestions(page).getByRole("option", { selected: true })).toBeInViewport();
	await box(page).press("Escape");

	await box(page).fill("/comp");
	const compact = suggestions(page).getByRole("option", { name: /^\/compact/ });
	await expect(compact).toContainText("Compact the context");
	await expect(compact).toContainText("[instructions]");
	await box(page).press("Escape");
	await expect(suggestions(page)).toBeHidden();

	await box(page).fill("/e2e-con");
	await expect(suggestions(page).getByRole("option", { name: /^\/e2e-confirm/ })).toBeVisible();
	await box(page).press("Enter");
	const confirm = page.getByRole("region", { name: "Deploy to staging?" });
	await confirm.getByRole("button", { name: "Yes" }).click();
	await expect(transcript(page).getByText("Confirmed yes")).toBeVisible();

	await box(page).fill("read @hel");
	await expect(suggestions(page).getByRole("option", { name: "hello.txt" })).toBeVisible();
	await box(page).press("Enter");
	await expect(box(page)).toHaveValue("read @hello.txt ");
	await box(page).press("Enter");
	await expect(transcript(page).getByText("The file says: hello from the file")).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("the new-session page lists recommended commands, templates and skills, and a first message calls a skill", async () => {
	const { page, dir, errors, close } = await launch();
	mkdirSync(join(dir, "agent", "skills", "notes"), { recursive: true });
	writeFileSync(
		join(dir, "agent", "skills", "notes", "SKILL.md"),
		"---\nname: notes\ndescription: Take notes\n---\nSteps.\n",
	);
	mkdirSync(join(dir, "agent", "prompts"), { recursive: true });
	writeFileSync(join(dir, "agent", "prompts", "fix-tests.md"), "---\ndescription: Fix failing tests\n---\nFix them.");
	await openWorkspace(page);

	// No session yet: what a session there will have, without the commands that act on a session.
	await box(page).fill("/");
	const group = (name: string) => suggestions(page).getByRole("group", { name, exact: true });
	await expect(group("Recommended").getByRole("option", { name: /^\/plan/ })).toBeVisible();
	await expect(group("Recommended").getByRole("option", { name: /^\/goal/ })).toBeVisible();
	await expect(group("Prompt templates").getByRole("option", { name: /^\/fix-tests/ })).toBeVisible();
	await expect(group("Skills").getByRole("option", { name: /^\/skill:notes/ })).toBeVisible();
	await expect(group("Built-in")).toHaveCount(0);

	// The first message calls the skill in the session it starts.
	await box(page).fill("/skill:no");
	await box(page).press("Tab");
	await expect(box(page)).toHaveValue("/skill:notes ");
	await send(page, "/skill:notes now");
	await expect(transcript(page).getByText(/Echo: .*Steps\./s)).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("＋ attaches files and starts a prompt template; images go to the model, with a warning when it can't read them", async () => {
	const { page, dir, errors, close } = await launch();
	mkdirSync(join(dir, "agent", "prompts"), { recursive: true });
	writeFileSync(join(dir, "agent", "prompts", "fix-tests.md"), "---\ndescription: Fix failing tests\n---\nFix them.");
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();

	await page.getByRole("button", { name: "Add", exact: true }).click();
	const menu = page.getByRole("menu", { name: "Add" });
	await expect(menu.getByRole("menuitem", { name: /Attach files or images/ })).toBeVisible();
	await expect(menu.getByRole("menuitem", { name: /^Plan/ })).toBeVisible();
	await menu.getByRole("menuitem", { name: /Prompt templates\s*1 ▸/ }).click();
	await page.getByRole("menu", { name: "Add" }).getByRole("menuitem", { name: "fix-tests" }).click();
	await expect(box(page)).toHaveValue("/fix-tests ");
	await box(page).fill("");

	await page.locator('input[type="file"]').setInputFiles({ name: "dot.png", mimeType: "image/png", buffer: PIXEL });
	await expect(attachments(page).getByText("dot.png")).toBeVisible();
	await send(page, "what is this");
	await expect(transcript(page).getByText("Echo: what is this · 1 image")).toBeVisible();
	const message = transcript(page).locator(".umsg").last();
	await expect(
		message.getByRole("group", { name: "Attached images" }).getByRole("button", { name: "Open Image 1 of 1" }),
	).toBeVisible();
	await expect(message).toContainText("dot.png");
	await expect(attachments(page)).toBeHidden();

	// faux-think reads text only.
	await page.getByRole("button", { name: "Model: faux-1" }).click();
	await page
		.getByRole("dialog", { name: "Model menu" })
		.getByRole("option", { name: /faux-think/ })
		.click();
	await expect(page.getByRole("button", { name: /^Model: faux-think/ })).toBeVisible();
	await page.evaluate(
		(bytes) => {
			const data = new DataTransfer();
			data.items.add(new File([new Uint8Array(bytes)], "dropped.png", { type: "image/png" }));
			document.body.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }));
		},
		[...PIXEL],
	);
	await expect(attachments(page).getByText("dropped.png")).toBeVisible();
	await expect(page.getByText("faux-think can't read images; it will see a placeholder")).toBeVisible();
	await attachments(page).getByRole("button", { name: "Remove dropped.png" }).click();
	await expect(page.getByText(/can't read images/)).toBeHidden();
	expect(errors).toEqual([]);
	await close();
});

test("shows where dragged files go while they are over the window", async () => {
	const { page, errors, close } = await launch();
	await openWorkspace(page);
	const drag = (type: string) =>
		page.evaluate((name) => {
			const data = new DataTransfer();
			data.items.add(new File(["notes"], "notes.txt", { type: "text/plain" }));
			document.body.dispatchEvent(new DragEvent(name, { dataTransfer: data, bubbles: true, cancelable: true }));
		}, type);
	await drag("dragenter");
	await expect(page.getByText("Drop files here to attach")).toBeVisible();
	await drag("dragleave");
	await expect(page.getByText("Drop files here to attach")).toBeHidden();
	await drag("dragenter");
	await drag("drop");
	await expect(page.getByText("Drop files here to attach")).toBeHidden();
	await expect(attachments(page).getByText("notes.txt")).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});

test("shows a session starting, and keeps what is typed meanwhile for the session's box", async () => {
	const { page, errors, close } = await launch({ env: { DIFFRA_E2E_SLOW_START: "1" } });
	await startSession(page, "first message");
	await expect(page.getByText("Starting…")).toBeVisible();
	await expect(page.getByRole("button", { name: "Send" })).toBeDisabled();
	await box(page).fill("Draft typed while starting");
	await expect(transcript(page).getByText("Echo: first message")).toBeVisible({ timeout: 10_000 });
	await expect(box(page)).toHaveValue("Draft typed while starting");
	await expect(page.getByText("Starting…")).toBeHidden();
	expect(errors).toEqual([]);
	await close();
});

test("folds a long paste into a chip and sends it with the message", async () => {
	const { page, errors, close } = await launch();
	await startSession(page, "hello");
	await expect(transcript(page).getByText("Echo: hello")).toBeVisible();
	const pasted = Array.from({ length: 30 }, (_, line) => `pasted line ${line + 1}`).join("\n");
	await box(page).fill("Summarize this");
	await box(page).evaluate((element, text) => {
		const data = new DataTransfer();
		data.setData("text/plain", text);
		element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
	}, pasted);
	await expect(attachments(page).getByText("Pasted text · 30 lines")).toBeVisible();
	await expect(box(page)).toHaveValue("Summarize this");
	await box(page).press("Enter");
	await expect(transcript(page).getByText(/Echo: Summarize this\s+pasted line 1/)).toBeVisible();
	expect(errors).toEqual([]);
	await close();
});
