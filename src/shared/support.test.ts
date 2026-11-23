import { describe, expect, it } from "vitest";
import { parseChangelog } from "./support.ts";

const CHANGELOG = `# Changelog

## [Unreleased]

### Added

- Something not released yet.

## [0.2.1] - 2026-11-23

### Fixed

- A message sent while a run recorded its files runs once the run settles.

## [0.2.0] - 2026-11-22

### Added

- Structured decisions.
- Background shell commands.

## [0.1.0]

- First release.
`;

describe("parseChangelog", () => {
	it("lists the releases newest first with their dates and bodies, without Unreleased", () => {
		expect(parseChangelog(CHANGELOG, 10)).toEqual([
			{
				version: "0.2.1",
				date: "2026-11-23",
				body: "### Fixed\n\n- A message sent while a run recorded its files runs once the run settles.",
			},
			{
				version: "0.2.0",
				date: "2026-11-22",
				body: "### Added\n\n- Structured decisions.\n- Background shell commands.",
			},
			{ version: "0.1.0", date: null, body: "- First release." },
		]);
	});

	it("keeps at most the newest `limit` releases and reads Windows line ends", () => {
		const releases = parseChangelog(CHANGELOG.replaceAll("\n", "\r\n"), 1);
		expect(releases.map(({ version }) => version)).toEqual(["0.2.1"]);
		expect(releases[0]?.body).not.toContain("\r");
	});

	it("finds nothing in a file without releases", () => {
		expect(parseChangelog("# Changelog\n\n## [Unreleased]\n\n- Soon.\n", 5)).toEqual([]);
	});
});
