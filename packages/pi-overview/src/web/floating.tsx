// The title bar's three buttons (the overview, the terminal drawer, the right panel) and the card itself, an overlay
// inside the transcript at its top end, which moves nothing in the chat. Over a wide transcript it stays open; over a
// narrow one it opens on the toggle and closes on a press outside. A start screen has the overlay too (`start.tsx`).

import { IconButton } from "@earendil-works/elanor-react";
import {
	type Command,
	createPortal,
	DockToRightIcon,
	SettingsIcon,
	useCommand,
	useCommandKeys,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { TitleBarItem } from "@earendil-works/pi-roam/v1/web/chrome";
import { type SideCommandsProps, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { type PointerEvent as ReactPointerEvent, type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { messages } from "../messages.ts";
import { overviewPlugin } from "../plugin.ts";
import { OverviewCard } from "./card.tsx";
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
const DOCK_DEFAULT_PX = 312; // 19.5rem
const DOCK_MIN_PX = 240;
const DOCK_WIDTH_KEY = "firstpick.overview.dock-width";

function clampDockWidth(px: number): number {
	const max = Math.min(640, Math.floor((typeof window === "undefined" ? 1440 : window.innerWidth) * 0.55));
	return Math.round(Math.max(DOCK_MIN_PX, Math.min(max, px)));
}

function readDockWidth(): number {
	try {
		const raw = Number(window.localStorage.getItem(DOCK_WIDTH_KEY));
		return Number.isFinite(raw) && raw > 0 ? clampDockWidth(raw) : DOCK_DEFAULT_PX;
	} catch {
		return DOCK_DEFAULT_PX;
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
			<Overlay place={place}>
				<OverviewCard conversation={conversation} session={session} />
			</Overlay>
			<PartButtons session={session} />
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
	const [dockWidth, setDockWidth] = useState<number>(() => (typeof window === "undefined" ? DOCK_DEFAULT_PX : readDockWidth()));
	const [resizing, setResizing] = useState(false);
	const marker = useRef<HTMLTemplateElement>(null);
	const [over, setOver] = useState<HTMLElement>();
	const [wide, setWide] = useState(false);
	useEffect(() => {
		const look = () => {
			const placed = marker.current === null ? undefined : place(marker.current);
			setOver(placed?.over);
			setWide(placed?.wide === true);
		};
		look();
		const timer = setInterval(look, 300);
		window.addEventListener("resize", look);
		return () => {
			clearInterval(timer);
			window.removeEventListener("resize", look);
		};
	}, [place]);
	useEffect(() => {
		const onResize = () => setDockWidth((now) => clampDockWidth(now));
		window.addEventListener("resize", onResize);
		return () => window.removeEventListener("resize", onResize);
	}, []);
	const open = wide ? inline : popped;
	const docked = open && wide && !corner;
	const canDock = wide && !corner;
	const host = over === undefined ? undefined : canDock ? (over.parentElement ?? over) : over;
	// Reserve room on the container wrapping both transcript and composer when docked so nothing is covered.
	useEffect(() => {
		if (host === undefined) return;
		const beforePosition = host.style.position;
		const beforePadding = host.style.paddingInlineEnd;
		const beforeBoxSizing = host.style.boxSizing;
		host.style.position = "relative";
		if (docked) {
			host.style.boxSizing = "border-box";
			host.style.paddingInlineEnd = `${dockWidth}px`;
		}
		return () => {
			host.style.position = beforePosition;
			host.style.paddingInlineEnd = beforePadding;
			host.style.boxSizing = beforeBoxSizing;
		};
	}, [host, docked, dockWidth]);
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
				// Docked panel sits on the right edge: dragging left increases width.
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
		const next = clampDockWidth(DOCK_DEFAULT_PX);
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
	return (
		<>
			<template ref={marker} />
			{corner ? (
				over && createPortal(<div className={styles.corner}>{button}</div>, over)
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
							style={docked ? { inlineSize: `${Math.max(220, dockWidth - 18)}px` } : undefined}
						>
							<div className={styles.dockHead}>
								<div className={styles.dockHeadLeft}>
									<IconButton
										aria-label={t("hideOverview")}
										data-overview-collapse=""
										density="compact"
										onClick={() => (wide ? setPrefs({ inline: false }) : setPopped(false))}
										title={t("hideOverview")}
									>
										<DockToRightIcon />
									</IconButton>
									<span className={styles.dockTitle}>{t("title")}</span>
								</div>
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
							{children}
						</aside>,
						host,
					)
				: null}
			{docked && host !== undefined
				? createPortal(
						<div
							aria-hidden="true"
							className={styles.dockResize}
							data-overview-resize=""
							data-resizing={resizing ? "" : undefined}
							onDoubleClick={resetDockWidth}
							onPointerDown={startResize}
							style={{ insetInlineEnd: `${dockWidth - 4}px` }}
						/>,
						host,
					)
				: null}
			{!open && canDock && host !== undefined
				? createPortal(
						<button
							aria-label={t("showOverview")}
							className={styles.dockTab}
							data-overview-expand=""
							onClick={() => setPrefs({ inline: true })}
							title={t("showOverview")}
							type="button"
						>
							<DockToRightIcon />
						</button>,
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
