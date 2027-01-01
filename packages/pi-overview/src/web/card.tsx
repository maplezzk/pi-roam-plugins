// The card: what it holds for its conversation or its start screen, then the blocks in the person's order, with the menu
// that shows and hides them.

import type { Context, FolderPath, SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { LocationChoice, LocationChoiceOrNull } from "@earendil-works/pi-roam/v1/sessions";
import { ErrorLine, type Held, NotAvailable, useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { useConversationLocation, useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	type ComponentType,
	type PointerEvent,
	type ReactNode,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { Overview } from "../contract.ts";
import { messages } from "../messages.ts";
import { composeIn } from "./composer.ts";
import { type Card, CardContext, type Of, useLoaded } from "./context.ts";
import { BranchBlock, Changes, GitActions, Repositories } from "./git.tsx";
import styles from "./overview.module.css";
import { ITEMS, type Item, isShown, moved, orderOf, resetPrefs, setPrefs, usePrefs } from "./prefs.ts";
import { ContextWindow, Lineage, MachineLoad, Servers, UsageLimits } from "./session.tsx";
import { SwarmSection } from "./swarm.tsx";
import { SideThreads } from "./threads.tsx";
import { MenuItem, Row } from "./ui.tsx";
import { Environment, OpenIn, Scripts, Workspace } from "./workspace.tsx";

const NO_READ = [] as const;

export type CardProps = { readonly session: SessionId; readonly conversation: ConversationKey };

export function OverviewCard({ session, conversation }: CardProps) {
	const { t } = useMessages(messages);
	const where = useConversationLocation(session, conversation);
	const hold = useHeld(Overview, { workspace: session }, NO_READ);
	if (where.kind === "unavailable" || hold.kind === "unavailable") return <NotAvailable />;
	if (where.kind === "failed") return <ErrorLine text={where.error} />;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (where.kind === "loading" || hold.kind === "loading") return <p className={styles.note}>{t("loading")}</p>;
	if (where.chosen === null) return <p className={styles.note}>{t("noLocation")}</p>;
	// Keyed by the place: nothing one folder showed leaks into another.
	return (
		<InSession
			conversation={where.key}
			held={hold.held}
			key={`${where.key}\n${where.chosen.machine}\n${where.chosen.folder}`}
			location={where.chosen}
			session={session}
		/>
	);
}

type Place = { readonly location: Location; readonly held: Held<typeof Overview> };

const RUNS = ["conversations"] as const;

function InSession({ session, conversation, location, held }: CardProps & Place) {
	const agent = useSessionAgent(session, RUNS);
	const working =
		agent.kind === "ready" &&
		agent.held.data.conversations.rows.some((row) => row.conversation === conversation && row.run.kind === "busy");
	const of = useMemo<Of>(() => ({ kind: "session", session, conversation }), [session, conversation]);
	const moveLocation = agent.kind === "ready" ? agent.held.can.configure?.moveLocation : undefined;
	const { machine } = location;
	const move = useMemo<Card["move"]>(
		() => moveLocation && ((folder, ctx) => moveLocation({ conversation, location: { machine, folder } }, ctx)),
		[moveLocation, conversation, machine],
	);
	return <Loaded held={held} location={location} move={move} of={of} working={working} workspace={session} />;
}

export type StartCardProps = {
	/** The place the session will be made in. */
	readonly workspace: WorkspaceId;
	/** Where it will work (`null`: a scratch folder on this device), and how another folder is picked. */
	readonly value: LocationChoiceOrNull;
	readonly onChange: (choice: LocationChoice) => void;
	readonly model: ModelChoice | undefined;
};

/** The card of a start screen: the folder picked there, before there is a session. */
export function StartCard({ workspace, value, onChange, model }: StartCardProps) {
	const { t } = useMessages(messages);
	const hold = useHeld(Overview, { workspace }, NO_READ);
	const of = useMemo<Of>(() => ({ kind: "start", model }), [model]);
	const location = value?.kind === "folder" ? value.location : undefined;
	const machine = location?.machine;
	const place = location && `${workspace}\n${location.machine}\n${location.folder}`;
	// What the start screen shows now: a worktree that took a while to make must not undo a later choice.
	const shown = useRef<string>(undefined);
	useLayoutEffect(() => {
		shown.current = place;
		return () => {
			shown.current = undefined;
		};
	}, [place]);
	const move = useMemo<Card["move"]>(
		() =>
			machine &&
			// Git's own spelling of a folder it just listed or made.
			((folder) => {
				if (shown.current === place)
					onChange({ kind: "folder", location: { machine, folder: folder as FolderPath } });
			}),
		[machine, place, onChange],
	);
	if (location === undefined) return <p className={styles.note}>{t("scratch")}</p>;
	if (hold.kind === "unavailable") return <NotAvailable />;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind === "loading") return <p className={styles.note}>{t("loading")}</p>;
	return (
		<Loaded
			held={hold.held}
			key={place}
			location={location}
			move={move}
			of={of}
			working={false}
			workspace={workspace}
		/>
	);
}

function Loaded({
	of,
	workspace,
	location,
	held,
	move,
	working,
}: Place & Pick<Card, "of" | "workspace" | "move" | "working">) {
	const { t } = useMessages(messages);
	const overview = held.plain;
	const action = useAction(held);
	const machines = useMachines(workspace);
	const machineName =
		(machines.kind === "ready" ? machines.rows.find((row) => row.machine === location.machine)?.name : undefined) ??
		t("machine");
	const [actions, setActions] = useState(0);
	const [said, setSaid] = useState<string>();
	const generation = `${working}:${actions}`;
	// While a script runs, its end is looked for often.
	const [running, setRunning] = useState(false);
	const snapshot = useLoaded(
		action,
		"snapshot",
		(ctx) => overview.snapshot({ at: location }, ctx),
		running ? 2000 : working ? 8000 : 20_000,
		generation,
	);
	const [failure, setFailure] = useState<string>();
	const { overlap } = action;
	const [pending, setPending] = useState(false);
	const act = useCallback(
		async (call: (ctx: Context) => Promise<unknown>) => {
			setFailure(undefined);
			setSaid(undefined);
			setPending(true);
			const result = await overlap(call);
			setPending(false);
			setActions((count) => count + 1);
			if (result.kind === "failed") setFailure(result.error);
			return result.kind === "done";
		},
		[overlap],
	);
	const notice = useCallback((text: string) => setSaid(text), []);
	const value = snapshot.value;
	const runs = value?.runs.some((run) => run.running) === true;
	if (runs !== running) setRunning(runs);
	const card = useMemo<Card | undefined>(
		() =>
			value === undefined
				? undefined
				: {
						of,
						workspace,
						location,
						machineName,
						overview,
						snapshot: value,
						working,
						move,
						act,
						pending,
						notice,
						compose: (text) => composeIn(of.kind === "session" ? { workspace, ...of } : { workspace }, text),
						generation,
					},
		[of, workspace, location, machineName, overview, value, working, move, act, pending, notice, generation],
	);
	if (card === undefined)
		return snapshot.error === undefined ? (
			<p className={styles.note}>{t("loading")}</p>
		) : (
			<div className={styles.note}>
				<ErrorLine text={snapshot.error} />
				<button className={styles.quiet} onClick={snapshot.reload} type="button">
					{t("retry")}
				</button>
			</div>
		);
	return (
		<CardContext value={card}>
			<Blocks />
			{pending ? <p className={styles.note}>{t("loading")}</p> : null}
			{said === undefined ? null : <output className={styles.note}>{said}</output>}
			{(failure ?? snapshot.error) === undefined ? null : (
				<div className={styles.note}>
					<ErrorLine text={failure ?? snapshot.error} />
				</div>
			)}
		</CardContext>
	);
}

const BLOCK: Record<Exclude<Item, "changes">, ComponentType> = {
	environment: Environment,
	workspace: Workspace,
	openIn: OpenIn,
	scripts: Scripts,
	branch: BranchBlock,
	git: GitActions,
	repositories: Repositories,
	servers: Servers,
	sideThreads: SideThreads,
	swarm: SwarmSection,
	lineage: Lineage,
	usage: UsageLimits,
	context: ContextWindow,
	load: MachineLoad,
};

/** Neighbors of one group share a section; every other block is a section of its own. */
const GROUP: Partial<Record<Item, string>> = {
	environment: "workspace",
	workspace: "workspace",
	openIn: "workspace",
	scripts: "workspace",
	branch: "vcs",
	git: "vcs",
};

const LABEL = {
	environment: "itemEnvironment",
	workspace: "itemWorkspace",
	openIn: "itemOpenIn",
	scripts: "itemScripts",
	branch: "itemBranch",
	git: "itemGit",
	changes: "itemChanges",
	repositories: "itemRepositories",
	servers: "itemServers",
	sideThreads: "itemSideThreads",
	swarm: "itemSwarm",
	lineage: "itemLineage",
	usage: "itemUsage",
	context: "itemContext",
	load: "itemLoad",
} as const satisfies Record<Item, string>;

type DragSession = {
	readonly item: Item;
	readonly pointerId: number;
	readonly startY: number;
	readonly dragIdx: number;
	readonly shown: readonly (keyof typeof BLOCK)[];
	readonly rects: ReadonlyMap<Item, DOMRect>;
	readonly stepDown: number;
	readonly stepUp: number;
	readonly active: boolean;
	targetSlot: number;
	dy: number;
};

function Blocks() {
	const { t } = useMessages(messages);
	const prefs = usePrefs();
	const [menuOpen, setMenuOpen] = useState(false);
	const [dragView, setDragView] = useState<{
		readonly item: Item;
		readonly dragIdx: number;
		readonly targetSlot: number;
		readonly dy: number;
		readonly stepDown: number;
		readonly stepUp: number;
	}>();
	const blockRefs = useRef<Map<Item, HTMLDivElement>>(new Map());
	const dragRef = useRef<DragSession | undefined>(undefined);
	const rafRef = useRef<number | undefined>(undefined);
	const prevUserSelectRef = useRef<string | undefined>(undefined);

	useEffect(() => {
		const onToggle = () => setMenuOpen((now) => !now);
		window.addEventListener("overview:toggle-items", onToggle);
		return () => window.removeEventListener("overview:toggle-items", onToggle);
	}, []);

	const order = orderOf(prefs);
	const shown = order.filter(
		(item) => isShown(prefs, item) || (item === "git" && isShown(prefs, "changes")),
	) as (keyof typeof BLOCK)[];

	const stopDrag = useCallback((commit: boolean) => {
		if (rafRef.current !== undefined) {
			cancelAnimationFrame(rafRef.current);
			rafRef.current = undefined;
		}
		const session = dragRef.current;
		dragRef.current = undefined;
		if (prevUserSelectRef.current !== undefined) {
			document.body.style.userSelect = prevUserSelectRef.current;
			prevUserSelectRef.current = undefined;
		}
		setDragView(undefined);
		if (!commit || !session || !session.active || session.targetSlot === session.dragIdx) return;

		const latestOrder = orderOf(prefs);
		const withoutDragged = session.shown.filter((each) => each !== session.item);
		const nextShown = [...withoutDragged];
		nextShown.splice(session.targetSlot, 0, session.item);
		const visibleSet = new Set<Item>(session.shown);
		let k = 0;
		const nextOrder = latestOrder.map((each) => (visibleSet.has(each) ? nextShown[k++]! : each));
		setPrefs({ order: nextOrder });
	}, [prefs]);

	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape" && dragRef.current) {
				event.preventDefault();
				stopDrag(false);
			}
		};
		window.addEventListener("keydown", onKey);
		return () => {
			window.removeEventListener("keydown", onKey);
			if (dragRef.current) stopDrag(false);
		};
	}, [stopDrag]);

	const sections: (keyof typeof BLOCK)[][] = [];
	for (const item of shown) {
		const last = sections.at(-1);
		if (last !== undefined && GROUP[item] !== undefined && GROUP[last[0]!] === GROUP[item]) last.push(item);
		else sections.push([item]);
	}
	const move = (item: Item, to: number) => setPrefs({ order: moved(order, item, to) });

	const onGripPointerDown = (item: keyof typeof BLOCK, event: PointerEvent<HTMLButtonElement>) => {
		if (event.button !== 0) return;
		const dragIdx = shown.indexOf(item);
		if (dragIdx === -1) return;
		const rects = new Map<Item, DOMRect>();
		for (const each of shown) {
			const el = blockRefs.current.get(each);
			if (el) rects.set(each, el.getBoundingClientRect());
		}
		const dragRect = rects.get(item);
		if (!dragRect) return;
		const prevRect = dragIdx > 0 ? rects.get(shown[dragIdx - 1]!) : undefined;
		const nextRect = dragIdx + 1 < shown.length ? rects.get(shown[dragIdx + 1]!) : undefined;
		const stepDown = nextRect ? nextRect.top - dragRect.top : dragRect.height + 8;
		const stepUp = prevRect ? dragRect.bottom - prevRect.bottom : dragRect.height + 8;
		event.preventDefault();
		event.currentTarget.setPointerCapture(event.pointerId);
		dragRef.current = {
			item,
			pointerId: event.pointerId,
			startY: event.clientY,
			dragIdx,
			shown: [...shown],
			rects,
			stepDown,
			stepUp,
			active: false,
			targetSlot: dragIdx,
			dy: 0,
		};
	};

	const onGripPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
		const session = dragRef.current;
		if (!session || event.pointerId !== session.pointerId) return;
		const dy = event.clientY - session.startY;
		if (!session.active) {
			if (Math.abs(dy) < 4) return;
			dragRef.current = { ...session, active: true, dy };
			prevUserSelectRef.current = document.body.style.userSelect;
			document.body.style.userSelect = "none";
		} else {
			session.dy = dy;
		}
		const active = dragRef.current!;
		const withoutDragged = active.shown.filter((each) => each !== active.item);
		let slot = 0;
		for (const each of withoutDragged) {
			const r = active.rects.get(each);
			if (r && event.clientY > r.top + r.height / 2) slot++;
		}
		active.targetSlot = slot;
		if (rafRef.current === undefined) {
			rafRef.current = requestAnimationFrame(() => {
				rafRef.current = undefined;
				const current = dragRef.current;
				if (!current || !current.active) return;
				setDragView({
					item: current.item,
					dragIdx: current.dragIdx,
					targetSlot: current.targetSlot,
					dy: current.dy,
					stepDown: current.stepDown,
					stepUp: current.stepUp,
				});
			});
		}
	};

	const onGripPointerEnd = (event: PointerEvent<HTMLButtonElement>, commit: boolean) => {
		const session = dragRef.current;
		if (!session || event.pointerId !== session.pointerId) return;
		const el = event.currentTarget;
		const pointerId = event.pointerId;
		stopDrag(commit);
		if (el.hasPointerCapture(pointerId)) {
			el.releasePointerCapture(pointerId);
		}
	};

	const transformOf = (item: keyof typeof BLOCK): string | undefined => {
		if (!dragView) return undefined;
		if (item === dragView.item) return `translate3d(0, ${dragView.dy}px, 0) scale(1.015)`;
		const idx = shown.indexOf(item);
		if (idx === -1) return undefined;
		if (dragView.targetSlot > dragView.dragIdx && idx > dragView.dragIdx && idx <= dragView.targetSlot) {
			return `translate3d(0, -${dragView.stepDown}px, 0)`;
		}
		if (dragView.targetSlot < dragView.dragIdx && idx >= dragView.targetSlot && idx < dragView.dragIdx) {
			return `translate3d(0, ${dragView.stepUp}px, 0)`;
		}
		return undefined;
	};

	const block = (item: keyof typeof BLOCK): ReactNode => {
		const Block = BLOCK[item];
		const isDragged = dragView?.item === item;
		const transform = transformOf(item);
		return (
			<div
				className={styles.block}
				data-dragging={isDragged ? "" : undefined}
				data-overview-block={item}
				key={item}
				ref={(el) => {
					if (el) blockRefs.current.set(item, el);
					else blockRefs.current.delete(item);
				}}
				style={transform ? { transform } : undefined}
			>
				<button
					aria-label={t("move", t(LABEL[item]))}
					className={styles.grip}
					onKeyDown={(event) => {
						if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
						event.preventDefault();
						const at = shown.indexOf(item) + (event.key === "ArrowUp" ? -1 : 1);
						const other = shown[at];
						if (other !== undefined) move(item, order.indexOf(other));
					}}
					onLostPointerCapture={(event) => onGripPointerEnd(event, false)}
					onPointerCancel={(event) => onGripPointerEnd(event, false)}
					onPointerDown={(event) => onGripPointerDown(item, event)}
					onPointerMove={onGripPointerMove}
					onPointerUp={(event) => onGripPointerEnd(event, true)}
					type="button"
				>
					⠿
				</button>
				{item === "git" ? (
					<>
						{isShown(prefs, "git") ? <Block /> : null}
						{isShown(prefs, "changes") ? <Changes /> : null}
					</>
				) : (
					<Block />
				)}
			</div>
		);
	};
	return (
		<div className={styles.blocks} data-dragging={dragView ? "" : undefined}>
			{sections.map((section) => (
				<section className={styles.section} key={section[0]}>
					{section.map(block)}
				</section>
			))}
			{shown.length === 0 ? (
				<section className={styles.section}>
					<Row onPress={() => setMenuOpen(true)}>{t("choose")}</Row>
				</section>
			) : null}
			{menuOpen ? <ItemsMenu onClose={() => setMenuOpen(false)} /> : null}
		</div>
	);
}

function ItemsMenu({ onClose }: { readonly onClose: () => void }) {
	const { t } = useMessages(messages);
	const prefs = usePrefs();
	useEffect(() => {
		const close = (event: Event) => {
			if (
				event instanceof KeyboardEvent
					? event.key !== "Escape"
					: (event.target as Element).closest("[data-overview-items], [data-overview-configure]")
			)
				return;
			onClose();
		};
		document.addEventListener("pointerdown", close);
		document.addEventListener("keydown", close);
		return () => {
			document.removeEventListener("pointerdown", close);
			document.removeEventListener("keydown", close);
		};
	}, [onClose]);
	return (
		<div className={styles.items} data-overview-items="">
			<div className={styles.menuTitle}>{t("show")}</div>
			{ITEMS.map((item) => (
				<MenuItem
					checked={isShown(prefs, item)}
					key={item}
					onPress={() => setPrefs({ shown: { ...prefs.shown, [item]: !isShown(prefs, item) } })}
				>
					{t(LABEL[item])}
				</MenuItem>
			))}
			<MenuItem onPress={resetPrefs}>{t("reset")}</MenuItem>
		</div>
	);
}
