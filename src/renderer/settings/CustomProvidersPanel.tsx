// Custom providers: the providers in models.json with what is wrong with them, and a form to add one (name,
// OpenAI- or Anthropic-compatible API, base URL, key) or change one, with Fetch models to fill its model list
// from the endpoint. The key goes to auth.json and is read from the field only when it is sent.
import { Brain, Image as ImageIcon, Plus } from "lucide-react";
import { useRef, useState } from "react";
import {
	CUSTOM_APIS,
	type CustomApi,
	type CustomModel,
	type CustomProvider,
	type CustomProviders,
} from "../../shared/models.ts";
import type { StringKey } from "../../shared/strings.ts";
import { useT } from "../i18n.tsx";
import { contextText } from "../models/model-text.ts";
import { request } from "../request.ts";
import { CustomModelDialog } from "./CustomModelDialog.tsx";

const API_LABELS: Record<CustomApi, StringKey> = {
	"openai-completions": "custom.openai",
	"anthropic-messages": "custom.anthropic",
};

export function CustomProvidersPanel({ custom, error }: { custom: CustomProviders; error: string | null }) {
	const t = useT();
	// The entry the form edits; null adds a new one.
	const [editing, setEditing] = useState<CustomProvider | null>(null);
	// The model the dialog edits, and the provider it belongs to; a null model adds one.
	const [editingModel, setEditingModel] = useState<{ provider: CustomProvider; model: CustomModel | null } | null>(
		null,
	);
	const [problem, setProblem] = useState<string | null>(null);
	const removeModel = (providerId: string, modelId: string) => {
		setProblem(null);
		request("providers.removeCustomModel", { providerId, modelId }).catch((failure: unknown) =>
			setProblem(failure instanceof Error ? failure.message : String(failure)),
		);
	};
	if (custom.kind === "unreadable") {
		return (
			<>
				<p className="note err">{t("custom.unreadable", { message: custom.message })}</p>
				{error && <pre className="note err mono xs sdk-error">{error}</pre>}
			</>
		);
	}
	return (
		<>
			{error && (
				<div className="note err">
					<p className="b">{t("custom.sdkError")}</p>
					<pre className="mono xs sdk-error">{error}</pre>
				</div>
			)}
			<div className="row top wrap g24">
				<div className="box half">
					{custom.providers.length === 0 ? (
						<p className="faint list-empty">{t("custom.none")}</p>
					) : (
						<>
							<ul className="list" aria-label={t("custom.tab")}>
								{custom.providers.map((provider) => (
									<li
										key={provider.id}
										className={editing?.id === provider.id ? "li sel cm-provider" : "li cm-provider"}
									>
										<div className="row g8">
											<span className="grow col g4 custom-row">
												<span className="row g4">
													<span className="b">{provider.id}</span>
													<span className="badge">{apiLabel(provider.api, t)}</span>
												</span>
												{provider.problems.includes("bad-base-url") ? (
													<span className="err xs">{t("custom.badBaseUrl")}</span>
												) : (
													<span className="mono xs faint ell">
														{t("custom.summary", {
															url: provider.baseUrl ?? t("custom.noBaseUrl"),
															count: String(provider.models.length),
														})}
													</span>
												)}
											</span>
											<button type="button" className="btn ghost sm" onClick={() => setEditing(provider)}>
												{t(provider.problems.length > 0 ? "custom.fix" : "custom.edit")}
											</button>
										</div>
										<ul className="cm-models" aria-label={t("customModel.models")}>
											{provider.models.map((model) => (
												<li key={model.id} className="cm-model">
													<span className="cm-model-name ell">{model.name ?? model.id}</span>
													{model.name !== null && (
														<span className="mono xs faint ell cm-model-id">{model.id}</span>
													)}
													{model.contextWindow !== null && (
														<span className="cm-model-ctx">{contextText(model.contextWindow)}</span>
													)}
													{model.reasoning && (
														<Brain
															size={13}
															strokeWidth={1.7}
															role="img"
															aria-label={t("models.abilityThinking")}
														/>
													)}
													{model.image && (
														<ImageIcon
															size={13}
															strokeWidth={1.7}
															role="img"
															aria-label={t("models.abilityImage")}
														/>
													)}
													<span className="cm-model-acts">
														<button
															type="button"
															className="btn ghost sm"
															aria-label={t("custom.editTitle", { name: model.id })}
															onClick={() => setEditingModel({ provider, model })}
														>
															{t("custom.edit")}
														</button>
														<button
															type="button"
															className="btn ghost sm danger"
															aria-label={t("custom.removeModel", { id: model.id })}
															onClick={() => removeModel(provider.id, model.id)}
														>
															{t("custom.remove")}
														</button>
													</span>
												</li>
											))}
											<li className="cm-model">
												<button
													type="button"
													className="btn ghost sm cm-add"
													onClick={() => setEditingModel({ provider, model: null })}
												>
													<Plus size={13} strokeWidth={1.9} aria-hidden="true" />
													{t("customModel.addModel")}
												</button>
											</li>
										</ul>
									</li>
								))}
							</ul>
							{problem !== null && <p className="err xs">{problem}</p>}
						</>
					)}
					<div className="box-b">
						<p className="xs faint">{t("custom.where")}</p>
					</div>
				</div>
				<CustomProviderForm key={editing?.id ?? ""} entry={editing} onDone={() => setEditing(null)} />
			</div>
			{editingModel !== null && (
				<CustomModelDialog
					key={`${editingModel.provider.id}/${editingModel.model?.id ?? ""}`}
					providerId={editingModel.provider.id}
					models={editingModel.provider.models}
					model={editingModel.model}
					onClose={() => setEditingModel(null)}
				/>
			)}
		</>
	);
}

type FetchState =
	| { kind: "idle" }
	| { kind: "fetching" }
	| { kind: "found"; models: string[] }
	| { kind: "failed"; message: string };

function CustomProviderForm({ entry, onDone }: { entry: CustomProvider | null; onDone: () => void }) {
	const t = useT();
	const [name, setName] = useState(entry?.id ?? "");
	const [api, setApi] = useState<string>(entry?.api ?? "openai-completions");
	const [baseUrl, setBaseUrl] = useState(entry?.baseUrl ?? "");
	const [fetched, setFetched] = useState<FetchState>({ kind: "idle" });
	// Which of the ids the endpoint listed the provider keeps: those it already has, or all of them for one without
	// models yet. Saving sends them in the endpoint's order.
	const [picked, setPicked] = useState<Set<string>>(new Set());
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const key = useRef<HTMLInputElement>(null);
	const customApi = CUSTOM_APIS.find((value) => value === api);
	const nameOk = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(name);
	const urlOk = isWebUrl(baseUrl.trim());
	const ready = nameOk && urlOk && customApi !== undefined && !busy;
	const takeKey = () => key.current?.value.trim() || null;

	const fetchModels = () => {
		if (!customApi || !urlOk) return;
		setFetched({ kind: "fetching" });
		request("providers.fetchModels", {
			id: entry?.id ?? null,
			api: customApi,
			baseUrl: baseUrl.trim(),
			apiKey: takeKey(),
		})
			.then((models) => {
				setFetched({ kind: "found", models });
				setPicked(
					new Set(
						entry === null || entry.models.length === 0
							? models
							: models.filter((id) => entry.models.some((model) => model.id === id)),
					),
				);
			})
			.catch((failure: unknown) =>
				setFetched({ kind: "failed", message: failure instanceof Error ? failure.message : String(failure) }),
			);
	};

	const run = (work: Promise<unknown>) => {
		setBusy(true);
		setError(null);
		work
			.then(() => {
				if (key.current) key.current.value = "";
				onDone();
			})
			.catch((failure: unknown) => setError(failure instanceof Error ? failure.message : String(failure)))
			.finally(() => setBusy(false));
	};

	const save = () => {
		if (!ready || !customApi) return;
		const apiKey = takeKey();
		// The key leaves the field as it is sent.
		if (key.current) key.current.value = "";
		run(
			request("providers.saveCustom", {
				id: name,
				api: customApi,
				baseUrl: baseUrl.trim(),
				apiKey,
				models: fetched.kind === "found" ? fetched.models.filter((id) => picked.has(id)) : null,
			}),
		);
	};

	return (
		<section
			className="box half"
			aria-label={entry ? t("custom.editTitle", { name: entry.id }) : t("custom.addTitle")}
		>
			<div className="box-h">
				<span className="h3">{entry ? t("custom.editTitle", { name: entry.id }) : t("custom.addTitle")}</span>
				{entry && (
					<>
						<span className="sp" />
						<button type="button" className="btn ghost sm" onClick={onDone}>
							{t("common.cancel")}
						</button>
					</>
				)}
			</div>
			<div className="box-b col g12">
				<div className="grid2 g12">
					<label className="field">
						<span className="label">{t("custom.name")}</span>
						<input
							className="input"
							value={name}
							disabled={entry !== null}
							maxLength={64}
							placeholder="my-gateway"
							onChange={(event) => setName(event.target.value)}
						/>
					</label>
					<label className="field">
						<span className="label">{t("custom.api")}</span>
						<select className="input" value={api} onChange={(event) => setApi(event.target.value)}>
							{CUSTOM_APIS.map((value) => (
								<option key={value} value={value}>
									{t(API_LABELS[value])}
								</option>
							))}
							{customApi === undefined && <option value={api}>{api}</option>}
						</select>
					</label>
				</div>
				{name !== "" && !nameOk && <p className="err xs">{t("custom.badName")}</p>}
				<label className="field">
					<span className="label">{t("custom.baseUrl")}</span>
					<input
						className="input mono"
						value={baseUrl}
						placeholder="https://llm.example.com/v1"
						onChange={(event) => setBaseUrl(event.target.value)}
					/>
					{baseUrl.trim() !== "" && !urlOk && <span className="err xs">{t("custom.badBaseUrl")}</span>}
				</label>
				<label className="field">
					<span className="label">{t("custom.apiKey")}</span>
					<input
						ref={key}
						className="input"
						type="password"
						autoComplete="off"
						placeholder={t(entry?.hasKey ? "custom.keyKept" : "custom.keyWhere")}
					/>
				</label>
				{customApi === undefined && <p className="note warn xs">{t("custom.otherApi", { api })}</p>}
				<div className="row wrap">
					<button
						type="button"
						className="btn sm"
						disabled={!urlOk || !customApi || fetched.kind === "fetching"}
						onClick={fetchModels}
					>
						{t("custom.fetch")}
					</button>
					<span className="grow xs">
						{fetched.kind === "fetching" && <span className="faint">{t("custom.fetching")}</span>}
						{fetched.kind === "found" && (
							<span className="ok">{t("custom.found", { count: String(fetched.models.length) })}</span>
						)}
						{fetched.kind === "failed" && <span className="err">{fetched.message}</span>}
					</span>
					{entry && (
						<button
							type="button"
							className="btn ghost sm danger"
							disabled={busy}
							onClick={() => run(request("providers.removeCustom", { id: entry.id }))}
						>
							{t("custom.remove")}
						</button>
					)}
					<button type="button" className="btn sm primary" disabled={!ready} onClick={save}>
						{t("common.save")}
					</button>
				</div>
				{fetched.kind === "found" && (
					<div className="col g6">
						<div className="row g8">
							<span className="grow xs faint">{t("custom.pickHint")}</span>
							<button type="button" className="btn ghost sm" onClick={() => setPicked(new Set(fetched.models))}>
								{t("custom.pickAll")}
							</button>
							<button type="button" className="btn ghost sm" onClick={() => setPicked(new Set())}>
								{t("custom.pickNone")}
							</button>
						</div>
						<ul className="list box cm-pick" aria-label={t("custom.pickLabel")}>
							{fetched.models.map((id) => (
								<li key={id} className="li">
									<label className="row sm grow choose-row">
										<input
											type="checkbox"
											checked={picked.has(id)}
											onChange={(event) =>
												setPicked((current) => {
													const next = new Set(current);
													if (event.target.checked) next.add(id);
													else next.delete(id);
													return next;
												})
											}
										/>
										<span className="mono ell">{id}</span>
									</label>
									{entry?.models.some((model) => model.id === id) && (
										<span className="xs faint">{t("custom.pickKept")}</span>
									)}
								</li>
							))}
						</ul>
					</div>
				)}
				{error && <p className="dlg-error">{error}</p>}
			</div>
		</section>
	);
}

function apiLabel(api: string | null, t: ReturnType<typeof useT>): string {
	const known = CUSTOM_APIS.find((value) => value === api);
	return known ? t(API_LABELS[known]) : (api ?? t("custom.noApi"));
}

function isWebUrl(value: string): boolean {
	try {
		const { protocol } = new URL(value);
		return protocol === "http:" || protocol === "https:";
	} catch {
		return false;
	}
}
