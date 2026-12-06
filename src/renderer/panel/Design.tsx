// The Design tab (design §8, Designs): the session's designs on an infinite canvas, one artboard per prototype
// viewport or deck slide. Drag on the background or the wheel pans, Ctrl or ⌘ with the wheel (or a pinch) zooms,
// Fit all and 100% set the view; dragging an artboard's label moves it, and Arrange puts every artboard back in its
// row. Only the artboards in view are live frames (at most 12, none below 25% zoom); the others show the snapshot
// main draws. The toolbar switches every frame between light and dark, turns on Comment (pick an element, write,
// add images), presents a deck, exports, saves to the project, imports a canvas, undoes the last turn that changed
// designs, and expands the panel over the conversation but a column. The HTML stays in main: frames load the
// design's own address, sandboxed with an opaque origin.
import {
	ChevronDown,
	Download,
	FolderInput,
	LayoutGrid,
	Maximize2,
	MessageSquarePlus,
	Minimize2,
	Moon,
	Play,
	Save,
	Scan,
	Sun,
	Undo2,
} from "lucide-react";
import { type PointerEvent, useEffect, useLayoutEffect, useMemo, useRef, useState, type WheelEvent } from "react";
import type { DesignTheme, PickedElement } from "../../shared/design.ts";
import { UndoDialog } from "../dialogs/UndoDialog.tsx";
import { useT } from "../i18n.tsx";
import { request } from "../request.ts";
import { Dialog } from "../ui/Dialog.tsx";
import { Menu, type MenuEntry } from "../ui/Menu.tsx";
import type { PopoverAnchor } from "../ui/Popover.tsx";
import { Artboard } from "./DesignArtboard.tsx";
import { DesignComments, type Picked } from "./DesignComment.tsx";
import { type CanvasView, fitAll, layout, liveBoards, type PlacedBoard, zoomAt } from "./design-canvas.ts";
import type { PanelCover, PaneProps } from "./Panel.tsx";

// The wheel zooms by this factor per 100 pixels of scroll.
const WHEEL_ZOOM = 1.0015;
const ICON = { size: 14, strokeWidth: 1.7, "aria-hidden": true } as const;

type Overlay =
	| { kind: "export"; anchor: PopoverAnchor }
	| { kind: "save"; anchor: PopoverAnchor }
	| { kind: "undo"; turnId: string }
	| { kind: "replace"; target: SaveTarget; path: string }
	| null;
type SaveTarget = { kind: "design"; design: string } | { kind: "canvas" };

export function DesignPane({ sessionId, snapshot, host, cover }: PaneProps & { cover: PanelCover | null }) {
	const t = useT();
	const state = snapshot.designs;
	const [theme, setTheme] = useState<DesignTheme>(() =>
		document.documentElement.dataset.theme === "dark" ||
		(document.documentElement.dataset.theme === undefined && matchMedia("(prefers-color-scheme: dark)").matches)
			? "dark"
			: "light",
	);
	const [commenting, setCommenting] = useState(false);
	const [picked, setPicked] = useState<Picked | null>(null);
	const [overlay, setOverlay] = useState<Overlay>(null);
	const [heights, setHeights] = useState<ReadonlyMap<string, number>>(new Map());
	// Artboards being dragged, where they are now, until main keeps the place.
	const [moving, setMoving] = useState<ReadonlyMap<string, { x: number; y: number }>>(new Map());
	const [selected, setSelected] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const canvas = useRef<HTMLDivElement>(null);
	const [size, setSize] = useState({ width: 0, height: 0 });
	const [view, setView] = useState<CanvasView | null>(null);

	const boards = useMemo(() => {
		const placed = layout(state, heights);
		return placed.map((board) => {
			const at = moving.get(board.key);
			return at ? { ...board, ...at } : board;
		});
	}, [state, heights, moving]);

	useLayoutEffect(() => {
		const element = canvas.current;
		if (!element) return;
		const observer = new ResizeObserver(() => {
			const rect = element.getBoundingClientRect();
			setSize({ width: rect.width, height: rect.height });
		});
		observer.observe(element);
		return () => observer.disconnect();
	}, []);

	// The first view fits everything, once the canvas has a size and something to show.
	useEffect(() => {
		if (view === null && size.width > 0 && boards.length > 0) setView(fitAll(boards, size.width, size.height));
	}, [view, size, boards]);

	const shown = view ?? { x: 0, y: 0, zoom: 0.5 };
	const live = useMemo(() => liveBoards(boards, shown, size.width, size.height), [boards, shown, size]);
	const selectedBoard = boards.find((board) => board.key === selected) ?? boards[0];
	const deck = selectedBoard?.design.kind === "deck" ? selectedBoard : boards.find((b) => b.design.kind === "deck");

	const report = (error: unknown) => host.report(error);
	const fit = () => setView(fitAll(boards, size.width, size.height));
	const actual = () => {
		const middle = { x: size.width / 2, y: size.height / 2 };
		setView(zoomAt(shown, 1, middle));
	};
	const arrange = () => {
		const places = Object.fromEntries(Object.keys(state.places).map((key) => [key, null]));
		if (Object.keys(places).length === 0) return;
		request("design.place", { sessionId, places }).catch(report);
	};
	const present = () => {
		if (!deck) return;
		const slide = deck.board.kind === "slide" ? deck.board.slide : 1;
		request("design.present", { sessionId, design: deck.design.name, slide, theme }).catch(report);
	};
	const toggleComment = () => {
		setCommenting(!commenting);
		setPicked(null);
	};
	const importCanvas = () => {
		request("design.import", { sessionId })
			.then((count) => {
				if (count > 0) setNotice(t("design.imported", { count: String(count) }));
			})
			.catch(report);
	};

	const onWheel = (event: WheelEvent<HTMLDivElement>) => {
		const rect = event.currentTarget.getBoundingClientRect();
		if (event.ctrlKey || event.metaKey) {
			const at = { x: event.clientX - rect.left, y: event.clientY - rect.top };
			setView(zoomAt(shown, shown.zoom * WHEEL_ZOOM ** -event.deltaY, at));
			return;
		}
		setView({ ...shown, x: shown.x - event.deltaX, y: shown.y - event.deltaY });
	};
	const onPan = (event: PointerEvent<HTMLDivElement>) => {
		if (event.button !== 0 || event.target !== event.currentTarget) return;
		const element = event.currentTarget;
		element.setPointerCapture(event.pointerId);
		const start = { x: event.clientX, y: event.clientY, view: shown };
		const move = (moved: globalThis.PointerEvent) =>
			setView({
				...start.view,
				x: start.view.x + moved.clientX - start.x,
				y: start.view.y + moved.clientY - start.y,
			});
		const up = () => {
			element.removeEventListener("pointermove", move);
			element.removeEventListener("lostpointercapture", up);
		};
		element.addEventListener("pointermove", move);
		element.addEventListener("lostpointercapture", up);
	};
	const onDragBoard = (board: PlacedBoard, event: PointerEvent<HTMLElement>) => {
		if (event.button !== 0) return;
		event.stopPropagation();
		setSelected(board.key);
		const handle = event.currentTarget;
		handle.setPointerCapture(event.pointerId);
		const start = { x: event.clientX, y: event.clientY };
		let at = { x: board.x, y: board.y };
		const move = (moved: globalThis.PointerEvent) => {
			at = {
				x: Math.round(board.x + (moved.clientX - start.x) / shown.zoom),
				y: Math.round(board.y + (moved.clientY - start.y) / shown.zoom),
			};
			setMoving((current) => new Map(current).set(board.key, at));
		};
		const up = () => {
			handle.removeEventListener("pointermove", move);
			handle.removeEventListener("lostpointercapture", up);
			const done = () =>
				setMoving((current) => {
					const next = new Map(current);
					next.delete(board.key);
					return next;
				});
			if (at.x === board.x && at.y === board.y) {
				done();
				return;
			}
			request("design.place", { sessionId, places: { [board.key]: at } })
				.catch(report)
				.finally(done);
		};
		handle.addEventListener("pointermove", move);
		handle.addEventListener("lostpointercapture", up);
	};
	const onHeight = (key: string, height: number) =>
		setHeights((current) => (current.get(key) === height ? current : new Map(current).set(key, height)));
	// A snapshot is as tall as the part of its page it drew: an artboard no frame has measured yet (a tall prototype
	// reopened on the canvas) is that tall rather than the default height, with the picture overflowing nothing. A
	// live frame's own height, when it comes, is the page's and wins.
	const onSnapshotHeight = (key: string, height: number) =>
		setHeights((current) => (current.has(key) ? current : new Map(current).set(key, height)));
	const onPicked = (board: PlacedBoard, element: PickedElement) => setPicked({ board, element });

	const exportEntries = (board: PlacedBoard): MenuEntry[] => {
		const params = {
			sessionId,
			design: board.design.name,
			board:
				board.board.kind === "viewport"
					? { kind: "viewport" as const, viewport: board.board.viewport }
					: { kind: "slide" as const, slide: board.board.slide },
			theme,
		};
		const item = (label: string, format: "pdf" | "png" | "html", detail?: string): MenuEntry => ({
			kind: "item",
			label,
			detail,
			onSelect: () => {
				request("design.export", { ...params, format }).catch(report);
			},
		});
		return [
			item(t(board.design.kind === "deck" ? "design.exportPdfDeck" : "design.exportPdf"), "pdf"),
			item(t("design.exportPng", { board: boardName(board, t) }), "png", t("design.exportPngDetail")),
			item(t("design.exportHtml"), "html"),
		];
	};
	const save = (target: SaveTarget, replace: boolean) => {
		request("design.save", { sessionId, target, replace })
			.then((result) => {
				if (result.kind === "saved") setNotice(t("design.saved", { path: result.path }));
				if (result.kind === "exists") setOverlay({ kind: "replace", target, path: result.path });
			})
			.catch(report);
	};
	const saveEntries = (board: PlacedBoard | undefined): MenuEntry[] => [
		...(board
			? [
					{
						kind: "item" as const,
						label: t("design.saveDesign", { path: `design/${board.design.name}.html` }),
						onSelect: () => save({ kind: "design", design: board.design.name }, false),
					},
				]
			: []),
		{
			kind: "item",
			label: t("design.saveCanvas"),
			disabled: boards.length === 0,
			onSelect: () => save({ kind: "canvas" }, false),
		},
	];

	const expanded = cover?.side === true;
	return (
		<div className="dsg">
			<div className="dsg-bar" role="toolbar" aria-label={t("design.toolbar")}>
				<fieldset className="seg" aria-label={t("design.theme")}>
					<button
						type="button"
						aria-pressed={theme === "light"}
						aria-label={t("design.light")}
						title={t("design.light")}
						onClick={() => setTheme("light")}
					>
						<Sun {...ICON} />
					</button>
					<button
						type="button"
						aria-pressed={theme === "dark"}
						aria-label={t("design.dark")}
						title={t("design.dark")}
						onClick={() => setTheme("dark")}
					>
						<Moon {...ICON} />
					</button>
				</fieldset>
				<button
					type="button"
					className={commenting ? "btn sm on" : "btn sm"}
					aria-pressed={commenting}
					disabled={boards.length === 0}
					onClick={toggleComment}
				>
					<MessageSquarePlus {...ICON} />
					{t("design.comment")}
				</button>
				<button type="button" className="btn sm" disabled={!deck} onClick={present}>
					<Play {...ICON} />
					{t("design.present")}
				</button>
				<button
					type="button"
					className="btn sm"
					aria-haspopup="menu"
					disabled={!selectedBoard}
					onClick={(event) =>
						setOverlay({
							kind: "export",
							anchor: { kind: "below", rect: event.currentTarget.getBoundingClientRect() },
						})
					}
				>
					<Download {...ICON} />
					{t("design.export")}
					<ChevronDown size={12} strokeWidth={1.7} aria-hidden="true" />
				</button>
				<button
					type="button"
					className="btn sm"
					aria-haspopup="menu"
					disabled={boards.length === 0}
					onClick={(event) =>
						setOverlay({
							kind: "save",
							anchor: { kind: "below", rect: event.currentTarget.getBoundingClientRect() },
						})
					}
				>
					<Save {...ICON} />
					{t("design.save")}
					<ChevronDown size={12} strokeWidth={1.7} aria-hidden="true" />
				</button>
				<button
					type="button"
					className="btn ghost sm icon"
					title={t("design.import")}
					aria-label={t("design.import")}
					onClick={importCanvas}
				>
					<FolderInput {...ICON} />
				</button>
				<button
					type="button"
					className="btn ghost sm icon"
					title={t("design.undo")}
					aria-label={t("design.undo")}
					disabled={state.undoTurn === null || snapshot.running}
					onClick={() => state.undoTurn && setOverlay({ kind: "undo", turnId: state.undoTurn })}
				>
					<Undo2 {...ICON} />
				</button>
				<span className="sp" />
				<button
					type="button"
					className="btn ghost sm icon"
					title={t("design.arrange")}
					aria-label={t("design.arrange")}
					disabled={Object.keys(state.places).length === 0}
					onClick={arrange}
				>
					<LayoutGrid {...ICON} />
				</button>
				<button
					type="button"
					className="btn ghost sm icon"
					title={t("design.fitAll")}
					aria-label={t("design.fitAll")}
					disabled={boards.length === 0}
					onClick={fit}
				>
					<Scan {...ICON} />
				</button>
				<button
					type="button"
					className="btn ghost sm"
					title={t("design.actualSize")}
					aria-label={t("design.actualSize")}
					onClick={actual}
				>
					{`${Math.round(shown.zoom * 100)}%`}
				</button>
				{cover && (
					<button
						type="button"
						className="btn ghost sm icon"
						title={t(expanded ? "design.collapse" : "design.expand")}
						aria-label={t(expanded ? "design.collapse" : "design.expand")}
						aria-pressed={expanded}
						onClick={() => cover.setSide(!expanded)}
					>
						{expanded ? <Minimize2 {...ICON} /> : <Maximize2 {...ICON} />}
					</button>
				)}
			</div>
			{notice && (
				<output className="note sm dsg-note">
					<span className="grow">{notice}</span>
					<button type="button" className="btn ghost sm" onClick={() => setNotice(null)}>
						{t("common.dismiss")}
					</button>
				</output>
			)}
			{commenting && <p className="xs muted dsg-hint">{t("design.commentHint")}</p>}
			<div className="dsg-main">
				<div ref={canvas} className="dsg-canvas" onWheel={onWheel} onPointerDown={onPan}>
					{boards.length === 0 ? (
						<p className="pane-empty muted">{t("design.empty")}</p>
					) : (
						<div
							className="dsg-layer"
							style={{ transform: `translate(${shown.x}px, ${shown.y}px) scale(${shown.zoom})` }}
						>
							{boards.map((board) => (
								<Artboard
									key={board.key}
									sessionId={sessionId}
									token={state.token}
									board={board}
									theme={theme}
									zoom={shown.zoom}
									live={live.has(board.key)}
									selected={board.key === selectedBoard?.key}
									picking={commenting}
									chosen={picked?.board.key === board.key}
									label={boardName(board, t)}
									onDrag={(event) => onDragBoard(board, event)}
									onHeight={(height) => onHeight(board.key, height)}
									onSnapshotHeight={(height) => onSnapshotHeight(board.key, height)}
									onPicked={(element) => onPicked(board, element)}
									report={report}
								/>
							))}
						</div>
					)}
				</div>
				<DesignComments
					sessionId={sessionId}
					comments={snapshot.comments}
					picked={picked}
					onDone={() => setPicked(null)}
					report={report}
				/>
			</div>
			{overlay?.kind === "export" && selectedBoard && (
				<Menu
					anchor={overlay.anchor}
					label={t("design.export")}
					entries={exportEntries(selectedBoard)}
					onClose={() => setOverlay(null)}
				/>
			)}
			{overlay?.kind === "save" && (
				<Menu
					anchor={overlay.anchor}
					label={t("design.save")}
					entries={saveEntries(selectedBoard)}
					onClose={() => setOverlay(null)}
				/>
			)}
			{overlay?.kind === "undo" && (
				<UndoDialog sessionId={sessionId} turnId={overlay.turnId} onClose={() => setOverlay(null)} />
			)}
			{overlay?.kind === "replace" && (
				<Dialog
					title={t("design.replaceTitle")}
					onClose={() => setOverlay(null)}
					footer={
						<>
							<button type="button" className="btn ghost" data-autofocus onClick={() => setOverlay(null)}>
								{t("common.cancel")}
							</button>
							<button
								type="button"
								className="btn danger"
								onClick={() => {
									setOverlay(null);
									save(overlay.target, true);
								}}
							>
								{t("design.replaceAction")}
							</button>
						</>
					}
				>
					<p className="sm">{t("design.replace", { path: overlay.path })}</p>
				</Dialog>
			)}
		</div>
	);
}

// An artboard's name above it and in menus: the design's title and its viewport or slide.
function boardName(board: PlacedBoard, t: ReturnType<typeof useT>): string {
	const where =
		board.board.kind === "slide"
			? t("design.slide", { number: String(board.board.slide) })
			: t(`design.viewport.${board.board.viewport}`);
	return `${board.design.title} · ${where}`;
}
