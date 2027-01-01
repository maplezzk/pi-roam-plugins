// The title bar's three buttons (the overview, the terminal drawer, the right panel) and the card itself, an overlay
// inside the transcript at its top end, which moves nothing in the chat. Over a wide transcript it stays open; over a
// narrow one it opens on the toggle and closes on a press outside. A start screen has the overlay too (`start.tsx`).

import { IconButton } from "@earendil-works/elanor-react";
import {
	CloseSmallIcon,
	type Command,
	createPortal,
	DockToRightIcon,
	SearchIcon,
	SettingsIcon,
	useCommand,
	useCommandKeys,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { TitleBarItem } from "@earendil-works/pi-roam/v1/web/chrome";
import { type SideCommandsProps, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import {
	type PointerEvent as ReactPointerEvent,
	type ReactNode,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { messages } from "../messages.ts";
import { overviewPlugin } from "../plugin.ts";
import { OverviewCard } from "./card.tsx";
import { SearchContext } from "./context.ts";
import { DrawerIcon, PanelIcon } from "./icons.tsx";
import styles from "./overview.module.css";
import { type Part, tell, useArea } from "./panels.ts";
import { setPrefs, usePrefs } from "./prefs.ts";

export const ToggleOverview: Command = {
	id: overviewPlugin.id("toggle"),
	title: messages.message("toggle"),
	icon: DockToRightIcon,
};

export const ToggleDrawer: Command = {
	id: overviewPlugin.id("toggle-drawer"),
	title: messages.message("toggleDrawer"),
	icon: DrawerIcon,
	keys: ["mod+j"],
};

export const TogglePanel: Command = {
	id: overviewPlugin.id("toggle-panel"),
	title: messages.message("togglePanel"),
	icon: PanelIcon,
	keys: ["mod+alt+b"],
};

export const OpenSurface: Command = {
	id: overviewPlugin.id("open-surface"),
	title: messages.message("openSurface"),
	icon: PanelIcon,
};

/** A transcript this wide keeps the card docked beside it instead of overlapping content. */
const WIDE = 900;
const DOCK_WIDTH_PX = 304;
const DOCK_MIN_PX = 240;
const DOCK_GUTTER_PX = 24; // 14px right margin clearing the far-right scrollbar + 10px gap before chat content.
const DOCK_WIDTH_KEY = "firstpick.overview.dock-width";

function clampDockWidth(px: number): number {
	const max = Math.min(640, Math.floor((typeof window === "undefined" ? 1440 : window.innerWidth) * 0.55));
	return Math.round(Math.max(DOCK_MIN_PX, Math.min(max, px)));
}

function readDockWidth(): number {
	try {
		const raw = Number(window.localStorage.getItem(DOCK_WIDTH_KEY));
		return Number.isFinite(raw) && raw > 0 ? clampDockWidth(raw) : DOCK_WIDTH_PX;
	} catch {
		return DOCK_WIDTH_PX;
	}
}

function writeDockWidth(px: number): void {
	try {
		window.localStorage.setItem(DOCK_WIDTH_KEY, String(px));
	} catch {
		// Ignore storage errors (private mode / quota).
	}
}

/** The conversation's transcript in view, found again as it loads and as panes come and go. */
const transcriptOf = (marker: Element, conversation: string) =>
	[
		...(marker.parentElement?.querySelectorAll<HTMLElement>(`[data-transcript="${CSS.escape(conversation)}"]`) ?? []),
	].find((each) => each.getClientRects().length > 0);

export function Floating({ session, conversation }: SideCommandsProps<undefined>) {
	const place = useCallback(
		(marker: Element) => {
			const over = transcriptOf(marker, conversation);
			const container = over?.parentElement ?? over;
			return over && container && { over, wide: container.clientWidth >= WIDE };
		},
		[conversation],
	);
	return (
		<>
			<PartButtons session={session} />
			<Overlay place={place}>
				<OverviewCard conversation={conversation} session={session} />
			</Overlay>
		</>
	);
}

/** What the card lies over, and whether it is wide enough to keep it open there. */
type Placed = { readonly over: HTMLElement; readonly wide: boolean };

/** The card's button, its command and the card itself, over what `place` finds from where this renders. */
export function Overlay({
	place,
	corner = false,
	children,
}: {
	readonly place: (marker: Element) => Placed | undefined;
	/** The view has no part in the title bar: the button stands in its corner, the card below it. */
	readonly corner?: boolean;
	readonly children: ReactNode;
}) {
	const { t } = useMessages(messages);
	const { inline } = usePrefs();
	const [popped, setPopped] = useState(false);
	const [dockWidth, setDockWidth] = useState<number>(() =>
		typeof window === "undefined" ? DOCK_WIDTH_PX : readDockWidth(),
	);
	const [resizing, setResizing] = useState(false);
	const [cardHeight, setCardHeight] = useState(0);
	const [searchOpen, setSearchOpen] = useState(false);
	const [searchQuery, setSearchQuery] = useState("");
	const searchInputRef = useRef<HTMLInputElement>(null);
	const cardRef = useRef<HTMLElement>(null);
	const marker = useRef<HTMLTemplateElement>(null);
	const [over, setOver] = useState<HTMLElement>();
	const [wide, setWide] = useState(false);
	const [tabBar, setTabBar] = useState<HTMLElement>();
	useEffect(() => {
		const look = () => {
			const placed = marker.current === null ? undefined : place(marker.current);
			const nextOver = placed?.over;
			const nextWide = placed?.wide === true;
			const nextHost =
				nextOver === undefined ? undefined : nextWide && !corner ? (nextOver.parentElement ?? nextOver) : nextOver;
			const nextTabBar =
				nextWide && !corner
					? (nextHost?.closest("[data-pane-group]")?.querySelector<HTMLElement>(":scope > [data-pane-tabs]") ??
						undefined)
					: undefined;
			setOver(nextOver);
			setWide(nextWide);
			setTabBar(nextTabBar);
		};
		look();
		const timer = setInterval(look, 300);
		window.addEventListener("resize", look);
		return () => {
			clearInterval(timer);
			window.removeEventListener("resize", look);
		};
	}, [place, corner]);
	useEffect(() => {
		const onResize = () => setDockWidth((now) => clampDockWidth(now));
		window.addEventListener("resize", onResize);
		return () => window.removeEventListener("resize", onResize);
	}, []);
	const open = wide ? inline : popped;
	const docked = open && wide && !corner;
	const canDock = wide && !corner;
	const pinnedInTab = canDock && tabBar !== undefined;
	const host = over === undefined ? undefined : canDock ? (over.parentElement ?? over) : over;
	// Drive inner scroller/dock reservation via --ov-dock-width (never host.paddingInlineEnd),
	// so the transcript's vertical scrollbar stays on the far right edge right of the Overview card.
	useEffect(() => {
		if (host === undefined) return;
		const beforePosition = host.style.position;
		host.style.position = "relative";
		if (docked) host.style.setProperty("--ov-dock-width", `${dockWidth}px`);
		else host.style.removeProperty("--ov-dock-width");
		return () => {
			host.style.position = beforePosition;
			host.style.removeProperty("--ov-dock-width");
		};
	}, [host, docked, dockWidth]);
	// Track the card's rendered height so the left-edge resize handle spans strictly along the card border.
	useEffect(() => {
		const el = cardRef.current;
		if (!docked || el === null) {
			setCardHeight(0);
			return;
		}
		const measure = () => setCardHeight(el.offsetHeight);
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(el);
		return () => ro.disconnect();
	}, [docked]);
	const startResize = useCallback(
		(event: ReactPointerEvent<HTMLDivElement>) => {
			if (event.button !== 0) return;
			event.preventDefault();
			const handle = event.currentTarget;
			handle.setPointerCapture(event.pointerId);
			const startX = event.clientX;
			const startW = dockWidth;
			const prevCursor = document.body.style.cursor;
			const prevSelect = document.body.style.userSelect;
			document.body.style.cursor = "col-resize";
			document.body.style.userSelect = "none";
			setResizing(true);
			let latest = startW;
			const onMove = (move: PointerEvent) => {
				latest = clampDockWidth(startW + (startX - move.clientX));
				setDockWidth(latest);
			};
			const finish = () => {
				handle.removeEventListener("pointermove", onMove);
				handle.removeEventListener("pointerup", finish);
				handle.removeEventListener("pointercancel", finish);
				document.body.style.cursor = prevCursor;
				document.body.style.userSelect = prevSelect;
				setResizing(false);
				writeDockWidth(latest);
			};
			handle.addEventListener("pointermove", onMove);
			handle.addEventListener("pointerup", finish);
			handle.addEventListener("pointercancel", finish);
		},
		[dockWidth],
	);
	const resetDockWidth = useCallback(() => {
		const next = clampDockWidth(DOCK_WIDTH_PX);
		setDockWidth(next);
		writeDockWidth(next);
	}, []);
	const toggle = () => (wide ? setPrefs({ inline: !inline }) : setPopped((now) => !now));
	useCommand(ToggleOverview, toggle);
	useEffect(() => {
		if (wide || !popped) return;
		const close = (event: Event) => {
			const target = event.target as Element;
			if (
				event instanceof KeyboardEvent
					? event.key !== "Escape"
					: target.closest("[data-overview-float], [data-overview-toggle], [data-overview-menu]")
			)
				return;
			setPopped(false);
		};
		document.addEventListener("pointerdown", close);
		document.addEventListener("keydown", close);
		return () => {
			document.removeEventListener("pointerdown", close);
			document.removeEventListener("keydown", close);
		};
	}, [wide, popped]);
	const button = (
		<IconButton
			aria-label={t("toggle")}
			aria-pressed={open}
			className={styles.toggle}
			data-overview-toggle=""
			onClick={toggle}
			title={t("toggle")}
		>
			<DockToRightIcon />
		</IconButton>
	);
	const openItemsMenu = () => {
		window.dispatchEvent(new CustomEvent("overview:toggle-items"));
	};
	const toggleSearch = () => {
		if (searchOpen && searchQuery === "") {
			setSearchOpen(false);
			return;
		}
		setSearchOpen(true);
		requestAnimationFrame(() => searchInputRef.current?.focus());
	};
	const showSearchBar = searchOpen || searchQuery !== "";
	return (
		<>
			<template ref={marker} />
			{corner ? (
				over && createPortal(<div className={styles.corner}>{button}</div>, over)
			) : pinnedInTab ? (
				createPortal(<div className={styles.tabPin}>{button}</div>, tabBar)
			) : canDock && host !== undefined ? (
				createPortal(<div className={styles.dockPin}>{button}</div>, host)
			) : (
				<TitleBarItem id={overviewPlugin.id("toggle")}>{button}</TitleBarItem>
			)}
			{open && host !== undefined
				? createPortal(
						<aside
							aria-label={t("title")}
							className={styles.float}
							data-below={corner ? "" : undefined}
							data-overview-float={docked ? "docked" : wide ? "inline" : "popover"}
							data-overview-pin={docked ? (pinnedInTab ? "tab" : "body") : undefined}
							ref={cardRef}
							style={docked ? { inlineSize: `${dockWidth - DOCK_GUTTER_PX}px` } : undefined}
						>
							<div className={styles.dockHeaderWrap}>
								<div className={styles.dockHead}>
									<span className={styles.dockTitle}>{t("title")}</span>
									<div className={styles.dockActions}>
										<IconButton
											aria-label={t("overviewSearchToggle")}
											aria-pressed={showSearchBar}
											data-overview-search-toggle=""
											density="compact"
											onClick={toggleSearch}
											title={t("overviewSearchToggle")}
										>
											<SearchIcon />
										</IconButton>
										<IconButton
											aria-label={t("configureItems")}
											data-overview-configure=""
											density="compact"
											onClick={openItemsMenu}
											title={t("configureItems")}
										>
											<SettingsIcon />
										</IconButton>
									</div>
								</div>
								{showSearchBar ? (
									<div className={styles.overviewSearch} data-overview-search="">
										<span aria-hidden="true" className={styles.overviewSearchIcon}>
											<SearchIcon />
										</span>
										<input
											aria-label={t("overviewSearchPlaceholder")}
											className={styles.overviewSearchInput}
											data-overview-search-input=""
											onChange={(event) => setSearchQuery(event.target.value)}
											onKeyDown={(event) => {
												if (event.key === "Escape") {
													event.preventDefault();
													event.stopPropagation();
													if (searchQuery !== "") {
														setSearchQuery("");
													} else {
														setSearchOpen(false);
													}
												}
											}}
											placeholder={t("overviewSearchPlaceholder")}
											ref={searchInputRef}
											type="search"
											value={searchQuery}
										/>
										{searchQuery === "" ? null : (
											<button
												aria-label={t("overviewSearchClear")}
												className={styles.threadSearchClear}
												data-overview-search-clear=""
												onClick={() => {
													setSearchQuery("");
													searchInputRef.current?.focus();
												}}
												title={t("overviewSearchClear")}
												type="button"
											>
												<CloseSmallIcon />
											</button>
										)}
									</div>
								) : null}
							</div>
							<SearchContext value={searchQuery}>{children}</SearchContext>
						</aside>,
						host,
					)
				: null}
			{docked && host !== undefined && cardHeight > 28
				? createPortal(
						<div
							aria-hidden="true"
							className={styles.cardResize}
							data-overview-pin={pinnedInTab ? "tab" : "body"}
							data-overview-resize=""
							data-resizing={resizing ? "" : undefined}
							onDoubleClick={resetDockWidth}
							onPointerDown={startResize}
							style={{
								insetInlineEnd: `${dockWidth - 15}px`,
								blockSize: `${cardHeight - 24}px`,
							}}
							title="Drag to resize · Double-click to reset"
						/>,
						host,
					)
				: null}
		</>
	);
}

/** The drawer's and the panel's buttons and commands, where the session's area is a pane grid (not on a phone). */
function PartButtons({ session }: Pick<SideCommandsProps<undefined>, "session">) {
	const side = useSessionSide();
	const key = side?.area;
	const controls = useArea(key)?.controls;
	useLayoutEffect(() => {
		if (key === undefined) return;
		tell(key, { session });
		return () => tell(key, { session: undefined });
	}, [key, session]);
	useCommand(ToggleDrawer, controls && (() => controls.toggle("drawer")));
	useCommand(TogglePanel, controls && (() => controls.toggle("panel")));
	useCommand(OpenSurface, controls && (() => controls.openLauncher()));
	if (controls === undefined) return null;
	const button = (part: Part, command: Command, icon: ReactNode) => (
		<TitleBarItem id={command.id}>
			<PartButton command={command} on={controls.shown[part]} onPress={() => controls.toggle(part)}>
				{icon}
			</PartButton>
		</TitleBarItem>
	);
	return (
		<>
			{button("drawer", ToggleDrawer, <DrawerIcon />)}
			{button("panel", TogglePanel, <PanelIcon />)}
		</>
	);
}

function PartButton({
	command,
	on,
	onPress,
	children,
}: {
	readonly command: Command;
	readonly on: boolean;
	readonly onPress: () => void;
	readonly children: ReactNode;
}) {
	const { t } = useMessages(messages);
	const keys = useCommandKeys(command);
	const name = t(command === ToggleDrawer ? "toggleDrawer" : "togglePanel");
	return (
		<IconButton
			aria-label={name}
			aria-pressed={on}
			className={styles.toggle}
			data-overview-part={command === ToggleDrawer ? "drawer" : "panel"}
			onClick={onPress}
			title={keys === null ? name : `${name} (${keys})`}
		>
			{children}
		</IconButton>
	);
}
