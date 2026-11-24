// Add server, in two ways as Qoder's dialog has them: import the SSH config's hosts (a checkbox per concrete alias
// not added yet, with the config file, Open SSH config file and Refresh), or add one directly (host, port, user,
// key file with a file picker, and a name). Edit uses the direct form, or the name and alias of an imported server.
// Adding never connects.
import { type ReactNode, useCallback, useEffect, useState } from "react";
import type { ImportableHosts, ServerSpec, ServerView } from "../../shared/servers.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { Dialog } from "../ui/Dialog.tsx";

/** What the dialog does: add (starting at the import), or edit a server. */
export type ServerDialogMode = { kind: "add" } | { kind: "edit"; server: ServerView };

export function ServerDialog({
	mode,
	onClose,
	onOpenConfig,
}: {
	mode: ServerDialogMode;
	onClose: () => void;
	/** Opens the ssh config file, as the page's header does. */
	onOpenConfig: () => void;
}) {
	const [step, setStep] = useState<"import" | "direct">(mode.kind === "add" ? "import" : "direct");
	// Shown inside the dialog, over the page.
	const [error, setError] = useState<string | null>(null);
	const fail = useCallback(
		(failure: unknown) => setError(failure instanceof Error ? failure.message : String(failure)),
		[],
	);
	const shown = error && <p className="note err">{error}</p>;
	if (step === "import") {
		return (
			<ImportStep onClose={onClose} onDirect={() => setStep("direct")} onOpenConfig={onOpenConfig} fail={fail}>
				{shown}
			</ImportStep>
		);
	}
	return (
		<DirectStep
			server={mode.kind === "edit" ? mode.server : null}
			onBack={mode.kind === "add" ? () => setStep("import") : null}
			onClose={onClose}
			fail={fail}
		>
			{shown}
		</DirectStep>
	);
}

function ImportStep({
	onClose,
	onDirect,
	onOpenConfig,
	fail,
	children,
}: {
	onClose: () => void;
	onDirect: () => void;
	onOpenConfig: () => void;
	fail: (failure: unknown) => void;
	children: ReactNode;
}) {
	const t = useT();
	const [hosts, setHosts] = useState<ImportableHosts | null>(null);
	const [chosen, setChosen] = useState<string[]>([]);
	const load = useCallback(() => {
		setHosts(null);
		request("servers.importable", {}).then(setHosts).catch(fail);
	}, [fail]);
	useEffect(() => load(), [load]);
	const add = () => request("servers.import", { aliases: chosen }).then(onClose).catch(fail);
	return (
		<Dialog
			title={t("servers.addTitle")}
			subtitle={<p className="help">{t("servers.importHelp")}</p>}
			wide
			onClose={onClose}
			footer={
				<>
					<button type="button" className="btn ghost" onClick={onDirect}>
						{t("servers.addDirectly")}
					</button>
					<button type="button" className="btn primary" disabled={chosen.length === 0} onClick={add}>
						{t("servers.addSelected")}
					</button>
				</>
			}
		>
			{children}
			<div className="box row wrap srv-config">
				<span className="grow xs ell">{t("servers.thisMachine", { file: hosts?.file ?? "~/.ssh/config" })}</span>
				<button type="button" className="btn sm" onClick={onOpenConfig}>
					{t("servers.openConfig")}
				</button>
				<button type="button" className="btn sm ghost" onClick={load}>
					{t("servers.refresh")}
				</button>
			</div>
			<fieldset className="box srv-hosts" aria-label={t("servers.addTitle")}>
				{hosts === null && <p className="xs faint list-empty">{t("servers.reading")}</p>}
				{hosts && !hosts.exists && <p className="xs faint list-empty">{t("servers.noConfig")}</p>}
				{hosts?.exists && hosts.hosts.length === 0 && (
					<p className="xs faint list-empty">{t("servers.noAliases")}</p>
				)}
				{hosts?.hosts.map((host) => (
					<label key={host.alias} className="li row srv-host">
						<input
							type="checkbox"
							className="checkbox"
							checked={chosen.includes(host.alias)}
							onChange={(event) =>
								setChosen((current) =>
									event.target.checked
										? [...current, host.alias]
										: current.filter((alias) => alias !== host.alias),
								)
							}
						/>
						<span className="b">{host.alias}</span>
						<span className="xs muted mono ell">{host.address}</span>
					</label>
				))}
			</fieldset>
			{hosts && hosts.errors.length > 0 && (
				<p className="note warn xs">{t("servers.configErrors", { errors: hosts.errors.join("; ") })}</p>
			)}
		</Dialog>
	);
}

function DirectStep({
	server,
	onBack,
	onClose,
	fail,
	children,
}: {
	server: ServerView | null;
	onBack: (() => void) | null;
	onClose: () => void;
	fail: (failure: unknown) => void;
	children: ReactNode;
}) {
	const t = useT();
	const spec = server?.spec;
	const [name, setName] = useState(server?.name ?? "");
	const [alias, setAlias] = useState(spec?.kind === "alias" ? spec.alias : "");
	const [host, setHost] = useState(spec?.kind === "host" ? spec.host : "");
	const [port, setPort] = useState(spec?.kind === "host" ? String(spec.port) : "22");
	const [user, setUser] = useState(spec?.kind === "host" ? (spec.user ?? "") : "");
	const [keyFile, setKeyFile] = useState(spec?.kind === "host" ? (spec.identityFile ?? "") : "");
	const byAlias = spec?.kind === "alias";
	const portNumber = Number(port);
	const ready = byAlias
		? alias.trim() !== ""
		: host.trim() !== "" && Number.isInteger(portNumber) && portNumber > 0 && portNumber < 65_536;
	const save = () => {
		if (!ready) return;
		const next: ServerSpec = byAlias
			? { kind: "alias", alias: alias.trim() }
			: {
					kind: "host",
					host: host.trim(),
					port: portNumber,
					user: user.trim() || null,
					identityFile: keyFile.trim() || null,
				};
		const named = name.trim() || (byAlias ? alias.trim() : host.trim());
		const saved = server
			? request("servers.update", { serverId: server.id, name: named, spec: next })
			: request("servers.add", { name: named, spec: next });
		saved.then(onClose).catch(fail);
	};
	// A field: its label, the input (named by the label), what goes beside it, and its help.
	const field = (
		label: string,
		value: string,
		set: (value: string) => void,
		extra: { autoFocus?: boolean; placeholder?: string; help?: string; beside?: ReactNode } = {},
	) => (
		<div className="field">
			<span className="label">{label}</span>
			<div className="row">
				<input
					className="input grow"
					aria-label={label}
					value={value}
					data-autofocus={extra.autoFocus ? true : undefined}
					placeholder={extra.placeholder}
					spellCheck={false}
					onChange={(event) => set(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter" && !event.nativeEvent.isComposing) save();
					}}
				/>
				{extra.beside}
			</div>
			{extra.help && <span className="help">{extra.help}</span>}
		</div>
	);
	return (
		<Dialog
			title={t(server ? "servers.editTitle" : "servers.directTitle")}
			subtitle={server ? undefined : <p className="help">{t("servers.directHelp")}</p>}
			wide
			onClose={onClose}
			footer={
				<>
					{onBack && (
						<button type="button" className="btn ghost" onClick={onBack}>
							{t("common.back")}
						</button>
					)}
					<button type="button" className="btn ghost" onClick={onClose}>
						{t("common.cancel")}
					</button>
					<button type="button" className="btn primary" disabled={!ready} onClick={save}>
						{t(server ? "common.save" : "servers.addOne")}
					</button>
				</>
			}
		>
			<div className="col g12">
				{children}
				{byAlias ? (
					field(t("servers.alias"), alias, setAlias, { autoFocus: true })
				) : (
					<>
						<div className="row g12 srv-hostport">
							<div className="grow">
								{field(t("servers.host"), host, setHost, { autoFocus: true, placeholder: "example.com" })}
							</div>
							<div className="srv-port">{field(t("servers.port"), port, setPort)}</div>
						</div>
						{field(t("servers.user"), user, setUser, { help: t("servers.userHelp") })}
						{field(t("servers.keyFile"), keyFile, setKeyFile, {
							placeholder: "~/.ssh/id_ed25519",
							help: t("servers.keyHelp"),
							beside: (
								<button
									type="button"
									className="btn"
									onClick={() =>
										request("servers.pickKey", {})
											.then((file) => {
												if (file) setKeyFile(file);
											})
											.catch(fail)
									}
								>
									{t("servers.chooseKey")}
								</button>
							),
						})}
					</>
				)}
				{field(t("servers.name"), name, setName, { placeholder: byAlias ? alias : host })}
			</div>
		</Dialog>
	);
}
