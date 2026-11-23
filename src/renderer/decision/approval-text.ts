// How approval modes read in the interface: the composer's tiers, plan mode, and the mode a plan runs in.
import type { ApprovalMode, ApprovalTier } from "../../shared/decisions.ts";
import type { StringKey } from "../../shared/strings.ts";

/** The name of each mode; `auto-edit`, which the desktop does not offer, reads as Ask. */
export const MODE_KEYS: Record<ApprovalMode, StringKey> = {
	plan: "mode.plan",
	default: "mode.ask",
	"auto-edit": "mode.ask",
	auto: "mode.auto",
	yolo: "mode.full",
};

/** The one-line description of each tier. */
export const TIER_HELP_KEYS: Record<ApprovalTier, StringKey> = {
	default: "mode.askHelp",
	auto: "mode.autoHelp",
	yolo: "mode.fullHelp",
};
