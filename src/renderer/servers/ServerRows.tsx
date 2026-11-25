// The row of an SSH server (its name, where it is, a state dot, its last error and what Test found, with Open a
// folder…, Test, Connect or Disconnect, Edit and Remove), as the SSH view lists them; and the state dot the sidebar
// shows on a remote project.
import { useState } from "react";
import type { ConnectionState, ServerTest, ServerView } from "../../shared/servers.ts";
import type { StringKey } from "../../shared/strings.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";

/** A connection state's dot and word. */
export function StateDot({ state }: { state: ConnectionState }) {
	const t = useT();
	const [label, tone] = stateLook(state);
	return (
		<span className="row g4 xs muted srv-state">
			{state.kind === "connecting" ? (
				<span className="spin" aria-hidden />
			) : (
				<span className={`dot ${tone}`} aria-hidden />
			)}
			{t(label)}
		</span>
	);
}

/** A connection state's dot alone, named by its word, for a row with no room for the word. */
export function ConnectionMark({ state }: { state: ConnectionState }) {
	const t = useT();
	const [label, tone] = stateLook(state);
	return state.kind === "connecting" ? (
		<span className="spin" role="img" aria-label={t(label)} title={t(label)} />
	) : (
		<span className={`dot ${tone}`} role="img" aria-label={t(label)} title={t(label)} />
	);
}

function stateLook(state: ConnectionState): [StringKey, string] {
	switch (state.kind) {
		case "connected":
			return ["servers.stateConnected", "ok"];
		case "connecting":
			return ["servers.stateConnecting", ""];
		case "failed":
			return ["servers.stateFailed", "err"];
		case "disconnected":
			return state.reason ? ["servers.stateDropped", "warn"] : ["servers.stateDisconnected", "hollow"];
	}
}

/** An SSH server's row. */
export function ServerRow({
	server,
	onOpenFolder,
	onEdit,
	onRemove,
	fail,
}: {
	server: ServerView;
	onOpenFolder: () => void;
	onEdit: () => void;
	onRemove: () => void;
	fail: (failure: unknown) => void;
}) {
	const t = useT();
	const { id, name, state, lastError } = server;
	const where =
		server.spec.kind === "alias"
			? server.address === null
				? t("servers.aliasGone", { alias: server.spec.alias })
				: `${t("servers.viaConfig", { alias: server.spec.alias })} · ${server.address}`
			: server.address;
	const [test, setTest] = useState<
		{ kind: "running" } | { kind: "done"; result: ServerTest } | { kind: "failed"; message: string } | null
	>(null);
	const connected = state.kind === "connected";
	const busy = state.kind === "connecting" || test?.kind === "running";
	const runTest = () => {
		setTest({ kind: "running" });
		request("servers.test", { serverId: id })
			.then((result) => setTest({ kind: "done", result }))
			.catch((failure: unknown) =>
				setTest({ kind: "failed", message: failure instanceof Error ? failure.message : String(failure) }),
			);
	};
	const toggle = () => {
		setTest(null);
		if (connected) request("servers.disconnect", { serverId: id }).catch(fail);
		// A failed connection shows on the row, as its state and last error.
		else request("servers.connect", { serverId: id }).catch(() => {});
	};
	return (
		<div className="li srv-row" data-server={id}>
			<div className="col g4 grow srv-main">
				<div className="row wrap">
					<span className="b ell">{name}</span>
					<StateDot state={state} />
				</div>
				<span className="xs muted mono ell">{where ?? ""}</span>
				{test?.kind === "done" && (
					<span className="xs ok mono srv-note">
						{t("servers.tested", { uname: test.result.uname, home: test.result.home })}
					</span>
				)}
				{test?.kind === "running" && <span className="xs faint">{t("servers.testing")}</span>}
				{test?.kind === "failed" && <span className="xs err srv-note">{test.message}</span>}
				{lastError && state.kind !== "connected" && test?.kind !== "failed" && (
					<span className="xs err srv-note">{t("servers.lastError", { error: lastError })}</span>
				)}
			</div>
			<div className="row srv-actions">
				<button
					type="button"
					className="btn sm"
					aria-label={t("servers.openFolderLabel", { name })}
					onClick={onOpenFolder}
				>
					{t("servers.openFolder")}
				</button>
				<button
					type="button"
					className="btn sm"
					aria-label={t("servers.testLabel", { name })}
					disabled={busy}
					onClick={runTest}
				>
					{t("servers.test")}
				</button>
				<button
					type="button"
					className="btn sm"
					aria-label={t(connected ? "servers.disconnectLabel" : "servers.connectLabel", { name })}
					disabled={busy}
					onClick={toggle}
				>
					{t(connected ? "servers.disconnect" : "servers.connect")}
				</button>
				<button type="button" className="btn sm" aria-label={t("servers.editLabel", { name })} onClick={onEdit}>
					{t("servers.edit")}
				</button>
				<button type="button" className="btn sm" aria-label={t("servers.removeLabel", { name })} onClick={onRemove}>
					{t("servers.remove")}
				</button>
			</div>
		</div>
	);
}
