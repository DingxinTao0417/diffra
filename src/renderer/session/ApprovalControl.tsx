// The composer's approval control: the session's tier (Ask, Auto-approve, Full access) with its icon, and its
// menu, which asks how the agent's actions are approved and links to the default in Settings. Full access is for
// trusted projects only and reads as a warning; a session the CLI left in `auto-edit` reads as Ask with edits
// allowed. In plan mode it shows the tier approving a plan returns to; picking a tier ends plan mode.
import { Check, ChevronDown, Hand, ShieldAlert, ShieldCheck } from "lucide-react";
import { useRef, useState } from "react";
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

/** Each tier's icon, in the control, its menu and the overview card. */
export const TIER_ICONS = { default: Hand, auto: ShieldCheck, yolo: ShieldAlert } satisfies Record<
	ApprovalTier,
	typeof Hand
>;

export function ApprovalControl({ controls }: { controls: ApprovalControls }) {
	const t = useT();
	const actions = useActions();
	const [anchor, setAnchor] = useState<PopoverAnchor | null>(null);
	const { mode, prePlanMode, trusted } = controls.state;
	const shown = mode === "plan" ? (prePlanMode ?? "default") : mode;
	const tier = tierOf(shown);
	const label = t(MODE_KEYS[shown]) + (shown === "auto-edit" ? ` · ${t("mode.editsAllowed")}` : "");
	const close = () => setAnchor(null);
	// The menu closes itself when the mouse goes down outside it, the control included: the click that follows
	// must not open it again. Noted on pointerdown, which comes before the mousedown that closes the menu.
	const closing = useRef(false);
	const TierIcon = TIER_ICONS[tier];
	return (
		<>
			<button
				type="button"
				className={tier === "yolo" ? "ctl warn" : "ctl"}
				aria-haspopup="menu"
				aria-expanded={anchor !== null}
				aria-label={t("composer.approval", { mode: label })}
				onPointerDown={() => {
					closing.current = anchor !== null;
				}}
				onClick={(event) => {
					if (!closing.current) setAnchor({ kind: "below", rect: event.currentTarget.getBoundingClientRect() });
					closing.current = false;
				}}
			>
				<TierIcon size={15} strokeWidth={1.7} aria-hidden="true" />
				<span className="ell">{label}</span>
				<ChevronDown className="chev" size={14} strokeWidth={1.8} aria-hidden="true" />
			</button>
			{anchor && (
				<Popover anchor={anchor} label={t("composer.approvalMenu")} className="tier-menu" onClose={close}>
					<div className="tier-head">
						<span className="grow">{t("composer.approvalQuestion")}</span>
						<button
							type="button"
							className="tier-link"
							onClick={() => {
								close();
								actions.navigate({ kind: "settings", page: "permissions" });
							}}
						>
							{t("composer.saveDefault")}
						</button>
					</div>
					<div role="menu" aria-label={t("composer.approvalMenu")}>
						{APPROVAL_TIERS.map((entry) => {
							const locked = entry === "yolo" && !trusted;
							const on = mode !== "plan" && entry === tier;
							const EntryIcon = TIER_ICONS[entry];
							return (
								<button
									type="button"
									key={entry}
									role="menuitemradio"
									aria-checked={on}
									className={entry === "yolo" ? "pop-i tier warn" : "pop-i tier"}
									disabled={locked}
									onClick={() => {
										close();
										controls.setMode(entry);
									}}
								>
									<EntryIcon className="tier-icon" size={16} strokeWidth={1.7} aria-hidden="true" />
									<span className="col grow">
										<span className="tier-name">{t(MODE_KEYS[entry])}</span>
										<span className="tier-help">{t(locked ? "mode.fullLocked" : TIER_HELP_KEYS[entry])}</span>
									</span>
									{entry === tier && <Check className="ok" size={15} strokeWidth={2} aria-hidden="true" />}
								</button>
							);
						})}
					</div>
				</Popover>
			)}
		</>
	);
}

// Modes the desktop does not offer count as the tier they behave closest to.
export function tierOf(mode: ApprovalState["mode"]): ApprovalTier {
	return mode === "auto" || mode === "yolo" ? mode : "default";
}
