// The session menu, the same on a sidebar row (right click) and in the session's title bar.
import type { Platform, SessionFlagChanges, SessionSummary } from "../../shared/ipc.ts";
import type { StringKey } from "../../shared/strings.ts";
import { request } from "../request.ts";
import type { MenuEntry } from "../ui/Menu.tsx";

/** What the menu needs from the window: its dialogs, opening a session, and reporting a failure. */
export interface SessionMenuHandlers {
	rename(): void;
	fork(): void;
	info(): void;
	tree(): void;
	exportIt(): void;
	deleteIt(): void;
	openSession(id: string): void;
	report(error: unknown): void;
}

/** The entries for one session; Copy last reply appears when the session has a reply to copy. */
export function sessionMenuEntries(
	session: SessionSummary,
	lastReply: string | undefined,
	t: (key: StringKey) => string,
	platform: Platform,
	handlers: SessionMenuHandlers,
): MenuEntry[] {
	const flags = (changes: SessionFlagChanges) => () => {
		request("session.flags", { sessionId: session.id, flags: changes }).catch(handlers.report);
	};
	const archived = session.archivedAt !== null;
	return [
		{ kind: "item", label: t("menu.session.rename"), hint: "F2", onSelect: handlers.rename },
		{
			kind: "item",
			label: t(session.pinned ? "menu.session.unpin" : "menu.session.pin"),
			onSelect: flags({ pinned: !session.pinned }),
		},
		{
			kind: "item",
			label: t(session.pinnedInWorkspace ? "menu.session.unpinInWorkspace" : "menu.session.pinInWorkspace"),
			onSelect: flags({ pinnedInWorkspace: !session.pinnedInWorkspace }),
		},
		{
			kind: "item",
			label: t(session.unread ? "menu.session.markRead" : "menu.session.markUnread"),
			onSelect: flags({ unread: !session.unread }),
		},
		{
			kind: "item",
			label: t("menu.session.openWindow"),
			onSelect: () => {
				request("session.open", { sessionId: session.id })
					.then((result) => {
						if (result.kind === "opened") return request("session.openWindow", { sessionId: session.id });
						handlers.openSession(session.id);
						return null;
					})
					.catch(handlers.report);
			},
		},
		{ kind: "separator" },
		{ kind: "item", label: t("menu.session.info"), onSelect: handlers.info },
		{
			kind: "item",
			label: t("menu.session.tree"),
			hint: t(platform === "darwin" ? "menu.session.treeKeyMac" : "menu.session.treeKey"),
			onSelect: handlers.tree,
		},
		{
			kind: "item",
			label: t("menu.session.clone"),
			onSelect: () => {
				request("session.clone", { sessionId: session.id })
					.then(({ sessionId }) => handlers.openSession(sessionId))
					.catch(handlers.report);
			},
		},
		{ kind: "item", label: t("menu.session.fork"), onSelect: handlers.fork },
		{
			kind: "item",
			label: t("menu.session.compact"),
			// Compacting needs the session's runtime: it opens first, and the window goes to it.
			onSelect: () => {
				request("session.open", { sessionId: session.id })
					.then((result) => {
						handlers.openSession(session.id);
						if (result.kind === "opened")
							return request("session.compact", { sessionId: session.id, instructions: null });
						return null;
					})
					.catch(handlers.report);
			},
		},
		...(lastReply
			? [
					{
						kind: "item" as const,
						label: t("menu.session.copyReply"),
						onSelect: () => {
							request("app.copy", { text: lastReply }).catch(handlers.report);
						},
					},
				]
			: []),
		{ kind: "item", label: t("menu.session.export"), onSelect: handlers.exportIt },
		{
			kind: "item",
			label: t("menu.session.openFolder"),
			onSelect: () => {
				request("session.openFolder", { sessionId: session.id }).catch(handlers.report);
			},
		},
		{ kind: "separator" },
		{
			kind: "item",
			label: t(archived ? "menu.session.restore" : "menu.session.archive"),
			onSelect: flags({ archived: !archived }),
		},
		{ kind: "item", label: t("menu.session.delete"), danger: true, onSelect: handlers.deleteIt },
	];
}
