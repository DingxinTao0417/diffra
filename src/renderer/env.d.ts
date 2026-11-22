// The bridge the preload script exposes.
import type { DiffraBridge } from "../shared/ipc.ts";

declare global {
	interface Window {
		diffra: DiffraBridge;
	}
}
