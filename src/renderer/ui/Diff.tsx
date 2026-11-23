// The lines of an edit's diff with their line numbers, a gap between hunks, and how many lines are left out:
// an approval shows the edit it asks about, a transcript step the edit it made.
import type { DiffLines } from "../../shared/diff.ts";
import { useT } from "../i18n.tsx";

export function Diff({ diff }: { diff: DiffLines }) {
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
