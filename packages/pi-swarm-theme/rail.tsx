import { Button, Heading, IconButton, type IconButtonProps, Sidebar, Stack, Tooltip } from "@earendil-works/elanor-react";
import type { KindName, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp, Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ActionRow,
	AddIcon,
	AddThing,
	DockToRightIcon,
	homePath,
	InboxIcon,
	Menu,
	MoreHorizIcon,
	PiMark,
	Recommended,
	RowList,
	RowSheet,
	SettingsIcon,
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
}: {
	readonly part: string;
	readonly root: WorkspaceId;
	readonly model: RailModel;
	readonly Section: CodingRailSection["component"];
}) {
	const { t } = useMessages(messages);
	const [folded, toggle] = useFoldState(PINNED_KEY);
	const bodyRef = useRef<HTMLDivElement>(null);
	const count = useElementCount(bodyRef, "[data-coding-pinned-item]");
	const label = t("pinned");
	return (
		<section
			className={styles.pinnedGroup}
			data-coding-section={part}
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
}: {
	readonly part: string;
	readonly root: WorkspaceId;
	readonly model: RailModel;
	readonly Section: CodingRailSection["component"];
}) {
	const { t } = useMessages(messages);
	const [folded, toggle] = useFoldState(SESSIONS_KEY);
	const bodyRef = useRef<HTMLDivElement>(null);
	const count = useElementCount(bodyRef, '[data-coding-item-of="session"]');
	const label = t("sessions");
	return (
		<section
			className={styles.sessionsGroup}
			data-coding-section={part}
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

/** Replacement `RailView`: single unified grid, native Inbox in top cluster, foldable Pinned/Sessions, zero DOM hacks. */
export function SwarmRailView({ model }: { readonly model: RailModel }) {
	const { t } = useMessages(messages);
	const text = useMessageText();
	const inbox = useShared(SharedInbox);
	useShare(SharedRailMounted, true);
	const { root, sections } = model;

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
			body.push(<PinnedGroup key={part} model={model} part={part} root={root} Section={Section} />);
			continue;
		}
		if (part === PLACES_PART) {
			body.push(<SessionsGroup key={part} model={model} part={part} root={root} Section={Section} />);
			continue;
		}
		if (part === ARCHIVE_PART) {
			body.push(
				<section className={styles.archiveSection} data-coding-section={part} key={part}>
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
		<nav aria-label={t("rail")} className={styles.rail} data-coding-rail={root}>
			<div className={styles.topGroup} data-coding-rail-actions="">
				<SwarmRailNew model={model} />
				{headerBefore}
				<SwarmInboxRow inbox={inbox} />
				{headerAfter}
			</div>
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
