// Add MCP server and Edit: a command (stdio) with its arguments and environment, or a URL (streamable HTTP) with
// its headers, saved to the user's mcp.json or a trusted project's. Editing changes the transport and keeps the
// entry's other fields; the name and the file stay.
import { useState } from "react";
import { splitCommand } from "../../shared/command-line.ts";
import { MCP_SERVER_NAME, type McpServerInfo, type McpServerSpec } from "../../shared/extensions.ts";
import { useT } from "../i18n.tsx";
import { Dialog } from "../ui/Dialog.tsx";

export function McpServerDialog({
	server,
	userFile,
	projectFile,
	onSave,
	onClose,
}: {
	/** The server to edit; null adds one. */
	server: McpServerInfo | null;
	userFile: string;
	/** The trusted project's mcp.json; null when servers cannot be saved to the project. */
	projectFile: string | null;
	onSave: (scope: McpServerInfo["scope"], name: string, spec: McpServerSpec) => Promise<void>;
	onClose: () => void;
}) {
	const t = useT();
	const spec = server?.spec;
	const [kind, setKind] = useState<McpServerSpec["kind"]>(spec?.kind ?? "stdio");
	const [name, setName] = useState(server?.name ?? "");
	const [scope, setScope] = useState<McpServerInfo["scope"]>(server?.scope ?? "global");
	const [command, setCommand] = useState(spec?.kind === "stdio" ? joinWords([spec.command, ...spec.args]) : "");
	const [env, setEnv] = useState(spec?.kind === "stdio" ? joinPairs(spec.env) : "");
	const [url, setUrl] = useState(spec?.kind === "http" ? spec.url : "");
	const [headers, setHeaders] = useState(spec?.kind === "http" ? joinPairs(spec.headers) : "");
	const [problem, setProblem] = useState<string | null>(null);
	const save = () => {
		const pairs = splitPairs(kind === "stdio" ? env : headers);
		const [program, ...args] = splitCommand(command);
		if (!new RegExp(MCP_SERVER_NAME).test(name)) return setProblem(t("mcp.badName"));
		if (pairs === null) return setProblem(t(kind === "stdio" ? "mcp.badEnv" : "mcp.badHeaders"));
		if (kind === "stdio" && !program) return setProblem(t("mcp.noCommand"));
		if (kind === "http" && !/^https?:\/\//i.test(url.trim())) return setProblem(t("mcp.badUrl"));
		const next: McpServerSpec =
			kind === "stdio"
				? { kind, command: program ?? "", args, env: pairs }
				: { kind, url: url.trim(), headers: pairs };
		onSave(scope, name, next).catch((failure: unknown) =>
			setProblem(failure instanceof Error ? failure.message : String(failure)),
		);
	};
	return (
		<Dialog
			title={server ? t("mcp.editTitle", { name: server.name }) : t("mcp.addTitle")}
			wide
			onClose={onClose}
			footer={
				<>
					{problem && <p className="dlg-error grow">{problem}</p>}
					<button type="button" className="btn ghost" onClick={onClose}>
						{t("common.cancel")}
					</button>
					<button type="button" className="btn primary" onClick={save}>
						{t(server ? "common.save" : "mcp.addAndConnect")}
					</button>
				</>
			}
		>
			<fieldset className="seg" aria-label={t("mcp.kind")}>
				<button type="button" aria-pressed={kind === "stdio"} onClick={() => setKind("stdio")}>
					{t("mcp.stdio")}
				</button>
				<button type="button" aria-pressed={kind === "http"} onClick={() => setKind("http")}>
					{t("mcp.http")}
				</button>
			</fieldset>
			<div className="grid2">
				<label className="field">
					<span className="label">{t("mcp.name")}</span>
					<input
						className="input mono"
						placeholder="sentry"
						value={name}
						disabled={server !== null}
						data-autofocus
						onChange={(event) => setName(event.target.value)}
					/>
				</label>
				<label className="field">
					<span className="label">{t("mcp.saveTo")}</span>
					<select
						className="input"
						value={scope}
						disabled={server !== null}
						onChange={(event) => setScope(event.target.value === "project" ? "project" : "global")}
					>
						<option value="global">{t("mcp.saveGlobal")}</option>
						{(projectFile || server?.scope === "project") && (
							<option value="project">{t("mcp.saveProject")}</option>
						)}
					</select>
				</label>
			</div>
			{kind === "stdio" ? (
				<>
					<label className="field">
						<span className="label">{t("mcp.command")}</span>
						<input
							className="input mono"
							placeholder="npx -y @sentry/mcp-server"
							value={command}
							onChange={(event) => setCommand(event.target.value)}
						/>
					</label>
					<label className="field">
						<span className="label">{t("mcp.env")}</span>
						<input
							className="input mono"
							placeholder="SENTRY_TOKEN=${SENTRY_TOKEN}"
							value={env}
							onChange={(event) => setEnv(event.target.value)}
						/>
					</label>
				</>
			) : (
				<>
					<label className="field">
						<span className="label">{t("mcp.url")}</span>
						<input
							className="input mono"
							placeholder="https://mcp.example.com/mcp"
							value={url}
							onChange={(event) => setUrl(event.target.value)}
						/>
					</label>
					<label className="field">
						<span className="label">{t("mcp.headers")}</span>
						<input
							className="input mono"
							placeholder='Authorization="Bearer ${DOCS_TOKEN}"'
							value={headers}
							onChange={(event) => setHeaders(event.target.value)}
						/>
					</label>
				</>
			)}
			<p className="xs faint">
				{t("mcp.dialogNote", { file: scope === "project" && projectFile ? projectFile : userFile })}
			</p>
		</Dialog>
	);
}

// NAME=value pairs separated by spaces, quotes grouping a value; null when a word is not a pair.
function splitPairs(text: string): Record<string, string> | null {
	const pairs: Record<string, string> = {};
	for (const word of splitCommand(text)) {
		const at = word.indexOf("=");
		if (at <= 0) return null;
		pairs[word.slice(0, at)] = word.slice(at + 1);
	}
	return pairs;
}

// Words back into a line the splitter reads the same way: a word with a space or a quote is quoted.
function joinWords(words: string[]): string {
	return words
		.map((word) => (/[\s"']/.test(word) ? (word.includes('"') ? `'${word}'` : `"${word}"`) : word))
		.join(" ");
}

function joinPairs(pairs: Record<string, string>): string {
	return joinWords(Object.entries(pairs).map(([key, value]) => `${key}=${value}`));
}
