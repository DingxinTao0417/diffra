// The Ctrl K palette: one search over sessions (titles and messages) and files of all workspaces or one.
// Up and Down choose, Enter opens, Ctrl Enter opens a session in a new window; a file opens in the Files pane.
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import type { SearchResults, Workspace } from "../../shared/ipc.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { ago } from "../time.ts";
import { WorkspaceIcon } from "./WorkspaceIcon.tsx";

type Scope = "all" | "sessions" | "files";
type Result =
	| { kind: "session"; item: SearchResults["sessions"][number] }
	| { kind: "file"; item: SearchResults["files"][number] };

// Typing waits this long before searching, so a word costs one search.
const DEBOUNCE_MS = 150;

export function SearchPalette({ workspaces, onClose }: { workspaces: Workspace[]; onClose: () => void }) {
	const t = useT();
	const actions = useActions();
	const [text, setText] = useState("");
	const [workspaceId, setWorkspaceId] = useState<string | null>(null);
	const [scope, setScope] = useState<Scope>("all");
	const [results, setResults] = useState<SearchResults>({ sessions: [], files: [] });
	const [selected, setSelected] = useState(0);
	const scrim = useRef<HTMLDivElement>(null);

	// A press outside the palette closes it.
	useEffect(() => {
		const element = scrim.current;
		const onPress = (event: MouseEvent) => {
			if (event.target === element) onClose();
		};
		element?.addEventListener("mousedown", onPress);
		return () => element?.removeEventListener("mousedown", onPress);
	}, [onClose]);

	useEffect(() => {
		if (text.trim() === "") {
			setResults({ sessions: [], files: [] });
			return;
		}
		let current = true;
		const timer = setTimeout(() => {
			request("search.query", { text, workspaceId })
				.then((found) => {
					if (current) {
						setResults(found);
						setSelected(0);
					}
				})
				.catch(actions.report);
		}, DEBOUNCE_MS);
		return () => {
			current = false;
			clearTimeout(timer);
		};
	}, [text, workspaceId, actions]);

	const shown: Result[] = [
		...(scope === "files" ? [] : results.sessions.map((item) => ({ kind: "session" as const, item }))),
		...(scope === "sessions" ? [] : results.files.map((item) => ({ kind: "file" as const, item }))),
	];
	const byId = new Map(workspaces.map((workspace) => [workspace.id, workspace]));

	const open = (result: Result | undefined, newWindow: boolean) => {
		if (!result) return;
		onClose();
		if (result.kind === "file") {
			actions.openFile(result.item.workspaceId, result.item.path);
		} else if (newWindow) {
			request("session.open", { sessionId: result.item.id })
				.then(() => request("session.openWindow", { sessionId: result.item.id }))
				.catch(actions.report);
		} else {
			actions.openSession(result.item.id);
		}
	};

	const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
		if (event.key === "Escape") onClose();
		else if (event.key === "ArrowDown") setSelected((index) => Math.min(shown.length - 1, index + 1));
		else if (event.key === "ArrowUp") setSelected((index) => Math.max(0, index - 1));
		else if (event.key === "Enter" && !event.nativeEvent.isComposing)
			open(shown[selected], event.ctrlKey || event.metaKey);
		else return;
		event.preventDefault();
	};

	const firstFile = shown.findIndex((result) => result.kind === "file");
	return (
		<div ref={scrim} className="scrim palette-scrim">
			<div className="pop palette" role="dialog" aria-label={t("search.label")}>
				<div className="row pop-head">
					<input
						className="input"
						// biome-ignore lint/a11y/noAutofocus: the palette exists to type into
						autoFocus
						aria-label={t("search.label")}
						placeholder={t("search.placeholder")}
						value={text}
						onChange={(event) => setText(event.target.value)}
						onKeyDown={onKeyDown}
					/>
					<select
						className="chip"
						aria-label={t("search.scope")}
						value={workspaceId ?? ""}
						onChange={(event) => setWorkspaceId(event.target.value || null)}
					>
						<option value="">{t("search.allWorkspaces")}</option>
						{workspaces.map((workspace) => (
							<option key={workspace.id} value={workspace.id}>
								{workspace.name}
							</option>
						))}
					</select>
				</div>
				<div className="palette-list" role="listbox" aria-label={t("search.results")}>
					{text.trim() !== "" && shown.length === 0 && (
						<p className="xs faint palette-empty">{t("search.none")}</p>
					)}
					{shown.map((result, index) => {
						const workspace = byId.get(result.item.workspaceId);
						const heading =
							index === 0 && result.kind === "session"
								? t("search.sessions")
								: index === firstFile
									? t("search.files")
									: null;
						return (
							<div
								key={
									result.kind === "file"
										? `f:${result.item.workspaceId}:${result.item.path}`
										: `s:${result.item.id}`
								}
							>
								{heading && <div className="xs faint palette-heading">{heading}</div>}
								<button
									type="button"
									role="option"
									aria-selected={index === selected}
									className={index === selected ? "pop-i on" : "pop-i"}
									onMouseEnter={() => setSelected(index)}
									onClick={(event) => open(result, event.ctrlKey || event.metaKey)}
								>
									{workspace && <WorkspaceIcon workspace={workspace} />}
									{result.kind === "file" ? (
										<span className="mono grow ell">{result.item.path}</span>
									) : (
										<>
											<span className="grow ell">
												<span className="b">{result.item.title ?? t("session.untitled")}</span>
												<span className="muted">
													{" · "}
													{result.item.excerpt ? `“${result.item.excerpt}”` : t("search.matchedTitle")}
												</span>
												{result.item.archived && <span className="badge"> {t("search.archived")}</span>}
											</span>
											<span className="faint xs">{ago(result.item.modified, Date.now(), t)}</span>
										</>
									)}
								</button>
							</div>
						);
					})}
				</div>
				<div className="row xs faint palette-foot">
					<span>{t("search.keys")}</span>
					<span className="sp" />
					<fieldset className="seg" aria-label={t("search.show")}>
						{(["all", "sessions", "files"] as const).map((value) => (
							<button type="button" key={value} aria-pressed={scope === value} onClick={() => setScope(value)}>
								{t(value === "all" ? "search.all" : value === "sessions" ? "search.sessions" : "search.files")}
							</button>
						))}
					</fieldset>
				</div>
			</div>
		</div>
	);
}
