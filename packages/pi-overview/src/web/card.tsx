// The card: what it holds for its conversation or its start screen, then the blocks in the person's order, with the menu
// that shows and hides them.

import {
	closestCenter,
	DndContext,
	type DragEndEvent,
	KeyboardSensor,
	PointerSensor,
	useSensor,
	useSensors,
} from "@dnd-kit/core";
import {
	arrayMove,
	SortableContext,
	sortableKeyboardCoordinates,
	useSortable,
	verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { Context, FolderPath, SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { LocationChoice, LocationChoiceOrNull } from "@earendil-works/pi-roam/v1/sessions";
import { ErrorLine, type Held, NotAvailable, useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { useConversationLocation, useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	type ComponentType,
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
import { type Card, CardContext, type Of, useLoaded, useSearchQuery } from "./context.ts";
import { BranchBlock, Changes, GitActions, Repositories } from "./git.tsx";
import styles from "./overview.module.css";
import { ITEMS, type Item, isShown, orderOf, resetPrefs, setPrefs, usePrefs } from "./prefs.ts";
import { ContextWindow, Lineage, MachineLoad, Servers, UsageLimits } from "./session.tsx";
import { SwarmSection } from "./swarm.tsx";
import { SideThreads } from "./threads.tsx";
import { TriggerSummary } from "./triggers.tsx";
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
	triggers: TriggerSummary,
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
	triggers: "itemTriggers",
	context: "itemContext",
	load: "itemLoad",
} as const satisfies Record<Item, string>;

type SectionGroup = {
	readonly id: keyof typeof BLOCK;
	readonly items: readonly (keyof typeof BLOCK)[];
};

function SortableSection({
	section,
	prefs,
}: {
	readonly section: SectionGroup;
	readonly prefs: ReturnType<typeof usePrefs>;
}) {
	const { t } = useMessages(messages);
	const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
		id: section.id,
	});
	const style = {
		transform: CSS.Translate.toString(transform),
		transition,
	};
	const firstLabel = t(LABEL[section.id]);
	return (
		<section
			className={styles.section}
			data-dragging={isDragging ? "" : undefined}
			data-overview-section={section.id}
			ref={setNodeRef}
			style={style}
		>
			<button
				aria-label={t("move", firstLabel)}
				className={styles.grip}
				ref={setActivatorNodeRef}
				type="button"
				{...attributes}
				{...listeners}
			>
				⠿
			</button>
			{section.items.map((item) => {
				const Block = BLOCK[item];
				return (
					<div className={styles.block} data-overview-block={item} key={item}>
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
			})}
		</section>
	);
}

function Blocks() {
	const { t } = useMessages(messages);
	const prefs = usePrefs();
	const query = useSearchQuery();
	const [menuOpen, setMenuOpen] = useState(false);

	useEffect(() => {
		const onToggle = () => setMenuOpen((now) => !now);
		window.addEventListener("overview:toggle-items", onToggle);
		return () => window.removeEventListener("overview:toggle-items", onToggle);
	}, []);

	const sensors = useSensors(
		useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
		useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
	);

	const order = orderOf(prefs);
	const shown = order.filter(
		(item) => isShown(prefs, item) || (item === "git" && isShown(prefs, "changes")),
	) as (keyof typeof BLOCK)[];

	const sections: SectionGroup[] = [];
	for (const item of shown) {
		const last = sections.at(-1);
		if (last !== undefined && GROUP[item] !== undefined && GROUP[last.id] === GROUP[item]) {
			(last.items as (keyof typeof BLOCK)[]).push(item);
		} else {
			sections.push({ id: item, items: [item] });
		}
	}

	const onDragEnd = (event: DragEndEvent) => {
		const { active, over } = event;
		if (!over || active.id === over.id) return;
		const oldIndex = sections.findIndex((s) => s.id === active.id);
		const newIndex = sections.findIndex((s) => s.id === over.id);
		if (oldIndex === -1 || newIndex === -1) return;
		const nextShown = arrayMove(sections, oldIndex, newIndex).flatMap((s) => s.items);
		const visibleSet = new Set<Item>(shown);
		let k = 0;
		const nextOrder = order.map((each) => (visibleSet.has(each) ? nextShown[k++]! : each));
		setPrefs({ order: nextOrder });
	};

	return (
		<DndContext collisionDetection={closestCenter} onDragEnd={onDragEnd} sensors={sensors}>
			<SortableContext items={sections.map((s) => s.id)} strategy={verticalListSortingStrategy}>
				<div className={styles.blocks} data-searching={query === "" ? undefined : ""}>
					{sections.map((section) => (
						<SortableSection key={section.id} prefs={prefs} section={section} />
					))}
					{query === "" ? null : (
						<p className={styles.searchEmpty} data-overview-search-empty="">
							{t("overviewSearchEmpty")}
						</p>
					)}
					{shown.length === 0 ? (
						<section className={styles.section}>
							<Row onPress={() => setMenuOpen(true)}>{t("choose")}</Row>
						</section>
					) : null}
					{menuOpen ? <ItemsMenu onClose={() => setMenuOpen(false)} /> : null}
				</div>
			</SortableContext>
		</DndContext>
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
