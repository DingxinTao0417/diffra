// Choose resources: which of a package's files load (its extensions, skills, prompt templates and themes), saved in
// one write to the package's filter in its settings, as `diffra config` writes it.
import { useState } from "react";
import { type ExtensionPackage, RESOURCE_KINDS, type ResourceToggle } from "../../shared/extensions.ts";
import { useT } from "../i18n.tsx";
import { Dialog } from "../ui/Dialog.tsx";

export function ChooseResourcesDialog({
	pkg,
	onSave,
	onClose,
}: {
	pkg: ExtensionPackage;
	onSave: (choices: ResourceToggle[]) => void;
	onClose: () => void;
}) {
	const t = useT();
	const [chosen, setChosen] = useState(
		() => new Map(pkg.resources.map((resource) => [resource.path, resource.enabled])),
	);
	const kinds = RESOURCE_KINDS.filter((kind) => pkg.resources.some((resource) => resource.kind === kind));
	return (
		<Dialog
			title={t("extensions.chooseTitle")}
			subtitle={<span className="mono xs">{pkg.source}</span>}
			onClose={onClose}
			footer={
				<>
					<button type="button" className="btn ghost" onClick={onClose}>
						{t("common.cancel")}
					</button>
					<button
						type="button"
						className="btn primary"
						onClick={() =>
							onSave(
								pkg.resources.map((resource) => ({
									kind: resource.kind,
									path: resource.path,
									enabled: chosen.get(resource.path) ?? resource.enabled,
								})),
							)
						}
					>
						{t("common.save")}
					</button>
				</>
			}
		>
			{kinds.map((kind) => (
				<fieldset key={kind} className="col g4 choose-group">
					<legend className="label">{t(`extensions.kind.${kind}`)}</legend>
					{pkg.resources
						.filter((resource) => resource.kind === kind)
						.map((resource) => (
							<label key={resource.path} className="row sm choose-row">
								<input
									type="checkbox"
									checked={chosen.get(resource.path) ?? resource.enabled}
									onChange={(event) =>
										setChosen((current) => new Map(current).set(resource.path, event.target.checked))
									}
								/>
								<span className="mono">{resource.name}</span>
							</label>
						))}
				</fieldset>
			))}
			<p className="xs faint">{t("extensions.chooseNote")}</p>
		</Dialog>
	);
}
