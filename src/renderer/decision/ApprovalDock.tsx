// An approval docked above the message box: a command (long ones folded), an edit with its diff, another
// tool's arguments, or an action the sandbox blocked. It names why it asks (the mode, plan mode, Auto-approve
// giving up, a hook), offers Explain for commands and tools, and Deny with an optional note for the agent.
import { type ReactNode, useState } from "react";
import type { Approval, ApprovalRemember, Decision } from "../../shared/decisions.ts";
import type { DiffLines } from "../../shared/diff.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import type { DecisionProps } from "./DecisionArea.tsx";

type Explanation = { kind: "none" } | { kind: "loading" } | { kind: "done"; text: string } | { kind: "failed" };
type Translate = ReturnType<typeof useT>;

export function ApprovalDock({
	sessionId,
	decision,
	badges,
	answer,
}: DecisionProps<Extract<Decision, { kind: "approval" }>>) {
	const t = useT();
	const [explanation, setExplanation] = useState<Explanation>({ kind: "none" });
	const [denying, setDenying] = useState(false);
	const [feedback, setFeedback] = useState("");
	const approval = decision.approval;
	const blocked =
		approval.kind === "sandbox" ||
		approval.cause.kind === "auto-blocked" ||
		approval.cause.kind === "auto-unavailable";
	const canExplain =
		approval.kind === "tool-call" &&
		approval.subject.kind !== "edit" &&
		(approval.cause.kind === "mode" || approval.cause.kind === "plan-mode");

	const explain = () => {
		setExplanation({ kind: "loading" });
		request("session.explainDecision", { sessionId, decisionId: decision.id })
			.then((text) => setExplanation({ kind: "done", text }))
			.catch((error: unknown) => {
				// The dock says it could not explain; why stays in the log.
				console.warn("Explain failed", error);
				setExplanation({ kind: "failed" });
			});
	};
	const once = () => answer({ kind: "approval", answer: { kind: "once" } });
	const deny = () => answer({ kind: "approval", answer: { kind: "deny", feedback: feedback.trim() || null } });
	const denyButton = (primary: boolean) => (
		<button type="button" className={primary ? "btn sm primary" : "btn sm"} onClick={() => setDenying(true)}>
			{t("approval.deny")}
		</button>
	);

	const heading = title(approval, t);
	return (
		<section
			className={blocked ? "dock blocked" : "dock"}
			aria-label={heading.code === null ? heading.text : heading.text.replace("{code}", heading.code)}
		>
			<div className="dock-h">
				<span className={blocked ? "err" : "warn"} aria-hidden="true">
					{blocked ? "✕" : "⚠"}
				</span>
				<span>{heading.code === null ? heading.text : withCode(heading.text, heading.code)}</span>
				<span className="sp" />
				{badges}
			</div>
			{approval.kind === "tool-call" && approval.subject.kind === "edit" && approval.subject.diff ? (
				<Diff diff={approval.subject.diff} />
			) : (
				<div className="dock-b">
					<Body approval={approval} />
					{explanation.kind === "loading" && (
						<div className="note info sm row">
							<span className="spin" aria-hidden="true" />
							{t("approval.explaining")}
						</div>
					)}
					{explanation.kind === "done" && <p className="note info sm">{explanation.text}</p>}
					{explanation.kind === "failed" && (
						<div className="note sm row">
							<span className="grow">{t("approval.explainFailed")}</span>
							<button type="button" className="btn ghost sm" onClick={explain}>
								{t("approval.retry")}
							</button>
						</div>
					)}
				</div>
			)}
			{denying ? (
				<div className="dock-f">
					<input
						className="input grow"
						aria-label={t("approval.denyNote")}
						placeholder={t("approval.denyNote")}
						value={feedback}
						// The note opens on the user's click: it takes the focus at once.
						// biome-ignore lint/a11y/noAutofocus: see above
						autoFocus
						onChange={(event) => setFeedback(event.target.value)}
						onKeyDown={(event) => {
							if (event.key === "Enter" && !event.nativeEvent.isComposing) deny();
						}}
					/>
					<button type="button" className="btn sm" onClick={() => setDenying(false)}>
						{t("common.back")}
					</button>
					<button type="button" className="btn sm primary" onClick={deny}>
						{t("approval.deny")}
					</button>
				</div>
			) : (
				<div className="dock-f">
					{canExplain && explanation.kind === "none" && (
						<button type="button" className="btn ghost sm" onClick={explain}>
							{t("approval.explain")}
						</button>
					)}
					{approval.kind === "sandbox" && <SandboxSettingsLink />}
					{blocked && approval.kind === "tool-call" ? (
						<span className="xs faint grow">{t("approval.noAlways")}</span>
					) : (
						<span className="sp" />
					)}
					{blocked ? (
						<>
							<button type="button" className="btn sm" onClick={once}>
								{approval.kind === "sandbox" ? t("approval.runUnsandboxed") : t("approval.allowOnce")}
							</button>
							{denyButton(true)}
						</>
					) : approval.cause.kind === "hook" ? (
						<>
							<button type="button" className="btn sm" onClick={once}>
								{t("approval.allow")}
							</button>
							{denyButton(true)}
						</>
					) : (
						<>
							{denyButton(false)}
							{approval.remember && (
								<button
									type="button"
									className="btn sm"
									onClick={() => answer({ kind: "approval", answer: { kind: "always" } })}
								>
									{rememberLabel(approval.remember, t)}
								</button>
							)}
							<button type="button" className="btn sm primary" onClick={once}>
								{t("approval.allowOnce")}
							</button>
						</>
					)}
				</div>
			)}
		</section>
	);
}

// The header: what wants to run, and why the user is asked when that is not the mode. A string with a
// {code} placeholder keeps it: the path or tool name goes in in the code font.
function title(approval: Approval, t: Translate): { text: string; code: string | null } {
	const plain = (text: string) => ({ text, code: null });
	if (approval.kind === "sandbox") {
		const action = approval.action;
		if (action.kind === "command") return plain(t("approval.sandboxCommand"));
		return { text: t("approval.sandboxWrite"), code: action.path };
	}
	const { cause, subject, toolName } = approval;
	if (cause.kind === "auto-blocked") return plain(t("approval.autoBlocked"));
	if (cause.kind === "auto-unavailable") return plain(t("approval.autoUnavailable"));
	if (cause.kind === "plan-mode") return plain(t("approval.planCommand"));
	if (cause.kind === "hook") {
		return { text: t("approval.hook"), code: subject.kind === "edit" ? `${toolName} ${subject.path}` : toolName };
	}
	if (subject.kind === "command") return plain(t("approval.command"));
	if (subject.kind === "edit") {
		return { text: t(toolName === "write" ? "approval.write" : "approval.edit"), code: subject.path };
	}
	return { text: t("approval.tool"), code: toolName };
}

// "Edit {code}?" with the path in the code font.
function withCode(template: string, value: string): ReactNode {
	const [before, after] = template.split("{code}");
	return (
		<>
			{before}
			<span className="mono">{value}</span>
			{after}
		</>
	);
}

function Body({ approval }: { approval: Approval }) {
	const t = useT();
	if (approval.kind === "sandbox") {
		const action = approval.action;
		return action.kind === "command" ? (
			<Command command={action.command} />
		) : (
			<p className="xs muted">{action.reason}</p>
		);
	}
	const { cause, subject } = approval;
	return (
		<>
			{cause.kind === "auto-blocked" && <p className="sm">{t("approval.reason", { reason: cause.reason })}</p>}
			{cause.kind === "hook" && cause.reason && <p className="sm muted">{cause.reason}</p>}
			{subject.kind === "command" && <Command command={subject.command} />}
			{subject.kind === "tool" && <pre className="pre">{subject.input}</pre>}
			{subject.kind === "edit" && cause.kind !== "hook" && <p className="xs muted">{t("approval.noDiff")}</p>}
		</>
	);
}

// Commands longer than this, or with more lines, are folded until "Show full command".
const FOLD_CHARS = 160;
const FOLD_LINES = 3;

function Command({ command }: { command: string }) {
	const t = useT();
	const [full, setFull] = useState(false);
	const lines = command.split("\n");
	const long = command.length > FOLD_CHARS || lines.length > FOLD_LINES;
	const shown = full || !long ? command : `${lines.slice(0, FOLD_LINES).join("\n").slice(0, FOLD_CHARS)}…`;
	return (
		<>
			<pre className="pre">{shown}</pre>
			{long && !full && (
				<button type="button" className="btn ghost sm start" onClick={() => setFull(true)}>
					{t("approval.showFull")}
				</button>
			)}
		</>
	);
}

function Diff({ diff }: { diff: DiffLines }) {
	const t = useT();
	return (
		<figure className="diff" aria-label={t("approval.diff")}>
			{diff.lines.map((line, index) =>
				line.kind === "gap" ? (
					// Lines have no identity of their own; their place in the diff is fixed.
					// biome-ignore lint/suspicious/noArrayIndexKey: see above
					<div key={index} className="dl gap">
						<span className="n">⋯</span>
					</div>
				) : (
					// biome-ignore lint/suspicious/noArrayIndexKey: see above
					<div key={index} className={`dl ${line.kind}`}>
						<span className="n">{line.number}</span>
						<span className={line.kind === "add" ? "ok" : line.kind === "del" ? "err" : undefined}>
							{line.kind === "add" ? "+" : line.kind === "del" ? "−" : " "}
						</span>
						<span>{line.text}</span>
					</div>
				),
			)}
			{diff.hidden > 0 && (
				<div className="dl gap">
					<span className="n">⋯</span>
					<span />
					<span>{t("approval.moreLines", { count: String(diff.hidden) })}</span>
				</div>
			)}
		</figure>
	);
}

function SandboxSettingsLink() {
	const t = useT();
	const actions = useActions();
	return (
		<button
			type="button"
			className="btn ghost sm"
			onClick={() => actions.navigate({ kind: "settings", page: "permissions" })}
		>
			{t("approval.sandboxSettings")}
		</button>
	);
}

function rememberLabel(remember: ApprovalRemember, t: Translate): string {
	switch (remember.kind) {
		case "shell":
			return t("approval.alwaysCommands", { roots: remember.roots.join(", ") });
		case "edits":
			return t("approval.alwaysEdits");
		case "tool":
			return t("approval.alwaysTool", { tool: remember.name });
	}
}
