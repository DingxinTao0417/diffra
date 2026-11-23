import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FilesChange } from "../shared/files.ts";
import { FolderWatcher, type WatchFolder } from "./file-watch.ts";

// A watcher whose events the test sends.
function fakeWatch() {
	const watched: string[] = [];
	let send: (name: string | null) => void = () => {};
	let fail: (error: Error) => void = () => {};
	let closed = 0;
	const watch: WatchFolder = (folder, onEvent, onError) => {
		watched.push(folder);
		send = onEvent;
		fail = onError;
		return {
			close: () => {
				closed += 1;
			},
		};
	};
	return {
		watch,
		watched,
		send: (name: string | null) => send(name),
		fail: (error: Error) => fail(error),
		closed: () => closed,
	};
}

let changes: FilesChange[];

beforeEach(() => {
	vi.useFakeTimers();
	changes = [];
});

afterEach(() => {
	vi.useRealTimers();
});

function watcher(watch: WatchFolder): FolderWatcher {
	return new FolderWatcher({ watch, onChange: (change) => changes.push(change) });
}

describe("FolderWatcher", () => {
	it("collects the files that changed until the folder is quiet, and sends them together", () => {
		const fake = fakeWatch();
		const folder = watcher(fake.watch);
		expect(folder.start("/project")).toBe(true);
		expect(fake.watched).toEqual(["/project"]);
		fake.send("a.txt");
		vi.advanceTimersByTime(100);
		fake.send("src\\b.txt");
		fake.send("a.txt");
		vi.advanceTimersByTime(149);
		expect(changes).toEqual([]);
		vi.advanceTimersByTime(1);
		expect(changes).toEqual([{ kind: "changed", paths: ["a.txt", "src/b.txt"] }]);
	});

	it("sends at least once a second while changes keep coming", () => {
		const fake = fakeWatch();
		watcher(fake.watch).start("/project");
		for (let tick = 0; tick < 15; tick += 1) {
			fake.send(`log-${tick}.txt`);
			vi.advanceTimersByTime(100);
		}
		expect(changes.length).toBeGreaterThanOrEqual(1);
		expect(changes[0]).toEqual({
			kind: "changed",
			paths: Array.from({ length: 10 }, (_, tick) => `log-${tick}.txt`),
		});
	});

	it("turns too many files, or an event that names none, into a reset", () => {
		const fake = fakeWatch();
		watcher(fake.watch).start("/project");
		for (let index = 0; index < 250; index += 1) fake.send(`node_modules/x/${index}.js`);
		vi.advanceTimersByTime(150);
		fake.send(null);
		vi.advanceTimersByTime(150);
		expect(changes).toEqual([{ kind: "reset" }, { kind: "reset" }]);
	});

	it("follows git's index and HEAD as status changes and leaves its other files out", () => {
		const fake = fakeWatch();
		watcher(fake.watch).start("/project");
		fake.send(".git/objects/ab/cdef");
		fake.send(".git\\index.lock");
		vi.advanceTimersByTime(1000);
		expect(changes).toEqual([]);
		fake.send(".git\\index");
		vi.advanceTimersByTime(150);
		fake.send(".git/HEAD");
		fake.send("src/a.ts");
		vi.advanceTimersByTime(150);
		expect(changes).toEqual([{ kind: "status" }, { kind: "changed", paths: ["src/a.ts"] }]);
	});

	it("stops: closes the system's watcher and drops what was not sent", () => {
		const fake = fakeWatch();
		const folder = watcher(fake.watch);
		folder.start("/project");
		fake.send("a.txt");
		folder.stop();
		vi.advanceTimersByTime(2000);
		expect(changes).toEqual([]);
		expect(fake.closed()).toBe(1);
		expect(folder.watching).toBe(false);
		// Starting again watches anew; starting while watching closes the first watcher.
		folder.start("/other");
		folder.start("/other");
		expect(fake.closed()).toBe(2);
		expect(fake.watched).toEqual(["/project", "/other", "/other"]);
	});

	it("stops after the system's watcher fails, and windows read everything again", () => {
		const fake = fakeWatch();
		const folder = watcher(fake.watch);
		folder.start("/project");
		vi.spyOn(console, "error").mockImplementation(() => {});
		fake.fail(new Error("EPERM"));
		expect(folder.watching).toBe(false);
		expect(changes).toEqual([{ kind: "reset" }]);
		const refused = watcher(() => {
			throw new Error("ENOSPC");
		});
		expect(refused.start("/project")).toBe(false);
		expect(refused.watching).toBe(false);
	});
});
