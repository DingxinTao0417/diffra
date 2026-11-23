// The new-session page: open a folder first, then describe a task to start a session in that workspace.
import { useState } from "react";
import type { Workspace } from "../../shared/ipc.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { Composer } from "./Composer.tsx";

export function Home({
	workspaces,
	workspaceId,
	onStarted,
}: {
	workspaces: Workspace[];
	/** The workspace to start in; the most recently opened one when null. */
	workspaceId: string | null;
	onStarted: (sessionId: string) => void;
}) {
	const t = useT();
	const [starting, setStarting] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const workspace = workspaces.find(({ id }) => id === workspaceId) ?? workspaces[0];

	const pickFolder = () => {
		setError(null);
		request("workspace.pickFolder", {}).catch((failure: unknown) => setError(String(failure)));
	};

	const start = async (text: string) => {
		if (!workspace) return;
		setStarting(true);
		setError(null);
		try {
			const { sessionId } = await request("session.create", { workspaceId: workspace.id });
			await request("session.prompt", { sessionId, text });
			onStarted(sessionId);
		} catch (failure) {
			setError(String(failure));
			setStarting(false);
		}
	};

	if (!workspace) {
		return (
			<div className="home">
				<span className="logo logo-large" aria-hidden="true" />
				<h1 className="h1">{t("home.openTitle")}</h1>
				<p className="muted">{t("home.openHint")}</p>
				<button type="button" className="btn primary" onClick={pickFolder}>
					{t("home.openFolder")}
				</button>
				{error && <p className="home-error">{error}</p>}
			</div>
		);
	}

	const [before, after] = t("home.title").split("{name}");
	return (
		<div className="home home-start">
			<span className="logo logo-large" aria-hidden="true" />
			<h1 className="h1">
				{before}
				<button type="button" className="link" title={t("home.changeFolder")} onClick={pickFolder}>
					{workspace.name}
					<span aria-hidden="true"> ▾</span>
				</button>
				{after}
			</h1>
			<p className="muted">{t("home.subtitle")}</p>
			<Composer disabled={starting} queue={null} model={null} run={null} onSend={(text) => void start(text)} />
			{error && <p className="home-error">{error}</p>}
			<p className="home-folder mono xs faint">{workspace.folder}</p>
		</div>
	);
}
