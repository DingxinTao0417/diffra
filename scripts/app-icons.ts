// Writes the app's icons into build/ for electron-builder, from the logo the app draws in code (src/main/logo-png.ts):
// build/icon.ico for Windows and its installer, build/icon.icns for macOS. `npm run dist:win` and `dist:mac` run it
// before packaging, so the icons never differ from the logo and no image is kept in the repository.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { logoPng } from "../src/main/logo-png.ts";
import { icnsFile, icoFile } from "./icon-files.ts";

// The sizes Windows picks from for the taskbar, Start, Explorer's views and the installer; below 48 pixels the logo's
// small version, as the design kit's icon.ico has it.
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];

const build = join(dirname(fileURLToPath(import.meta.url)), "..", "build");
mkdirSync(build, { recursive: true });
writeFileSync(
	join(build, "icon.ico"),
	icoFile(ICO_SIZES.map((size) => ({ size, png: logoPng(size, size < 48 ? "small" : "symbol") }))),
);
// A macOS app icon brings its own tile: the design kit's diffra-icon-macos.svg.
writeFileSync(
	join(build, "icon.icns"),
	icnsFile((size) => logoPng(size, "macos")),
);
console.log(`wrote icon.ico and icon.icns into ${build}`);
