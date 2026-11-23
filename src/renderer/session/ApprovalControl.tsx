// The composer's approval control: the session's tier (Ask, Auto-approve, Full access) and its menu. Full
// access is for trusted projects only; a session the CLI left in `auto-edit` reads as Ask with edits allowed.
// In plan mode it shows the tier approving a plan returns to; picking a tier ends plan mode.
import { useState } from "react";
import { APPROVAL_TIERS, type ApprovalState, type ApprovalTier } from "../../shared/decisions.ts";
import { useActions } from "../actions.tsx";
import { MODE_KEYS, TIER_HELP_KEYS } from "../decision/approval-text.ts";
import { useT } from "../i18n.tsx";
import { Popover, type PopoverAnchor } from "../ui/Popover.tsx";

/** A session's approval mode and what changes it. */
export interface ApprovalControls {
	state: ApprovalState;
	setMode(mode: ApprovalTier | "plan"): void;
	/** Ends plan mode, back to the mode before it. */
	leavePlan(): void;
}

const TIER_CLASS: Record<ApprovalTier, string> = { default: "warn", auto: "acc", yolo: "err" };

export function ApprovalControl({ controls }: { controls: ApprovalControls }) {
	const t = useT();
	const actions = useActions();
	const [anchor, setAnchor] = useState<PopoverAnchor | null>(null);
	const { mode, prePlanMode, trusted } = controls.state;
	const shown = mode === "plan" ? (prePlanMode ?? "default") : mode;
	const tier = tierOf(shown);
	const label = t(MODE_KEYS[shown]) + (shown === "auto-edit" ? ` · ${t("mode.editsAllowed")}` : "");
	const close = () => setAnchor(null);
	return (
		<>
			<button
				type="button"
				className={`ctl ${TIER_CLASS[tier]}`}
				aria-haspopup="menu"
				aria-label={t("composer.approval", { mode: label })}
				onClick={(event) => setAnchor({ kind: "above", rect: event.currentTarget.getBoundingClientRect() })}
			>
				{label} ▾
			</button>
			{anchor && (
				<Popover anchor={anchor} label={t("composer.approvalMenu")} className="tier-menu" onClose={close}>
					<div role="menu" aria-label={t("composer.approvalMenu")}>
						{APPROVAL_TIERS.map((entry) => {
							const locked = entry === "yolo" && !trusted;
							return (
								<button
									type="button"
									key={entry}
									role="menuitemradio"
									aria-checked={mode !== "plan" && entry === tier}
									className="pop-i"
									disabled={locked}
									onClick={() => {
										close();
										controls.setMode(entry);
									}}
								>
									<span className="col grow">
										<span className={entry === "yolo" ? "b err" : "b"}>{t(MODE_KEYS[entry])}</span>
										<span className="xs muted">{t(locked ? "mode.fullLocked" : TIER_HELP_KEYS[entry])}</span>
									</span>
									{entry === tier && <span className="accent">✓</span>}
								</button>
							);
						})}
					</div>
					<div className="tier-foot xs faint">
						<span className="grow">{t("composer.planIsSeparate")}</span>
						<button
							type="button"
							className="btn ghost sm"
							onClick={() => {
								close();
								actions.navigate({ kind: "settings", page: "permissions" });
							}}
						>
							{t("composer.saveDefault")}
						</button>
					</div>
				</Popover>
			)}
		</>
	);
}

// Modes the desktop does not offer count as the tier they behave closest to.
function tierOf(mode: ApprovalState["mode"]): ApprovalTier {
	return mode === "auto" || mode === "yolo" ? mode : "default";
}
