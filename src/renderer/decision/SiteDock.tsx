// Diffra's browser tools want to open a page of a site the workspace has not allowed, docked above the message
// box: Deny, Always for the site (in this workspace), or Allow once. Pages on this machine never ask.
import type { Decision } from "../../shared/decisions.ts";
import { useT } from "../i18n.tsx";
import type { DecisionProps } from "./DecisionArea.tsx";

export function SiteDock({ decision, badges, answer }: DecisionProps<Extract<Decision, { kind: "site" }>>) {
	const t = useT();
	const choose = (choice: "once" | "always" | "deny") => answer({ kind: "site", choice });
	return (
		<section className="dock" aria-label={t("site.title")}>
			<div className="dock-h">
				<span className="warn" aria-hidden="true">
					⚠
				</span>
				<span>{t("site.title")}</span>
				<span className="sp" />
				{badges}
			</div>
			<div className="dock-b">
				<div className="pre">{decision.url}</div>
				<p className="xs muted">{t("site.local")}</p>
			</div>
			<div className="dock-f">
				<span className="sp" />
				<button type="button" className="btn sm" onClick={() => choose("deny")}>
					{t("approval.deny")}
				</button>
				<button type="button" className="btn sm" onClick={() => choose("always")}>
					{t("site.always", { site: decision.site })}
				</button>
				<button type="button" className="btn sm primary" data-autofocus onClick={() => choose("once")}>
					{t("approval.allowOnce")}
				</button>
			</div>
		</section>
	);
}
