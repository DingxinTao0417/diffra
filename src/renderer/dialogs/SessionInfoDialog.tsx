// Session info: its file, message counts, token use, cost by model and of tools and summaries, and what cache
// warming does for it.
import { useEffect, useState } from "react";
import type { SessionDetails } from "../../shared/ipc.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { cacheWarmingText } from "../models/model-text.ts";
import { request } from "../request.ts";
import { Dialog } from "../ui/Dialog.tsx";

export function SessionInfoDialog({ sessionId, onClose }: { sessionId: string; onClose: () => void }) {
	const t = useT();
	const actions = useActions();
	const [details, setDetails] = useState<SessionDetails | null>(null);

	useEffect(() => {
		request("session.details", { sessionId })
			.then(setDetails)
			.catch((failure: unknown) => {
				onClose();
				actions.report(failure);
			});
	}, [sessionId, onClose, actions]);

	const copyId = () => {
		request("app.copy", { text: sessionId }).catch(actions.report);
	};
	const input = details ? details.tokens.input + details.tokens.cacheRead + details.tokens.cacheWrite : 0;
	const total = (details?.costs.reduce((sum, { cost }) => sum + cost, 0) ?? 0) + (details?.toolsCost ?? 0);

	return (
		<Dialog
			title={details?.title ?? t("session.untitled")}
			wide
			onClose={onClose}
			footer={
				<>
					<button type="button" className="btn ghost" onClick={copyId}>
						{t("info.copyId")}
					</button>
					<button type="button" className="btn primary" onClick={onClose}>
						{t("common.close")}
					</button>
				</>
			}
		>
			{details && (
				<>
					<p className="xs muted">
						{t("info.file")} <span className="mono">{details.file ?? t("info.notSaved")}</span>
					</p>
					<p className="xs muted">
						{t("info.messages", {
							total: String(details.messages.total),
							user: String(details.messages.user),
							assistant: String(details.messages.assistant),
							tools: String(details.messages.toolCalls),
						})}
					</p>
					<table className="stats">
						<caption className="label">{t("info.tokens")}</caption>
						<tbody>
							<tr>
								<th>{t("info.cached")}</th>
								<td>
									{tokens(details.tokens.cacheRead)}
									{input > 0 && ` · ${Math.round((details.tokens.cacheRead / input) * 100)}%`}
								</td>
							</tr>
							<tr>
								<th>{t("info.uncached")}</th>
								<td>{tokens(details.tokens.input + details.tokens.cacheWrite)}</td>
							</tr>
							<tr>
								<th>{t("info.output")}</th>
								<td>{tokens(details.tokens.output)}</td>
							</tr>
						</tbody>
					</table>
					<table className="stats">
						<caption className="label">{t("info.cost")}</caption>
						<tbody>
							{details.costs.map(({ model, cost }) => (
								<tr key={model}>
									<th className="mono">{model}</th>
									<td>{usd(cost)}</td>
								</tr>
							))}
							{details.toolsCost > 0 && (
								<tr>
									<th>{t("info.tools")}</th>
									<td>{usd(details.toolsCost)}</td>
								</tr>
							)}
							<tr>
								<th className="b">{t("info.total")}</th>
								<td>{usd(total)}</td>
							</tr>
						</tbody>
					</table>
					{details.cacheWarming && (
						<div className="row wrap">
							<span className="muted sm grow">{cacheWarmingText(details.cacheWarming, Date.now(), t)}</span>
							<button
								type="button"
								className="btn ghost sm"
								onClick={() => {
									onClose();
									actions.navigate({ kind: "settings", page: "models" });
								}}
							>
								{t("info.change")}
							</button>
						</div>
					)}
				</>
			)}
		</Dialog>
	);
}

function tokens(count: number): string {
	if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
	if (count >= 1000) return `${(count / 1000).toFixed(count >= 10_000 ? 0 : 1)}k`;
	return String(count);
}

function usd(amount: number): string {
	return `$${amount.toFixed(2)}`;
}
