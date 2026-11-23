// The programs sessions use, as the setup's last step lists them: found with its path or version (ripgrep and fd
// marked when they are the agent's own copies), missing (the agent downloads ripgrep and fd when a session needs
// them), and the optional ones with what they are for. Check again asks main once more.
import { useCallback, useEffect, useState } from "react";
import type { ToolCheck } from "../../shared/onboarding.ts";
import type { StringKey } from "../../shared/strings.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";

const TOOL_NAMES: Record<ToolCheck["tool"], StringKey> = {
	shell: "tools.shell",
	git: "tools.git",
	ripgrep: "tools.ripgrep",
	fd: "tools.fd",
	pdftotext: "tools.pdftotext",
	gh: "tools.gh",
};
const TOOL_USES: Partial<Record<ToolCheck["tool"], StringKey>> = {
	pdftotext: "tools.pdftotextUse",
	gh: "tools.ghUse",
};

export function ToolRows() {
	const t = useT();
	const actions = useActions();
	const [tools, setTools] = useState<ToolCheck[] | null>(null);
	const check = useCallback(() => {
		setTools(null);
		request("onboarding.tools", {}).then(setTools).catch(actions.report);
	}, [actions]);
	useEffect(() => check(), [check]);
	return (
		<div className="col g12">
			<div className="box">
				<ul className="list sm" aria-label={t("onboarding.tools")}>
					{tools === null && <li className="li muted">{t("tools.checking")}</li>}
					{tools?.map((tool) => (
						<li key={tool.tool} className="li">
							<span
								className={tool.state.kind === "found" ? "ok" : tool.optional ? "faint" : "err"}
								aria-hidden="true"
							>
								{tool.state.kind === "found" ? "✓" : "○"}
							</span>
							<span className="grow">
								{tool.name ?? t(TOOL_NAMES[tool.tool])}
								{tool.optional && <span className="badge tool-badge">{t("tools.optional")}</span>}
							</span>
							<span className="xs muted mono ell tool-detail">{detail(tool, t)}</span>
						</li>
					))}
				</ul>
			</div>
			<button type="button" className="btn sm onboarding-choose" disabled={tools === null} onClick={check}>
				{t("tools.checkAgain")}
			</button>
		</div>
	);
}

function detail(tool: ToolCheck, t: (key: StringKey, values?: Record<string, string>) => string): string {
	const use = TOOL_USES[tool.tool];
	if (tool.state.kind === "found") {
		return tool.state.managed ? t("tools.managed", { detail: tool.state.detail }) : tool.state.detail;
	}
	if (use) return t(use);
	return t(tool.state.downloads ? "tools.downloads" : "tools.missing");
}
