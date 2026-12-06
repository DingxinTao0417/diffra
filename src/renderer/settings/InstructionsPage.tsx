// Settings › Instruction files: the files Diffra adds to every prompt in the project's folder, in order (context files
// from the agent folder, the folder's parents and the folder, then SYSTEM.md and APPEND_SYSTEM.md), and the one picked
// read-only with Open in editor. Diffra writes no instruction file: an empty SYSTEM.md would replace the system
// prompt with nothing, so "not set" rows have no Create.
import { useCallback, useState } from "react";
import type { InstructionFile } from "../../shared/settings.ts";
import type { StringKey } from "../../shared/strings.ts";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { Page, PageHeader, type PageProps, SettingsSection, useFieldFocus, usePageData } from "./controls.tsx";

const LEVEL_KEYS: Record<InstructionFile["level"], StringKey> = {
	user: "instructions.user",
	folder: "instructions.folder",
	parent: "instructions.parent",
	project: "instructions.project",
};

export function InstructionsPage({ project, field }: PageProps) {
	const t = useT();
	const folder = project?.folder ?? null;
	const load = useCallback(
		() => (folder === null ? Promise.resolve(null) : request("settings.instructions", { folder })),
		[folder],
	);
	const { data: files, error, fail } = usePageData(load);
	const [picked, setPicked] = useState<string | null>(null);
	useFieldFocus(field, files !== null);
	// The folder's own context file comes last among them; the board opens on it.
	const shown =
		files?.files.find(({ path }) => path === picked) ??
		files?.files.findLast(({ kind }) => kind === "context") ??
		files?.files[0];
	return (
		<Page wide error={error}>
			<PageHeader
				title={t("settings.instructions")}
				description={t("instructions.intro")}
				actions={
					project ? (
						<span className="xs muted mono">{t("instructions.for", { folder: project.folder })}</span>
					) : undefined
				}
			/>
			{project === null && <p className="note">{t("instructions.noProject")}</p>}
			{files && (
				<SettingsSection title={t("instructions.order")} id="setting-instruction-files">
					<div className="row top wrap g16">
						<div className="box instructions-list">
							<ul className="list sm" aria-label={t("instructions.order")}>
								{files.files.length === 0 && (
									<li className="li faint">
										<span>{t("instructions.none")}</span>
									</li>
								)}
								{files.files.map((file) => (
									<li key={file.path} className={file === shown ? "li sel" : "li"}>
										<button
											type="button"
											className="grow li-main"
											aria-current={file === shown ? "true" : undefined}
											onClick={() => setPicked(file.path)}
										>
											<span className="b">{baseName(file.path)}</span>
											<br />
											<span className="mono xs faint">{folderOf(file.path)}</span>
										</button>
										<span className={file.kind === "context" ? "badge" : "badge b-acc"}>
											{file.kind === "system"
												? t("instructions.replaces")
												: file.kind === "append"
													? t("instructions.appends")
													: t(LEVEL_KEYS[file.level])}
										</span>
									</li>
								))}
								{files.missing.map((kind) => (
									<li key={kind} className="li faint">
										<span className="grow">
											{t(kind === "system" ? "instructions.systemMissing" : "instructions.appendMissing")}
											<br />
											<span className="xs">
												{t(kind === "system" ? "instructions.systemHelp" : "instructions.appendHelp")}
											</span>
										</span>
									</li>
								))}
							</ul>
						</div>
						{shown && (
							<section
								className="box instructions-file"
								aria-label={t("instructions.contents", { name: baseName(shown.path) })}
							>
								<div className="box-h">
									<span className="mono sm grow ell">{shown.path}</span>
									<button
										type="button"
										className="btn ghost sm"
										onClick={() =>
											request("settings.openFile", {
												folder,
												file: { kind: "instruction", path: shown.path },
											}).catch(fail)
										}
									>
										{t("settings.openInEditor")}
									</button>
								</div>
								<pre className="instructions-text mono">{shown.content}</pre>
							</section>
						)}
					</div>
				</SettingsSection>
			)}
			<p className="xs muted">{t("instructions.note")}</p>
		</Page>
	);
}

function baseName(path: string): string {
	return path.split(/[\\/]/).pop() ?? path;
}

function folderOf(path: string): string {
	return path.slice(0, Math.max(0, path.length - baseName(path).length - 1));
}
