// The questions a server's connection asks, wherever the user is in the app: an unknown host key with its
// fingerprint (Accept or Cancel), a key's passphrase, a password, and keyboard-interactive questions (2FA). Every
// window shows the oldest open one; the first answer wins and the others close. What is typed goes to main once
// and is never kept here.
import { useState } from "react";
import type { MachinePrompt, PromptAnswer } from "../../shared/servers.ts";
import { useActions } from "../actions.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { useServers } from "../streams.ts";
import { Dialog } from "../ui/Dialog.tsx";

/** The oldest open question of any server, as a dialog. */
export function ServerPrompts() {
	const prompt = useServers()?.prompts[0];
	// A host key starts with Cancel focused (the dialog's first button), so Enter never accepts one unread.
	// A new question starts with empty fields.
	return prompt ? <PromptDialog key={prompt.id} prompt={prompt} /> : null;
}

function PromptDialog({ prompt }: { prompt: MachinePrompt }) {
	const t = useT();
	const actions = useActions();
	const { ask } = prompt;
	const [values, setValues] = useState<string[]>(
		ask.kind === "keyboard-interactive" ? ask.questions.map(() => "") : [""],
	);
	const send = (answer: PromptAnswer) =>
		request("servers.answer", { promptId: prompt.id, answer }).catch(actions.report);
	const cancel = () => send({ kind: "cancel" });
	const submit = () => {
		if (ask.kind === "host-key") send({ kind: "accept" });
		else if (ask.kind === "keyboard-interactive") send({ kind: "answers", values });
		else send({ kind: "secret", value: values[0] ?? "" });
	};
	const input = (index: number, label: string, echo: boolean) => (
		<label className="field" key={index}>
			<span className="label">{label}</span>
			<input
				className="input"
				type={echo ? "text" : "password"}
				autoComplete="off"
				spellCheck={false}
				data-autofocus={index === 0 ? true : undefined}
				value={values[index] ?? ""}
				onChange={(event) =>
					setValues((current) => current.map((value, at) => (at === index ? event.target.value : value)))
				}
				onKeyDown={(event) => {
					if (event.key === "Enter" && !event.nativeEvent.isComposing) submit();
				}}
			/>
		</label>
	);
	const title =
		ask.kind === "host-key"
			? t("servers.hostKeyTitle")
			: ask.kind === "passphrase"
				? t("servers.passphraseTitle")
				: ask.kind === "password"
					? t("servers.passwordTitle")
					: ask.name || t("servers.keyboardTitle");
	return (
		<Dialog
			title={title}
			eyebrow={prompt.serverName}
			onClose={cancel}
			footer={
				<>
					<button type="button" className="btn ghost" onClick={cancel}>
						{t("common.cancel")}
					</button>
					<button type="button" className="btn primary" onClick={submit}>
						{ask.kind === "host-key" ? t("servers.accept") : t("common.continue")}
					</button>
				</>
			}
		>
			<div className="col g12 srv-prompt">
				{ask.kind === "host-key" && (
					<>
						<p className="help">{t("servers.hostKey", { host: ask.host })}</p>
						<div className="field">
							<span className="label">{t("servers.fingerprint", { type: ask.keyType })}</span>
							<code className="mono srv-path">{ask.fingerprint}</code>
						</div>
					</>
				)}
				{ask.kind === "passphrase" && (
					<>
						<p className={ask.retry ? "help err" : "help"}>
							{ask.retry ? t("servers.passphraseRetry") : t("servers.passphrase", { file: ask.keyFile })}
						</p>
						{input(0, t("servers.passphraseTitle"), false)}
					</>
				)}
				{ask.kind === "password" && (
					<>
						<p className={ask.retry ? "help err" : "help"}>
							{ask.retry
								? t("servers.passwordRetry")
								: t("servers.password", { user: ask.user, host: ask.host })}
						</p>
						{input(0, t("servers.passwordTitle"), false)}
					</>
				)}
				{ask.kind === "keyboard-interactive" && (
					<>
						{ask.instructions && <p className="help">{ask.instructions}</p>}
						{ask.questions.map((question, index) =>
							input(
								index,
								question.text.trim() || t("servers.answerLabel", { number: String(index + 1) }),
								question.echo,
							),
						)}
					</>
				)}
				{ask.kind !== "host-key" && <p className="xs faint">{t("servers.notKept")}</p>}
			</div>
		</Dialog>
	);
}
