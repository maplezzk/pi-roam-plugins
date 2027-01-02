// Cross-pane SVG fork tether: visually links the hovered/active side thread in Overview & right side pane
// back to its exact triggering answer in the left main chat, with one-click scroll-to-source when off-screen.
import type { EntryId, SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { createPortal, useAction, useComponent, useHeld, useMessages, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { TranscriptEntryLink, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Thread, Threads } from "./contract.ts";
import styles from "./fork-tether.module.css";
import { messages } from "./messages.ts";
import { ActiveThread } from "./own.web.ts";
import { formatAnchorTime } from "./whiteboard-desk.tsx";

const READ = ["threads"] as const;
const MAX_SCROLL_STEPS = 42;

type Point = { readonly x: number; readonly y: number };

type TetherGeometry = {
	readonly primaryPath: string;
	readonly bridgePath?: string;
	readonly dashed: boolean;
	readonly leftDot: Point;
	readonly midDot?: Point;
	readonly rightDot: Point;
	readonly offscreen?: {
		readonly dir: "up" | "down";
		readonly left: number;
		readonly top: number;
	};
};

function findMainTranscript(): HTMLElement | null {
	const all = document.querySelectorAll<HTMLElement>("[data-transcript]");
	for (const el of all) {
		if (!el.closest("[data-threads-thread]") && !el.closest("[data-whiteboard-desk]")) {
			const r = el.getBoundingClientRect();
			if (r.width >= 160 && r.height >= 120) return el;
		}
	}
	return null;
}

function findScrollContainer(root: HTMLElement | null): HTMLElement | null {
	if (!root) return null;
	if (root.scrollHeight > root.clientHeight + 40) return root;
	for (const el of root.querySelectorAll<HTMLElement>("*")) {
		const s = getComputedStyle(el);
		if ((s.overflowY === "auto" || s.overflowY === "scroll") && el.scrollHeight > el.clientHeight + 40) {
			return el;
		}
	}
	let p = root.parentElement;
	while (p) {
		const s = getComputedStyle(p);
		if ((s.overflowY === "auto" || s.overflowY === "scroll") && p.scrollHeight > p.clientHeight + 40) {
			return p;
		}
		p = p.parentElement;
	}
	return null;
}

function findMainSourceElement(conversation: ConversationKey, answer: number): HTMLElement | null {
	for (const el of document.querySelectorAll<HTMLElement>("[data-threads-inline-card]")) {
		if (el.getAttribute("data-threads-inline-card") === conversation && !el.closest("[data-threads-thread]")) {
			return el;
		}
	}
	const want = String(answer);
	for (const el of document.querySelectorAll<HTMLElement>("[data-threads-answer]")) {
		if (el.getAttribute("data-threads-answer") === want && !el.closest("[data-threads-thread]")) {
			return el;
		}
	}
	return null;
}

function isRectVisibleInScrollParent(el: HTMLElement): DOMRect | null {
	const r = el.getBoundingClientRect();
	if (r.width <= 0 || r.height <= 0) return null;
	const midY = r.top + r.height / 2;
	let p = el.parentElement;
	while (p && p !== document.body) {
		const s = getComputedStyle(p);
		if (/auto|scroll|hidden|clip/.test(s.overflowY)) {
			const pr = p.getBoundingClientRect();
			if (midY < pr.top + 2 || midY > pr.bottom - 2) return null;
		}
		p = p.parentElement;
	}
	return r;
}

function pulseHighlight(el: HTMLElement): void {
	const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
	try {
		if (reduced) {
			el.animate(
				[
					{ outline: "2px solid #2563eb", outlineOffset: "3px" },
					{ outline: "2px solid #2563eb", outlineOffset: "3px" },
				],
				{ duration: 2000 },
			);
		} else {
			el.animate(
				[
					{ boxShadow: "0 0 0 0 rgba(37, 99, 235, 0.38)", outline: "2px solid #2563eb", outlineOffset: "2px" },
					{ boxShadow: "0 0 0 8px rgba(37, 99, 235, 0)", outline: "2px solid rgba(37, 99, 235, 0.45)", outlineOffset: "4px" },
					{ boxShadow: "0 0 0 0 rgba(37, 99, 235, 0)", outline: "2px solid transparent", outlineOffset: "2px" },
				],
				{ duration: 1900, easing: "ease-out" },
			);
		}
	} catch {
		// Web Animations unsupported
	}
}

function visibleMainAnswerRange(): { readonly min: number; readonly max: number } | undefined {
	let min = Number.POSITIVE_INFINITY;
	let max = Number.NEGATIVE_INFINITY;
	for (const el of document.querySelectorAll<HTMLElement>("[data-threads-answer]")) {
		if (el.closest("[data-threads-thread]")) continue;
		const v = Number(el.getAttribute("data-threads-answer"));
		if (!Number.isFinite(v)) continue;
		if (v < min) min = v;
		if (v > max) max = v;
	}
	return min <= max ? { min, max } : undefined;
}

// Module-level cache of (session -> answer timestamp -> committed main EntryId) so native reveal is instant!
const entryIdCache = new Map<string, EntryId>();

function useForkEntryId(session: SessionId, answer: number | undefined): EntryId | undefined {
	const cacheKey = answer === undefined ? "" : `${session}:${answer}`;
	const [entryId, setEntryId] = useState<EntryId | undefined>(() => (cacheKey ? entryIdCache.get(cacheKey) : undefined));
	const needFetch = answer !== undefined && !entryIdCache.has(cacheKey);
	const hold = useHeld(Threads, needFetch ? { session } : undefined, READ);
	const readFn = hold.kind === "ready" ? hold.held.can.read?.anchorPreviews : undefined;
	const action = useAction(hold.kind === "ready" ? hold.held.can.read : undefined);
	const fetchedRef = useRef("");

	useEffect(() => {
		if (!cacheKey) {
			setEntryId(undefined);
			return;
		}
		const cached = entryIdCache.get(cacheKey);
		if (cached !== undefined) {
			setEntryId(cached);
			return;
		}
		if (!readFn || fetchedRef.current === cacheKey) return;
		fetchedRef.current = cacheKey;
		let cancelled = false;
		void action.overlap((ctx) => readFn({}, ctx)).then((res) => {
			if (cancelled || res.kind !== "done") return;
			for (const p of res.value.previews) {
				if (typeof p.entry === "number") entryIdCache.set(`${session}:${p.answer}`, p.entry as EntryId);
			}
			const found = entryIdCache.get(cacheKey);
			if (found !== undefined) setEntryId(found);
		});
		return () => {
			cancelled = true;
		};
	}, [cacheKey, readFn, action.overlap, session]);

	return entryId;
}

/** Schedules a gentle pulse on the revealed source element once Pi Roam's native reveal settles. */
function schedulePulseTarget(conversation: ConversationKey, answer: number): void {
	let attempts = 0;
	const poll = () => {
		attempts += 1;
		const el = findMainSourceElement(conversation, answer);
		if (el) {
			const r = el.getBoundingClientRect();
			if (r.top >= 0 && r.bottom <= window.innerHeight + 200) {
				pulseHighlight(el);
				return;
			}
		}
		if (attempts < 14) window.setTimeout(poll, 160);
	};
	window.setTimeout(poll, 260);
}

/** Native one-click jump to a thread's triggering main-chat answer (uses TranscriptEntryLink revealEntry, falls back to scroll). */
export function LocateForkLink({
	session,
	main,
	conversation,
	answer,
	className,
	dataAttr,
	style,
	title,
	children,
}: {
	readonly session: SessionId;
	readonly main: ConversationKey;
	readonly conversation: ConversationKey;
	readonly answer: number;
	readonly className: string;
	readonly dataAttr: Record<string, string>;
	readonly style?: React.CSSProperties;
	readonly title?: string;
	readonly children: (locating: boolean) => React.ReactNode;
}) {
	const hasLinkProvider = useComponent(TranscriptEntryLink) !== undefined;
	const entryId = useForkEntryId(session, answer);
	const [locating, setLocating] = useState(false);

	if (hasLinkProvider && entryId !== undefined) {
		return (
			<TranscriptEntryLink conversation={main} entry={entryId} session={session}>
				{(href) => (
					<a
						className={className}
						data-pi-roam-reactivate=""
						{...dataAttr}
						href={href}
						onClick={() => schedulePulseTarget(conversation, answer)}
						style={style}
						title={title}
					>
						{children(false)}
					</a>
				)}
			</TranscriptEntryLink>
		);
	}

	return (
		<button
			className={className}
			{...dataAttr}
			disabled={locating}
			onClick={() => {
				if (locating) return;
				setLocating(true);
				void scrollToForkAnswer(conversation, answer).finally(() => setLocating(false));
			}}
			style={style}
			title={title}
			type="button"
		>
			{children(locating)}
		</button>
	);
}

/** Fallback manual scroller when TranscriptEntryLink isn't available (clicks manual Load Earlier button if present). */
export async function scrollToForkAnswer(conversation: ConversationKey, answer: number): Promise<boolean> {
	const focusEl = (el: HTMLElement) => {
		el.scrollIntoView({ behavior: "auto", block: "center" });
		// Re-center once after lazy images/cards settle so long multi-page jumps never drift off target.
		window.setTimeout(() => {
			if (!el.isConnected) return;
			el.scrollIntoView({ behavior: "smooth", block: "center" });
			pulseHighlight(el);
		}, 180);
	};

	const existing = findMainSourceElement(conversation, answer);
	if (existing) {
		focusEl(existing);
		return true;
	}

	const main = findMainTranscript();
	const scroller = findScrollContainer(main);
	if (!scroller) return false;

	const stepPx = Math.max(480, Math.round(scroller.clientHeight * 0.72));
	let stallCount = 0;

	for (let step = 0; step < MAX_SCROLL_STEPS; step += 1) {
		const hit = findMainSourceElement(conversation, answer);
		if (hit) {
			focusEl(hit);
			return true;
		}
		const range = visibleMainAnswerRange();
		const goDown = range !== undefined && answer > range.max;
		const prevTop = scroller.scrollTop;
		const prevH = scroller.scrollHeight;
		const loadEarlierBtn = main?.querySelector<HTMLButtonElement>("[data-transcript-load-earlier]");
		if (!goDown && loadEarlierBtn) {
			loadEarlierBtn.click();
			await new Promise((r) => window.setTimeout(r, 520));
		} else if (goDown) {
			scroller.scrollTop = Math.min(scroller.scrollHeight, prevTop + stepPx);
			await new Promise((r) => window.setTimeout(r, 220));
		} else if (prevTop > stepPx) {
			scroller.scrollTop = prevTop - stepPx;
			await new Promise((r) => window.setTimeout(r, 220));
		} else {
			scroller.scrollTop = 12;
			await new Promise((r) => window.setTimeout(r, 480));
		}
		if (Math.abs(scroller.scrollTop - prevTop) < 4 && scroller.scrollHeight === prevH && !loadEarlierBtn) {
			stallCount += 1;
			if (stallCount >= 3) break;
		} else {
			stallCount = 0;
		}
	}

	const finalHit = findMainSourceElement(conversation, answer);
	if (finalHit) {
		focusEl(finalHit);
		return true;
	}
	return false;
}

function cubicPath(a: Point, b: Point): string {
	const dx = b.x - a.x;
	const pull = Math.max(36, Math.min(180, Math.abs(dx) * 0.48));
	return `M ${a.x} ${a.y} C ${a.x + pull} ${a.y}, ${b.x - pull} ${b.y}, ${b.x} ${b.y}`;
}

function computeGeometry(thread: Thread, isActiveInRightPane: boolean): TetherGeometry | undefined {
	// Hide cleanly whenever full-screen desk or image lightbox covers the workspace.
	if (document.querySelector("[data-whiteboard-desk]")) return undefined;

	const mainEl = findMainTranscript();
	if (!mainEl) return undefined;
	const mainRect = mainEl.getBoundingClientRect();

	// Locate visible Overview row matching this thread (exact red-box element).
	let ovRect: DOMRect | null = null;
	let ovLeftEdge: number | undefined;
	for (const el of document.querySelectorAll<HTMLElement>("[data-overview-thread]")) {
		if (el.getAttribute("data-overview-thread") === thread.conversation) {
			ovRect = isRectVisibleInScrollParent(el);
			if (ovRect) {
				// Docked Overview sits inside the transcript's outer container: clamp chatRight to the Overview card's left border!
				let box: HTMLElement | null = el.parentElement;
				while (box && box !== document.body) {
					const br = box.getBoundingClientRect();
					if (br.width >= 240 && br.width <= 420 && br.height >= 260) {
						ovLeftEdge = br.left;
						break;
					}
					box = box.parentElement;
				}
				ovLeftEdge ??= ovRect.left - 12;
				break;
			}
		}
	}

	// Locate visible right side-thread pane if this thread is the active one shown on the right.
	let paneRect: DOMRect | null = null;
	if (isActiveInRightPane) {
		for (const el of document.querySelectorAll<HTMLElement>("[data-threads-thread]")) {
			if (el.getAttribute("data-threads-thread") === thread.conversation && !el.closest("[data-whiteboard-desk]")) {
				const r = el.getBoundingClientRect();
				if (r.width >= 120 && r.height >= 120) {
					paneRect = r;
					break;
				}
			}
		}
	}

	if (!ovRect && !paneRect) return undefined;

	// Primary right anchor: Overview row left edge if visible, else right pane left edge near its header.
	const primaryRight: Point = ovRect
		? { x: Math.round(ovRect.left), y: Math.round(ovRect.top + ovRect.height / 2) }
		: { x: Math.round(paneRect!.left), y: Math.round(paneRect!.top + 32) };

	// Secondary bridge from Overview row right edge -> right pane header left edge when both are visible!
	let bridgePath: string | undefined;
	let midDot: Point | undefined;
	let finalRightDot = primaryRight;
	if (ovRect && paneRect && paneRect.left > ovRect.right + 4) {
		const ovOut: Point = { x: Math.round(ovRect.right), y: Math.round(ovRect.top + ovRect.height / 2) };
		const paneIn: Point = { x: Math.round(paneRect.left), y: Math.round(paneRect.top + 32) };
		bridgePath = cubicPath(ovOut, paneIn);
		midDot = ovOut;
		finalRightDot = paneIn;
	}

	// True visual right edge of the left main-chat column (never overlapping the docked Overview card).
	const chatRight = Math.round(
		ovLeftEdge !== undefined ? Math.min(mainRect.right, ovLeftEdge - 14) : Math.min(mainRect.right - 12, primaryRight.x - 16),
	);

	// Ensure the right target actually sits to the right of the main chat!
	if (primaryRight.x <= mainRect.left + 80 || chatRight <= mainRect.left + 80) return undefined;

	// Locate left source element inside main chat.
	const srcEl = findMainSourceElement(thread.conversation, thread.answer);
	if (srcEl) {
		const sr = srcEl.getBoundingClientRect();
		const srcMidY = sr.top + Math.min(sr.height / 2, 26);
		if (sr.width > 0 && sr.height > 0 && srcMidY >= mainRect.top + 10 && srcMidY <= mainRect.bottom - 10) {
			const leftDot: Point = {
				x: Math.round(Math.min(sr.right + 2, chatRight)),
				y: Math.round(srcMidY),
			};
			return {
				primaryPath: cubicPath(leftDot, primaryRight),
				bridgePath,
				dashed: false,
				leftDot,
				midDot,
				rightDot: finalRightDot,
			};
		}
		// Mounted in DOM but scrolled above or below visible main viewport.
		const dir: "up" | "down" = srcMidY < mainRect.top + 10 ? "up" : "down";
		const pillTop = dir === "up" ? Math.round(mainRect.top + 10) : Math.round(mainRect.bottom - 38);
		const leftDot: Point = { x: chatRight, y: pillTop + 13 };
		return {
			primaryPath: cubicPath(leftDot, primaryRight),
			bridgePath,
			dashed: true,
			leftDot,
			midDot,
			rightDot: finalRightDot,
			offscreen: { dir, left: chatRight, top: pillTop },
		};
	}

	// Not mounted yet (in an older/newer virtualized page): infer direction from visible answers.
	const range = visibleMainAnswerRange();
	const dir: "up" | "down" = range !== undefined && thread.answer > range.max ? "down" : "up";
	const pillTop = dir === "up" ? Math.round(mainRect.top + 10) : Math.round(mainRect.bottom - 38);
	const leftDot: Point = { x: chatRight, y: pillTop + 13 };
	return {
		primaryPath: cubicPath(leftDot, primaryRight),
		bridgePath,
		dashed: true,
		leftDot,
		midDot,
		rightDot: finalRightDot,
		offscreen: { dir, left: chatRight, top: pillTop },
	};
}

export function ForkTetherOverlay({
	session,
	main,
}: {
	readonly session: SessionId;
	readonly main: ConversationKey;
}) {
	const { t } = useMessages(messages);
	const area = useSessionSide()?.area ?? "";
	const [activeThread] = usePageSlot(ActiveThread, area);
	const [hoveredThread, setHoveredThread] = useState<ConversationKey | undefined>();
	const [geom, setGeom] = useState<TetherGeometry | undefined>();
	const rafRef = useRef<number | undefined>(undefined);

	// Track mouse hover over Overview side-thread rows with a single lightweight delegated listener.
	useEffect(() => {
		const onOver = (event: MouseEvent) => {
			const row = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-overview-thread]");
			const conv = row?.getAttribute("data-overview-thread") as ConversationKey | undefined;
			if (conv) setHoveredThread(conv);
		};
		const onOut = (event: MouseEvent) => {
			const fromRow = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-overview-thread]");
			if (!fromRow) return;
			const toRow = (event.relatedTarget as HTMLElement | null)?.closest<HTMLElement>("[data-overview-thread]");
			if (fromRow !== toRow) {
				const next = toRow?.getAttribute("data-overview-thread") as ConversationKey | undefined;
				setHoveredThread(next);
			}
		};
		document.addEventListener("mouseover", onOver, { passive: true });
		document.addEventListener("mouseout", onOut, { passive: true });
		return () => {
			document.removeEventListener("mouseover", onOver);
			document.removeEventListener("mouseout", onOut);
		};
	}, []);

	const targetKey = hoveredThread ?? activeThread;
	const hold = useHeld(Threads, targetKey ? { session } : undefined, READ);
	const thread =
		targetKey && hold.kind === "ready"
			? hold.held.data.threads.find((each) => each.conversation === targetKey)
			: undefined;
	const isActiveInRightPane = targetKey !== undefined && targetKey === activeThread;

	const scheduleMeasure = useCallback(() => {
		if (!thread) {
			setGeom(undefined);
			return;
		}
		if (rafRef.current !== undefined) return;
		rafRef.current = window.requestAnimationFrame(() => {
			rafRef.current = undefined;
			setGeom(computeGeometry(thread, isActiveInRightPane));
		});
	}, [thread, isActiveInRightPane]);

	useEffect(() => {
		if (!thread) {
			setGeom(undefined);
			return;
		}
		scheduleMeasure();
		window.addEventListener("scroll", scheduleMeasure, { capture: true, passive: true });
		window.addEventListener("resize", scheduleMeasure, { passive: true });
		const mo = new MutationObserver(scheduleMeasure);
		mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "class", "data-whiteboard-desk"] });
		return () => {
			window.removeEventListener("scroll", scheduleMeasure, { capture: true });
			window.removeEventListener("resize", scheduleMeasure);
			mo.disconnect();
			if (rafRef.current !== undefined) {
				window.cancelAnimationFrame(rafRef.current);
				rafRef.current = undefined;
			}
		};
	}, [thread, scheduleMeasure]);

	const jumpDataAttr = useMemo(() => ({ "data-threads-tether-jump": "" }), []);
	if (!thread || !geom || typeof document === "undefined") return null;

	return createPortal(
		<div aria-hidden={geom.offscreen ? undefined : "true"} className={styles.overlay} data-threads-tether={thread.conversation}>
			<svg aria-hidden="true" className={styles.svg}>
				<path className={styles.halo} d={geom.primaryPath} />
				<path className={geom.dashed ? styles.curveDashed : styles.curveSolid} d={geom.primaryPath} />
				{geom.bridgePath ? (
					<>
						<path className={styles.halo} d={geom.bridgePath} />
						<path className={styles.curveBridge} d={geom.bridgePath} />
					</>
				) : null}
				{!geom.offscreen ? <circle className={styles.dotFill} cx={geom.leftDot.x} cy={geom.leftDot.y} r="3.5" /> : null}
				{geom.midDot ? <circle className={styles.dotRing} cx={geom.midDot.x} cy={geom.midDot.y} r="3.5" /> : null}
				<circle className={styles.dotRing} cx={geom.rightDot.x} cy={geom.rightDot.y} r="3.5" />
			</svg>
			{geom.offscreen ? (
				<LocateForkLink
					answer={thread.answer}
					className={styles.jumpPill}
					conversation={thread.conversation}
					dataAttr={jumpDataAttr}
					main={main}
					session={session}
					style={{
						insetBlockStart: `${geom.offscreen.top}px`,
						insetInlineStart: `${geom.offscreen.left}px`,
						transform: "translateX(-100%)",
					}}
					title={t("tetherLocateTitle")}
				>
					{(locating) => (
						<>
							<span>{geom.offscreen!.dir === "up" ? "↑" : "↓"}</span>
							<span>{locating ? t("tetherLocating") : t("tetherJump", formatAnchorTime(thread.answer))}</span>
						</>
					)}
				</LocateForkLink>
			) : null}
		</div>,
		document.body,
	);
}
