// The tools only Diffra Desktop gives its sessions, as an inline extension the session host adds to the CLI's
// built-in ones; the CLI does not have them. `show_pane` opens a pane of the session's right panel for the
// user, such as Changes after Diffra edited files. It only reads the user's screen, never changes files, so it needs no approval; and it never takes focus
// from another session or window (see panel.ts).
import { defineTool, type InlineExtension } from "@diffra-ai/cli";
import { Type } from "typebox";
import { AGENT_PANES, type AgentPane } from "../shared/panes.ts";

/** The `show_pane` tool's name. */
export const SHOW_PANE_TOOL_NAME = "show_pane";

/** What the extension does in the session whose tool ran, by the session's id. */
export interface DesktopToolsHost {
	showPane(sessionId: string, pane: AgentPane): void;
}

const PANE_TEXT: Record<AgentPane, string> = {
	monitor: "Monitor (the goal, the plan, subagents, background commands, context and cost)",
	changes:
		"Changes (the uncommitted changes as diffs, to review, comment on, stage and commit; show it after editing files)",
	plan: "Plan (the latest plan and its steps)",
};

/** The desktop's own tools for every session. */
export function desktopTools(host: DesktopToolsHost): InlineExtension {
	return {
		name: "desktop",
		hidden: true,
		factory: (diffra) => {
			diffra.registerTool(
				defineTool({
					name: SHOW_PANE_TOOL_NAME,
					label: "Show pane",
					description: `Show the user a pane of Diffra Desktop's side panel, next to the conversation: ${AGENT_PANES.map((pane) => PANE_TEXT[pane]).join("; ")}. The pane opens with a mark until the user looks at it; it does not replace a pane the user has on screen.`,
					promptSnippet: "Show the user a pane of the desktop's side panel",
					parameters: Type.Object({ pane: Type.Enum([...AGENT_PANES], { description: "The pane to show" }) }),
					annotations: { readOnlyHint: true },
					async execute(_toolCallId, { pane }, _signal, _onUpdate, ctx) {
						host.showPane(ctx.sessionManager.getSessionId(), pane);
						return {
							content: [{ type: "text", text: `The ${pane} pane is open in the user's side panel.` }],
							details: { pane },
						};
					},
				}),
			);
		},
	};
}
