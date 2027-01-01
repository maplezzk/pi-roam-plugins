import { Button, Heading, IconButton, type IconButtonProps, Sidebar, Stack, Tooltip } from "@earendil-works/elanor-react";
import {
	ArchivedPlace,
	type Context,
	type Host,
	type KindName,
	Locate,
	MyMarks,
	NOT_ASKED,
	type Watchable,
	withTicks,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { CodingApp, Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ActionRow,
	AddIcon,
	AddThing,
	DockToRightIcon,
	ErrorLine,
	homePath,
	InboxIcon,
	Menu,
	MoreHorizIcon,
	PiMark,
	Recommended,
	RowList,
	RowSheet,
	SettingsIcon,
	useAction,
	useHost,
	useKindIcon,
	useLinkHref,
	useLinks,
	useMessages,
	useMessageText,
	useNames,
	useNarrowViewport,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import type { CodingRailSection, RailFootModel, RailModel } from "@earendil-works/pi-roam/v1/web/coding";
import {
	type ComponentType,
	type DragEvent as ReactDragEvent,
	type ReactNode,
	type RefObject,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { messages } from "./messages.ts";
import styles from "./rail.module.css";

const SESSIONS_KEY = "zzk.swarm-theme.fold.sessions";
const PINNED_KEY = "zzk.swarm-theme.fold.pinned";
const SEARCH_PART = "pi.coding.search";
const PINNED_PART = "pi.coding.pinned-section";
const PLACES_PART = "pi.coding.places";
const ARCHIVE_PART = "pi.coding.archive-section";
const SOFT_UI_INBOX_PART = "kittipos.soft-ui.inbox";
const PIN_MARK = "pi.coding.pinned";
const DRAG_MIME = "application/x-zzk-rail-session";
const ORDER_KEYS: Readonly<Record<SectionKind, string>> = {
	pinned: "zzk.swarm-theme.order.pinned",
	sessions: "zzk.swarm-theme.order.sessions",
	archive: "zzk.swarm-theme.order.archive",
};
const ITEM_SELECTOR: Readonly<Record<SectionKind, string>> = {
	pinned: "[data-coding-pinned-item]",
	sessions: '[data-coding-item][data-coding-item-of="session"]',
	archive: "[data-coding-archived-row]",
};

type SectionKind = "pinned" | "sessions" | "archive";
type DropPosition = "before" | "after";
type DraggedRow = {
	readonly id: WorkspaceId;
	readonly from: SectionKind;
	readonly isSession: boolean;
	readonly isCurrent: boolean;
	readonly el: HTMLElement;
};
type DropIndicator = {
	readonly zone: SectionKind;
	readonly rowEl: HTMLElement | undefined;
	readonly position: DropPosition | undefined;
};

function readOrder(zone: SectionKind): string[] {
	try {
		const raw = window.localStorage.getItem(ORDER_KEYS[zone]);
		if (!raw) return [];
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
	} catch {
		return [];
	}
}

function writeOrder(zone: SectionKind, ids: readonly string[]): void {
	try {
		if (ids.length === 0) window.localStorage.removeItem(ORDER_KEYS[zone]);
		else window.localStorage.setItem(ORDER_KEYS[zone], JSON.stringify(ids));
	} catch {
		// Ignore storage quota or private browsing errors.
	}
}

function rowIdOf(el: Element, zone: SectionKind): WorkspaceId | null {
	if (zone === "pinned") return el.getAttribute("data-coding-pinned-item") as WorkspaceId | null;
	if (zone === "sessions") return el.getAttribute("data-coding-item") as WorkspaceId | null;
	return el.getAttribute("data-coding-archived-row") as WorkspaceId | null;
}

function setElementOrder(el: HTMLElement, next: string): void {
	if (el.style.order !== next) el.style.order = next;
}

function applyListOrder(listEl: Element, zone: SectionKind, saved: readonly string[]): void {
	const children = [...listEl.children];
	if (saved.length === 0) {
		for (const child of children) {
			if (child instanceof HTMLElement && child.style.order !== "") child.style.order = "";
		}
		return;
	}
	const rank = new Map<string, number>();
	for (let i = 0; i < saved.length; i += 1) rank.set(saved[i]!, i);
	for (let i = 0; i < children.length; i += 1) {
		const child = children[i]!;
		if (!(child instanceof HTMLElement)) continue;
		const id = rowIdOf(child, zone);
		if (id !== null) {
			const idx = rank.get(id);
			setElementOrder(child, String(idx !== undefined ? idx + 1 : -1000 + i));
			continue;
		}
		if (zone === "sessions" && child.getAttribute("data-coding-item-of") === "place") {
			setElementOrder(child, String(-10000 + i));
			continue;
		}
		setElementOrder(child, "999999");
	}
}

function applyZoneOrder(sectionEl: HTMLElement | null, zone: SectionKind): void {
	if (sectionEl === null) return;
	const saved = readOrder(zone);
	const lists = new Set<Element>();
	for (const row of sectionEl.querySelectorAll(ITEM_SELECTOR[zone])) {
		if (row.parentElement !== null) lists.add(row.parentElement);
	}
	for (const listEl of lists) applyListOrder(listEl, zone, saved);
}

function visualOrderedIds(listEl: Element, zone: SectionKind): string[] {
	const items: { id: string; top: number; domIndex: number }[] = [];
	const children = [...listEl.children];
	for (let i = 0; i < children.length; i += 1) {
		const child = children[i]!;
		if (!child.matches(ITEM_SELECTOR[zone])) continue;
		const id = rowIdOf(child, zone);
		if (!id) continue;
		items.push({ id, top: child.getBoundingClientRect().top, domIndex: i });
	}
	items.sort((a, b) => a.top - b.top || a.domIndex - b.domIndex);
	return items.map((item) => item.id);
}

function saveReordered(
	listEl: Element,
	zone: SectionKind,
	draggedId: WorkspaceId,
	targetId: WorkspaceId | undefined,
	position: DropPosition | undefined,
): void {
	const ids = visualOrderedIds(listEl, zone).filter((id) => id !== draggedId);
	if (targetId === undefined || position === undefined) {
		ids.unshift(draggedId);
	} else {
		const idx = ids.indexOf(targetId);
		if (idx === -1) ids.push(draggedId);
		else ids.splice(position === "before" ? idx : idx + 1, 0, draggedId);
	}
	const visibleSet = new Set(ids);
	const prev = readOrder(zone);
	writeOrder(zone, [...ids, ...prev.filter((id) => !visibleSet.has(id))]);
}

function prependToOrderIfCustom(zone: SectionKind, id: WorkspaceId): void {
	const prev = readOrder(zone);
	if (prev.length === 0) return;
	writeOrder(zone, [id, ...prev.filter((each) => each !== id)]);
}

function useSectionOrder(ref: RefObject<HTMLElement | null>, zone: SectionKind): void {
	useEffect(() => {
		const el = ref.current;
		if (el === null) return;
		const apply = () => applyZoneOrder(el, zone);
		apply();
		const observer = new MutationObserver(apply);
		observer.observe(el, { childList: true, subtree: true });
		return () => observer.disconnect();
	}, [ref, zone]);
}

async function readFirst<T>(source: Watchable<T>, ctx: Context): Promise<T> {
	const watch = await source.watch(ctx);
	try {
		return watch.value;
	} finally {
		await watch.stop();
	}
}

async function setPinned(host: Host, session: WorkspaceId, pinned: boolean, ctx: Context): Promise<void> {
	const marks = await host.get(MyMarks, {}, ctx);
	try {
		await marks.set({ workspace: session, row: session, mark: PIN_MARK, value: pinned }, ctx);
	} finally {
		marks.release();
	}
}

async function resolveParent(
	host: Host,
	session: WorkspaceId,
	from: SectionKind,
	root: WorkspaceId,
	ctx: Context,
): Promise<WorkspaceId> {
	if (from === "archive") {
		const ref = await host.get(ArchivedPlace, { workspace: session }, ctx);
		try {
			return await readFirst(ref.parent, ctx);
		} finally {
			ref.release();
		}
	}
	const ref = await host.get(Locate, { workspace: session, ...NOT_ASKED }, ctx);
	try {
		const answer = await readFirst(ref.located, ctx);
		if (answer.kind === "ready" && "path" in answer && answer.path.length >= 2) {
			return answer.path[answer.path.length - 2]!.workspace;
		}
		return root;
	} finally {
		ref.release();
	}
}

async function setArchived(
	host: Host,
	parent: WorkspaceId,
	workspace: WorkspaceId,
	archived: boolean,
	ctx: Context,
): Promise<void> {
	const ws = await host.get(Workspace, { workspace: parent }, ctx);
	try {
		const move = withTicks(ws, "move");
		if (!move) throw new Error("No move permission for this workspace.");
		await move.archiveWorkspace({ workspace, archived }, ctx);
	} finally {
		ws.release();
	}
}

function readDraggedRow(target: EventTarget | null): DraggedRow | undefined {
	if (!(target instanceof Element)) return undefined;
	const pinnedEl = target.closest<HTMLElement>("[data-coding-pinned-item]");
	if (pinnedEl !== null) {
		const id = pinnedEl.getAttribute("data-coding-pinned-item") as WorkspaceId | null;
		if (!id) return undefined;
		return {
			id,
			from: "pinned",
			isSession: true,
			isCurrent: pinnedEl.querySelector('[aria-current="page"], [data-active]') !== null,
			el: pinnedEl,
		};
	}
	const sessionEl = target.closest<HTMLElement>('[data-coding-item][data-coding-item-of="session"]');
	if (sessionEl !== null) {
		const id = sessionEl.getAttribute("data-coding-item") as WorkspaceId | null;
		if (!id) return undefined;
		return {
			id,
			from: "sessions",
			isSession: true,
			isCurrent: sessionEl.querySelector('[aria-current="page"], [data-active]') !== null,
			el: sessionEl,
		};
	}
	const archivedEl = target.closest<HTMLElement>("[data-coding-archived-row]");
	if (archivedEl !== null) {
		const id = archivedEl.getAttribute("data-coding-archived-row") as WorkspaceId | null;
		if (!id) return undefined;
		const nameEl = archivedEl.querySelector("[data-coding-archived-name]");
		const textWrap = nameEl?.parentElement;
		const isSession = textWrap !== null && textWrap !== undefined && textWrap.previousElementSibling === null;
		return {
			id,
			from: "archive",
			isSession,
			isCurrent: false,
			el: archivedEl,
		};
	}
	return undefined;
}

function canDropOn(dragged: DraggedRow, target: SectionKind): boolean {
	if (target === "pinned" && !dragged.isSession) return false;
	return true;
}

function findRowInZone(target: EventTarget | null, zone: SectionKind): HTMLElement | undefined {
	if (!(target instanceof Element)) return undefined;
	return target.closest<HTMLElement>(ITEM_SELECTOR[zone]) ?? undefined;
}

function clearRowIndicator(el: HTMLElement | undefined): void {
	if (el === undefined) return;
	el.removeAttribute("data-st-drop-before");
	el.removeAttribute("data-st-drop-after");
}

function useArchivedDraggable(ref: RefObject<HTMLElement | null>): void {
	useEffect(() => {
		const el = ref.current;
		if (el === null) return;
		const mark = () => {
			for (const row of el.querySelectorAll<HTMLElement>("[data-coding-archived-row]")) {
				if (row.getAttribute("draggable") !== "true") row.setAttribute("draggable", "true");
			}
		};
		mark();
		const observer = new MutationObserver(mark);
		observer.observe(el, { childList: true, subtree: true });
		return () => observer.disconnect();
	}, [ref]);
}

type Inbox = NonNullable<RailFootModel["inbox"]>;
type RailThings = RailFootModel["things"]["shown"];
type LevelFacts = Extract<ReturnType<RailModel["source"]["useFacts"]>, { readonly kind: "ready" }>["value"];

type NewEntry =
	| {
			readonly kind: "kind";
			readonly name: KindName;
			readonly title: string;
			readonly Icon: ComponentType;
	  }
	| { readonly kind: "any"; readonly title: string };

/** Lightweight cross-part channel: RailFootView publishes Inbox (and RailView signals mount) without a shared parent. */
class Shared<T> {
	#value: T | undefined;
	readonly #readers = new Set<() => void>();

	readonly read = (): T | undefined => this.#value;

	readonly say = (value: T | undefined): void => {
		this.#value = value;
		for (const changed of this.#readers) changed();
	};

	readonly watch = (changed: () => void): (() => void) => {
		this.#readers.add(changed);
		return () => this.#readers.delete(changed);
	};
}

const SharedInbox = new Shared<Inbox>();
const SharedRailMounted = new Shared<boolean>();

function useShare<T>(shared: Shared<T>, value: T | undefined): void {
	useLayoutEffect(() => shared.say(value), [shared, value]);
	useLayoutEffect(() => () => shared.say(undefined), [shared]);
}

function useShared<T>(shared: Shared<T>): T | undefined {
	return useSyncExternalStore(shared.watch, shared.read);
}

/** Extract numeric waiting count from Pi Roam's localized inbox label; returns "99+" above 99, "" when non-numeric. */
function waitingCount({ waiting, label, tip }: Pick<Inbox, "waiting" | "label" | "tip">): string {
	if (!waiting) return "";
	const [raw = ""] = /\p{Nd}[\p{Nd}.,\s]*\+?/u.exec(label.replace(tip, "")) ?? [];
	const digits = raw.replaceAll(/\P{Nd}/gu, "");
	if (digits.length === 0) return "";
	if (digits.length > 2 || raw.endsWith("+")) return digits.length > 2 ? "99+" : `${digits}+`;
	return digits;
}

function readFold(key: string): boolean {
	try {
		return window.localStorage.getItem(key) === "1";
	} catch {
		return false;
	}
}

function writeFold(key: string, folded: boolean): void {
	try {
		if (folded) window.localStorage.setItem(key, "1");
		else window.localStorage.removeItem(key);
	} catch {
		// Ignore storage quota or private browsing errors.
	}
}

function useFoldState(key: string): readonly [boolean, () => void] {
	const [folded, setFolded] = useState(() => readFold(key));
	const toggle = useCallback(() => {
		setFolded((prev) => {
			const next = !prev;
			writeFold(key, next);
			return next;
		});
	}, [key]);
	return [folded, toggle];
}

/**
 * Element-scoped count for sections whose backing Selection/context is internal to pi.coding
 * (PinnedSessions and RailPins are not exported from @earendil-works/pi-roam/v1/web/coding).
 * Observes only the section container itself, performs zero DOM mutation, and cleans up on unmount.
 */
function useElementCount(ref: RefObject<HTMLElement | null>, selector: string): number {
	const [count, setCount] = useState(0);
	useEffect(() => {
		const el = ref.current;
		if (el === null) return;
		let frame = 0;
		const update = () => {
			frame = 0;
			const next = el.querySelectorAll(selector).length;
			setCount((prev) => (prev === next ? prev : next));
		};
		const schedule = () => {
			if (frame !== 0) return;
			frame = window.requestAnimationFrame(update);
		};
		update();
		const observer = new MutationObserver(schedule);
		observer.observe(el, { childList: true, subtree: true });
		return () => {
			observer.disconnect();
			if (frame !== 0) window.cancelAnimationFrame(frame);
		};
	}, [ref, selector]);
	return count;
}

/** Crisp 15px inline SVG icons (zero data: URLs). */
function PinIcon() {
	return (
		<svg
			aria-hidden="true"
			fill="none"
			stroke="currentColor"
			strokeLinecap="round"
			strokeLinejoin="round"
			strokeWidth="1.75"
			viewBox="0 0 24 24"
		>
			<path d="M12 17v5" />
			<path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
		</svg>
	);
}

function ChatIcon() {
	return (
		<svg
			aria-hidden="true"
			fill="none"
			stroke="currentColor"
			strokeLinecap="round"
			strokeLinejoin="round"
			strokeWidth="1.75"
			viewBox="0 0 24 24"
		>
			<path d="M21 15a2 2 0 0 1-2 2H8l-4 4V5a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2z" />
		</svg>
	);
}

function ChevronDownIcon() {
	return (
		<svg
			aria-hidden="true"
			fill="none"
			stroke="currentColor"
			strokeLinecap="round"
			strokeLinejoin="round"
			strokeWidth="1.9"
			viewBox="0 0 24 24"
		>
			<path d="m6 9 6 6 6-6" />
		</svg>
	);
}

/** Layers glyphs for the foot's things switch (1, 2, or 3 layers matching Pi Roam's native semantics). */
const THINGS_PATHS: Readonly<Record<RailThings, string>> = {
	none: "M480 -216L144 -480L480 -744L816 -480ZM480 -308L698.9 -480L480 -652L261.1 -480Z",
	content:
		"M480 -312L144 -576L480 -840L816 -576ZM480 -404L698.9 -576L480 -748L261.1 -576ZM480 -120L144 -384L202 -430L480 -211.6L758 -430L816 -384Z",
	all: "M480 -394L180 -630L480 -866L780 -630ZM480 -486L663.1 -630L480 -774L296.9 -630ZM480 -244L180 -480L238 -526L480 -335.6L722 -526L780 -480ZM480 -94L180 -330L238 -376L480 -185.6L722 -376L780 -330Z",
};

function ThingsLayersIcon({ shown }: { readonly shown: RailThings }) {
	return (
		<svg aria-hidden="true" fill="currentColor" focusable="false" height={20} viewBox="0 -960 960 960" width={20}>
			<path d={THINGS_PATHS[shown]} />
		</svg>
	);
}

const TURN = {
	none: { next: "content", label: "showContent" },
	content: { next: "all", label: "showAllThings" },
	all: { next: "none", label: "hideThings" },
} as const satisfies Record<RailThings, { readonly next: RailThings; readonly label: "showContent" | "showAllThings" | "hideThings" }>;

const OWN_NEW_WORDS: ReadonlyMap<KindName, "newSession" | "newProject"> = new Map([
	[SessionWorkspace.name, "newSession"],
	[Project.name, "newProject"],
]);

function entryKey(entry: NewEntry): string {
	return entry.kind === "kind" ? entry.name : "any";
}

function useNewEntries(root: LevelFacts | undefined): readonly NewEntry[] {
	const { t } = useMessages(messages);
	const places = useRegistry(Recommended);
	const names = useNames();
	const iconOf = useKindIcon();
	const kind = root?.kind;
	const makes = root?.makes;
	return useMemo(() => {
		const kinds: KindName[] = [];
		for (const entry of kind === undefined ? [] : (places?.get(kind) ?? [])) {
			if (entry.app === undefined || entry.app === CodingApp) {
				for (const { name } of entry.kinds) {
					if (makes?.includes(name) === true && !kinds.includes(name)) kinds.push(name);
				}
			}
		}
		const titleOf = (name: KindName) => {
			const own = OWN_NEW_WORDS.get(name);
			return own === undefined ? t("newKind", names.kind(name)) : t(own);
		};
		return [
			...kinds.map((name): NewEntry => ({ kind: "kind", name, title: titleOf(name), Icon: iconOf(name) })),
			{ kind: "any", title: t("newAny") },
		];
	}, [places, kind, makes, names, iconOf, t]);
}

function SwarmRailNew({ model }: { readonly model: RailModel }) {
	const { t } = useMessages(messages);
	const narrow = useNarrowViewport();
	const links = useLinks();
	const answer = model.source.useFacts(model.root);
	const rootFacts = answer.kind === "ready" ? answer.value : undefined;
	const [adding, setAdding] = useState<{ readonly start: KindName | undefined }>();
	const openStart = useCallback(
		(place: WorkspaceId) => {
			links.open({ kind: "workspace", workspace: place }, { kind: "app", app: CodingApp, piece: ["~new", place] });
		},
		[links],
	);
	const newSession = useMemo(
		() => new Map<KindName, (place: WorkspaceId) => void>([[SessionWorkspace.name, openStart]]),
		[openStart],
	);
	const entries = useNewEntries(rootFacts);
	if (!model.offersAny(rootFacts)) return null;
	const startsSession = rootFacts?.makes.includes(SessionWorkspace.name) === true;
	const press = () => (startsSession ? openStart(model.root) : setAdding({ start: undefined }));
	const choose = (entry: NewEntry) => {
		if (entry.kind === "kind" && entry.name === SessionWorkspace.name) openStart(model.root);
		else setAdding({ start: entry.kind === "kind" ? entry.name : undefined });
	};
	return (
		<div className={styles.newWrap}>
			<Button
				className={styles.newAction}
				data-coding-new=""
				hierarchy="tertiary"
				iconStart={<AddIcon />}
				onClick={press}
			>
				<span className={styles.rowLabel} data-coding-new-label="">
					{t("new")}
				</span>
			</Button>
			{narrow ? (
				<PhoneNewMore entries={entries} onChoose={choose} />
			) : (
				<DesktopNewMore entries={entries} onChoose={choose} />
			)}
			{adding === undefined ? null : (
				<AddThing
					instead={newSession}
					onAdded={() => setAdding(undefined)}
					onClose={() => setAdding(undefined)}
					opens
					start={adding.start === undefined ? undefined : { kind: adding.start }}
					workspace={model.root}
				/>
			)}
		</div>
	);
}

function DesktopNewMore({
	entries,
	onChoose,
}: {
	readonly entries: readonly NewEntry[];
	readonly onChoose: (entry: NewEntry) => void;
}) {
	const { t } = useMessages(messages);
	const toSheet = useRef(false);
	return (
		<Menu.Root>
			<Menu.Trigger
				render={
					<IconButton
						aria-label={t("newMore")}
						className={styles.newMore}
						data-coding-new-more=""
						density="compact"
						hierarchy="tertiary"
					/>
				}
			>
				<MoreHorizIcon />
			</Menu.Trigger>
			<Menu.Portal>
				<Menu.Positioner align="end" sideOffset={4}>
					<Menu.Popup
						data-coding-new-menu=""
						finalFocus={(closeType) => {
							const back = !toSheet.current && (closeType === "keyboard" || closeType === "");
							toSheet.current = false;
							return back;
						}}
					>
						{entries.map((entry) => (
							<Menu.Item
								closeOnClick
								data-coding-new-entry={entryKey(entry)}
								icon={entry.kind === "kind" ? <entry.Icon /> : <AddIcon />}
								key={entryKey(entry)}
								onClick={() => {
									toSheet.current = !(entry.kind === "kind" && entry.name === SessionWorkspace.name);
									onChoose(entry);
								}}
							>
								{entry.title}
							</Menu.Item>
						))}
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}

function PhoneNewMore({
	entries,
	onChoose,
}: {
	readonly entries: readonly NewEntry[];
	readonly onChoose: (entry: NewEntry) => void;
}) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	const asked = useRef<NewEntry | undefined>(undefined);
	const ended = () => {
		setOpen(false);
		const entry = asked.current;
		asked.current = undefined;
		if (entry !== undefined) onChoose(entry);
	};
	return (
		<>
			<IconButton
				aria-label={t("newMore")}
				className={styles.newMoreTouch}
				data-coding-new-more=""
				hierarchy="tertiary"
				onClick={() => setOpen(true)}
			>
				<MoreHorizIcon />
			</IconButton>
			{open ? (
				<RowSheet data={{ "data-coding-new-menu": "" }} Icon={AddIcon} line={null} onClose={ended} title={t("new")}>
					{({ close }) => (
						<RowList>
							{entries.map((entry) => (
								<ActionRow
									data={{ "data-coding-new-entry": entryKey(entry) }}
									Icon={entry.kind === "kind" ? entry.Icon : AddIcon}
									key={entryKey(entry)}
									label={entry.title}
									onChoose={() => {
										if (entry.kind === "kind" && entry.name === SessionWorkspace.name) onChoose(entry);
										else {
											asked.current = entry;
											close();
										}
									}}
									plain
								/>
							))}
						</RowList>
					)}
				</RowSheet>
			) : null}
		</>
	);
}

function SwarmInboxRow({ inbox }: { readonly inbox: Inbox | undefined }) {
	if (inbox === undefined) return null;
	const count = waitingCount(inbox);
	return (
		<button
			aria-current={inbox.pressed ? "page" : undefined}
			aria-label={inbox.label}
			aria-pressed={inbox.pressed}
			className={styles.inboxBtn}
			data-coding-inbox-entry=""
			onClick={inbox.toggle}
			type="button"
		>
			<span className={styles.iconBox}>
				<InboxIcon />
			</span>
			<span className={styles.rowLabel}>{inbox.tip}</span>
			{inbox.waiting ? (
				<span aria-hidden="true" className={styles.inboxBadge} data-coding-inbox-badge="">
					{count}
				</span>
			) : null}
		</button>
	);
}

function PinnedGroup({
	part,
	root,
	model,
	Section,
	isDropTarget,
}: {
	readonly part: string;
	readonly root: WorkspaceId;
	readonly model: RailModel;
	readonly Section: CodingRailSection["component"];
	readonly isDropTarget: boolean;
}) {
	const { t } = useMessages(messages);
	const [folded, toggle] = useFoldState(PINNED_KEY);
	const bodyRef = useRef<HTMLDivElement>(null);
	const count = useElementCount(bodyRef, "[data-coding-pinned-item]");
	useSectionOrder(bodyRef, "pinned");
	const label = t("pinned");
	return (
		<section
			className={styles.pinnedGroup}
			data-coding-section={part}
			data-st-drop-target={isDropTarget ? "" : undefined}
			data-st-drop-zone="pinned"
			data-st-pinned-collapsed={folded ? "" : undefined}
		>
			<button
				aria-expanded={!folded}
				aria-label={folded ? t("expandSection", label) : t("collapseSection", label)}
				className={styles.foldHeader}
				data-st-pinned-fold=""
				onClick={toggle}
				type="button"
			>
				<span className={styles.iconBox}>
					<PinIcon />
				</span>
				<span className={styles.rowLabel}>{label}</span>
				<span className={styles.count}>{count > 0 ? count : ""}</span>
				<span className={styles.chevronBox}>
					<ChevronDownIcon />
				</span>
			</button>
			<div className={styles.pinnedBody} data-st-collapsed={folded ? "" : undefined} ref={bodyRef}>
				<Section model={model} root={root} />
			</div>
		</section>
	);
}

function SessionsGroup({
	part,
	root,
	model,
	Section,
	isDropTarget,
}: {
	readonly part: string;
	readonly root: WorkspaceId;
	readonly model: RailModel;
	readonly Section: CodingRailSection["component"];
	readonly isDropTarget: boolean;
}) {
	const { t } = useMessages(messages);
	const [folded, toggle] = useFoldState(SESSIONS_KEY);
	const bodyRef = useRef<HTMLDivElement>(null);
	const count = useElementCount(bodyRef, '[data-coding-item-of="session"]');
	useSectionOrder(bodyRef, "sessions");
	const label = t("sessions");
	return (
		<section
			className={styles.sessionsGroup}
			data-coding-section={part}
			data-st-drop-target={isDropTarget ? "" : undefined}
			data-st-drop-zone="sessions"
			data-st-sessions-collapsed={folded ? "" : undefined}
		>
			<button
				aria-expanded={!folded}
				aria-label={folded ? t("expandSection", label) : t("collapseSection", label)}
				className={styles.foldHeader}
				data-st-sessions-fold=""
				onClick={toggle}
				type="button"
			>
				<span className={styles.iconBox}>
					<ChatIcon />
				</span>
				<span className={styles.rowLabel}>{label}</span>
				<span className={styles.count}>{count > 0 ? count : ""}</span>
				<span className={styles.chevronBox}>
					<ChevronDownIcon />
				</span>
			</button>
			<div className={styles.sessionsBody} data-st-collapsed={folded ? "" : undefined} ref={bodyRef}>
				<Section model={model} root={root} />
			</div>
		</section>
	);
}

/** Replacement `RailView`: single unified grid, native Inbox in top cluster, foldable Pinned/Sessions, drag-and-drop state transitions. */
export function SwarmRailView({ model }: { readonly model: RailModel }) {
	const { t } = useMessages(messages);
	const text = useMessageText();
	const host = useHost();
	const links = useLinks();
	const action = useAction();
	const inbox = useShared(SharedInbox);
	useShare(SharedRailMounted, true);
	const { root, sections } = model;
	const archiveRef = useRef<HTMLElement>(null);
	useArchivedDraggable(archiveRef);
	useSectionOrder(archiveRef, "archive");
	const railRef = useRef<HTMLElement>(null);
	const dragRef = useRef<DraggedRow | undefined>(undefined);
	const indicatorRef = useRef<DropIndicator | undefined>(undefined);
	const [dropTarget, setDropTarget] = useState<SectionKind>();

	const setRowIndicator = useCallback((next: DropIndicator | undefined) => {
		const prev = indicatorRef.current;
		if (prev?.rowEl !== next?.rowEl || prev?.position !== next?.position) {
			clearRowIndicator(prev?.rowEl);
			if (next?.rowEl !== undefined && next.position !== undefined) {
				next.rowEl.setAttribute(next.position === "before" ? "data-st-drop-before" : "data-st-drop-after", "");
			}
		}
		indicatorRef.current = next;
	}, []);

	const clearDrag = useCallback(() => {
		dragRef.current?.el.removeAttribute("data-st-dragging");
		dragRef.current = undefined;
		setRowIndicator(undefined);
		setDropTarget(undefined);
	}, [setRowIndicator]);

	const onDragStart = useCallback(
		(event: ReactDragEvent<HTMLElement>) => {
			const dragged = readDraggedRow(event.target);
			if (dragged === undefined) return;
			dragRef.current?.el.removeAttribute("data-st-dragging");
			setRowIndicator(undefined);
			dragRef.current = dragged;
			dragged.el.setAttribute("data-st-dragging", "");
			event.dataTransfer.setData(DRAG_MIME, JSON.stringify({ id: dragged.id, from: dragged.from }));
			if (dragged.from === "archive") {
				const name = dragged.el.querySelector("[data-coding-archived-name]")?.textContent ?? "";
				event.dataTransfer.setData("text/plain", name);
				event.dataTransfer.effectAllowed = "move";
			} else {
				event.dataTransfer.effectAllowed = "copyMove";
			}
		},
		[setRowIndicator],
	);

	const onDragOver = useCallback(
		(event: ReactDragEvent<HTMLElement>) => {
			const dragged = dragRef.current;
			if (dragged === undefined) return;
			const zoneEl = (event.target as Element | null)?.closest<HTMLElement>("[data-st-drop-zone]");
			const zone = zoneEl?.getAttribute("data-st-drop-zone") as SectionKind | null;
			if (zone === null || zone === undefined || !canDropOn(dragged, zone)) {
				setRowIndicator(undefined);
				setDropTarget(undefined);
				return;
			}
			const rowEl = findRowInZone(event.target, zone);
			if (rowEl !== undefined) {
				const rowId = rowIdOf(rowEl, zone);
				if (dragged.from === zone && rowEl.parentElement !== dragged.el.parentElement) {
					setRowIndicator(undefined);
					setDropTarget(undefined);
					return;
				}
				if (rowId === dragged.id) {
					setRowIndicator(undefined);
					setDropTarget(undefined);
					return;
				}
				event.preventDefault();
				event.dataTransfer.dropEffect = event.dataTransfer.effectAllowed.includes("move") ? "move" : "copy";
				const rect = rowEl.getBoundingClientRect();
				const position: DropPosition = event.clientY < rect.top + rect.height / 2 ? "before" : "after";
				setRowIndicator({ zone, rowEl, position });
				setDropTarget(dragged.from === zone ? undefined : (prev) => (prev === zone ? prev : zone));
				return;
			}
			event.preventDefault();
			event.dataTransfer.dropEffect = event.dataTransfer.effectAllowed.includes("move") ? "move" : "copy";
			setRowIndicator({ zone, rowEl: undefined, position: undefined });
			setDropTarget((prev) => (prev === zone ? prev : zone));
		},
		[setRowIndicator],
	);

	const onDragLeave = useCallback(
		(event: ReactDragEvent<HTMLElement>) => {
			if (dragRef.current === undefined) return;
			const zoneEl = (event.target as Element | null)?.closest<HTMLElement>("[data-st-drop-zone]");
			if (zoneEl === null || zoneEl === undefined) return;
			const related = event.relatedTarget as Node | null;
			if (related !== null && zoneEl.contains(related)) return;
			const zone = zoneEl.getAttribute("data-st-drop-zone") as SectionKind | null;
			if (indicatorRef.current?.zone === zone) setRowIndicator(undefined);
			if (zone !== null) setDropTarget((prev) => (prev === zone ? undefined : prev));
		},
		[setRowIndicator],
	);

	const onDrop = useCallback(
		(event: ReactDragEvent<HTMLElement>) => {
			const dragged = dragRef.current;
			if (dragged === undefined) return;
			const zoneEl = (event.target as Element | null)?.closest<HTMLElement>("[data-st-drop-zone]");
			const target = zoneEl?.getAttribute("data-st-drop-zone") as SectionKind | null;
			const indicator = indicatorRef.current;
			const rowEl = findRowInZone(event.target, target ?? "sessions") ?? (indicator?.zone === target ? indicator.rowEl : undefined);
			let position = indicator?.zone === target ? indicator.position : undefined;
			if (rowEl !== undefined && position === undefined) {
				const rect = rowEl.getBoundingClientRect();
				position = event.clientY < rect.top + rect.height / 2 ? "before" : "after";
			}
			clearDrag();
			if (target === null || target === undefined || !canDropOn(dragged, target)) return;
			event.preventDefault();

			// Same section: reorder locally with CSS `order` persisted in localStorage.
			if (dragged.from === target) {
				const listEl = dragged.el.parentElement;
				if (listEl === null) return;
				if (rowEl !== undefined) {
					if (rowEl.parentElement !== listEl) return;
					const targetId = rowIdOf(rowEl, target);
					if (targetId === null || targetId === dragged.id) return;
					saveReordered(listEl, target, dragged.id, targetId, position ?? "before");
				} else {
					saveReordered(listEl, target, dragged.id, undefined, undefined);
				}
				applyZoneOrder(zoneEl, target);
				return;
			}

			// Cross-section move: record desired position in target section before mutating server state.
			if (rowEl !== undefined && rowEl.parentElement !== null) {
				const targetId = rowIdOf(rowEl, target);
				if (targetId !== null) {
					saveReordered(rowEl.parentElement, target, dragged.id, targetId, position ?? "before");
				}
			} else {
				prependToOrderIfCustom(target, dragged.id);
			}

			void action.run(async (ctx) => {
				if (target === "pinned") {
					if (dragged.from === "archive") {
						const parent = await resolveParent(host, dragged.id, "archive", root, ctx);
						await setArchived(host, parent, dragged.id, false, ctx);
					}
					await setPinned(host, dragged.id, true, ctx);
					return;
				}
				if (target === "sessions") {
					if (dragged.from === "archive") {
						const parent = await resolveParent(host, dragged.id, "archive", root, ctx);
						await setArchived(host, parent, dragged.id, false, ctx);
						if (dragged.isSession) await setPinned(host, dragged.id, false, ctx);
					} else {
						await setPinned(host, dragged.id, false, ctx);
					}
					return;
				}
				const parent = await resolveParent(host, dragged.id, dragged.from, root, ctx);
				if (dragged.isCurrent) links.replace({ kind: "workspace", workspace: parent });
				await setArchived(host, parent, dragged.id, true, ctx);
			});
		},
		[action, clearDrag, host, links, root],
	);

	const headerBefore: ReactNode[] = [];
	const headerAfter: ReactNode[] = [];
	const body: ReactNode[] = [];

	for (const { part, slot, order, title, component: Section } of sections) {
		if (slot === "header") {
			// Skip Soft UI's duplicate Inbox row only when our own RailFootView supplies SharedInbox.
			if (part === SOFT_UI_INBOX_PART && inbox !== undefined) continue;
			const node = <Section key={part} model={model} root={root} />;
			if (part === SEARCH_PART || order <= 2) headerBefore.push(node);
			else headerAfter.push(node);
			continue;
		}
		if (part === PINNED_PART) {
			body.push(
				<PinnedGroup
					isDropTarget={dropTarget === "pinned"}
					key={part}
					model={model}
					part={part}
					root={root}
					Section={Section}
				/>,
			);
			continue;
		}
		if (part === PLACES_PART) {
			body.push(
				<SessionsGroup
					isDropTarget={dropTarget === "sessions"}
					key={part}
					model={model}
					part={part}
					root={root}
					Section={Section}
				/>,
			);
			continue;
		}
		if (part === ARCHIVE_PART) {
			body.push(
				<section
					className={styles.archiveSection}
					data-coding-section={part}
					data-st-drop-target={dropTarget === "archive" ? "" : undefined}
					data-st-drop-zone="archive"
					key={part}
					ref={archiveRef}
				>
					<Section model={model} root={root} />
				</section>,
			);
			continue;
		}
		body.push(
			<section className={styles.section} data-coding-section={part} key={part}>
				{title === undefined ? null : (
					<Heading className={styles.sectionTitle} level={3} size={6}>
						{text(title)}
					</Heading>
				)}
				<Section model={model} root={root} />
			</section>,
		);
	}

	return (
		<nav
			aria-label={t("rail")}
			className={styles.rail}
			data-coding-rail={root}
			onDragEnd={clearDrag}
			onDragLeave={onDragLeave}
			onDragOver={onDragOver}
			onDragStart={onDragStart}
			onDrop={onDrop}
			ref={railRef}
		>
			<div className={styles.topGroup} data-coding-rail-actions="">
				<SwarmRailNew model={model} />
				{headerBefore}
				<SwarmInboxRow inbox={inbox} />
				{headerAfter}
			</div>
			<ErrorLine text={action.error} />
			<div className={styles.bodyGroup} data-coding-browse="">
				{body}
			</div>
		</nav>
	);
}

function FootIconButton({
	label,
	tip = label,
	side,
	children,
	...props
}: Omit<IconButtonProps, "children" | "density"> & {
	readonly label: string;
	readonly tip?: string;
	readonly side: "top" | "bottom" | "inline-end";
	readonly children: ReactNode;
}) {
	return (
		<Tooltip.Root>
			<Tooltip.Trigger render={<IconButton aria-label={label} density="compact" {...props} />}>
				{children}
			</Tooltip.Trigger>
			<Tooltip.Portal>
				<Tooltip.Positioner side={side}>
					<Tooltip.Popup data-coding-tip="">{tip}</Tooltip.Popup>
				</Tooltip.Positioner>
			</Tooltip.Portal>
		</Tooltip.Root>
	);
}

function CollapseButton({ collapsed }: { readonly collapsed: boolean }) {
	const { t } = useMessages(messages);
	return (
		<Sidebar.Trigger
			aria-expanded={!collapsed}
			aria-label={t(collapsed ? "expandRail" : "collapseRail")}
			// Omit Elanor's default aria-pressed so disclosure announces aria-expanded cleanly.
			aria-pressed={undefined}
			className={styles.collapse}
			data-coding-rail-collapse=""
		>
			<DockToRightIcon aria-hidden="true" />
		</Sidebar.Trigger>
	);
}

/**
 * Replacement `RailFootView`: bridges `model.inbox` up to `SwarmRailView` via `SharedInbox`.
 * Keeps Inbox in the compact rail (where the rail list is hidden) and falls back to the expanded foot
 * if another plugin replaces `RailView`.
 */
export function SwarmRailFootView({ model }: { readonly model: RailFootModel }) {
	const { t } = useMessages(messages);
	const href = useLinkHref();
	const { frame, settings, inbox, things } = model;
	useShare(SharedInbox, inbox);
	const railMounted = useShared(SharedRailMounted) === true;

	const compact = frame.kind === "sidebar" && frame.collapsed;
	const side = compact ? "inline-end" : "top";
	const showExpandedInbox = !compact && !railMounted;

	const inboxButton =
		inbox === undefined ? null : (
			<FootIconButton
				aria-current={inbox.pressed ? "page" : undefined}
				aria-pressed={inbox.pressed}
				data-coding-inbox-entry=""
				label={inbox.label}
				onClick={inbox.toggle}
				side={side}
				tip={inbox.tip}
			>
				<span className={styles.inboxGlyph}>
					<InboxIcon />
					{inbox.waiting ? <span aria-hidden="true" className={styles.inboxDot} data-coding-inbox-badge="" /> : null}
				</span>
			</FootIconButton>
		);

	const gear =
		settings === undefined ? null : (
			<FootIconButton
				aria-pressed={settings.pressed}
				data-coding-pi-settings={settings.pressed ? "on" : "off"}
				label={t("settings")}
				onClick={settings.toggle}
				side={side}
			>
				<SettingsIcon />
			</FootIconButton>
		);

	const mark = (
		<Tooltip.Root>
			<Tooltip.Trigger
				render={<a aria-label={t("home")} className={styles.footMark} data-coding-pi-mark="" href={href(homePath([]))} />}
			>
				<PiMark size={20} />
			</Tooltip.Trigger>
			<Tooltip.Portal>
				<Tooltip.Positioner side={side}>
					<Tooltip.Popup data-coding-tip="">{t("home")}</Tooltip.Popup>
				</Tooltip.Positioner>
			</Tooltip.Portal>
		</Tooltip.Root>
	);

	const footClass = compact
		? `${styles.foot} ${styles.footCompact}`
		: frame.kind === "drawer"
			? `${styles.foot} ${styles.footDrawer}`
			: `${styles.foot} ${styles.footExpanded}`;

	// Keep CollapseButton in the exact same JSX slot across collapsed/expanded so React preserves focus.
	return (
		<Stack align="center" className={footClass} data-coding-rail-foot="" direction={compact ? "column" : "row"} gap="small">
			{compact ? null : mark}
			{compact ? inboxButton : null}
			{compact ? gear : null}
			{frame.kind === "sidebar" ? <CollapseButton collapsed={compact} /> : null}
			{compact ? mark : null}
			{showExpandedInbox ? inboxButton : null}
			{compact ? null : (
				<FootIconButton
					data-coding-things-switch={things.shown}
					label={t(TURN[things.shown].label)}
					onClick={() => things.show(TURN[things.shown].next)}
					side="top"
				>
					<ThingsLayersIcon shown={things.shown} />
				</FootIconButton>
			)}
			{compact ? null : gear}
		</Stack>
	);
}
