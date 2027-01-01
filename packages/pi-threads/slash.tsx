// `/side` and `/btw` in the main session's composer: offers them in the `/` completion list and intercepts submit
// before the message reaches the main agent, forking a side thread after the latest finished answer and opening it.
// Preserves mention/image/paste/quote chips instead of flattening them to plain `@label` text.
import { Composer } from "@earendil-works/elanor-react";
import { rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import type { SendPart } from "@earendil-works/pi-roam/v1/sessions";
import { type Command, useAction, useHeld, useKeyMatch, useMessages, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import {
	type ComposerButtonProps,
	type TextSourceProps,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useRef } from "react";
import { Threads } from "./contract.ts";
import { messages } from "./messages.ts";
import { AreaMain, useOpenThreads } from "./own.web.ts";
import { threadsPlugin } from "./plugin.ts";

const SLASH_COMMANDS = ["side", "btw"] as const;
const COMMAND_PREFIX_RE = /^\/(side|btw)(?:\s+|$)/i;

/** The composer's own keys, by their ids: respects custom keybindings. */
const SEND: Command = { id: "pi.transcript.send", title: messages.message("send") };
const QUEUE: Command = { id: "pi.transcript.queue", title: messages.message("send") };
const NO_READ = [] as const;

type ComposerSegment = ReturnType<ReturnType<typeof Composer.useActions>["getValue"]>[number];

/** Converts the composer value into `SendPart[]` after stripping a leading `/side` or `/btw` prefix.
 * Returns `undefined` if it doesn't start with `/side`/`/btw` or if an image/file upload is still in flight. */
function parseSlashParts(
	value: readonly ComposerSegment[],
): { readonly command: "side" | "btw"; readonly parts: SendPart[] } | undefined {
	if (value.length === 0 || typeof value[0] !== "string") return undefined;
	const match = COMMAND_PREFIX_RE.exec(value[0]);
	if (match === null) return undefined;
	// Wait until uploads finish landing as mention chips so images aren't lost.
	for (const seg of value) {
		if (typeof seg !== "string" && (seg as { kind?: string }).kind === "upload") return undefined;
	}
	const command = match[1]!.toLowerCase() as "side" | "btw";
	const strippedFirst = value[0].slice(match[0].length);
	const parts: SendPart[] = [];
	let buf = "";
	const flush = () => {
		if (buf !== "") {
			parts.push(buf);
			buf = "";
		}
	};
	const segments: readonly ComposerSegment[] = [strippedFirst, ...value.slice(1)];
	for (const seg of segments) {
		if (typeof seg === "string") {
			buf += seg;
			continue;
		}
		const chip = seg as {
			readonly kind?: string;
			readonly type?: string;
			readonly subject?: unknown;
			readonly label?: string;
			readonly text?: string;
		};
		if (chip.kind === "mention" && chip.type && chip.label) {
			flush();
			parts.push({
				kind: "mention",
				type: chip.type as Extract<SendPart, { kind: "mention" }>["type"],
				subject: chip.subject,
				label: chip.label,
			});
		} else if (chip.kind === "paste" && typeof chip.text === "string") {
			buf += chip.text;
		} else if (chip.kind === "quote" && typeof chip.text === "string") {
			const quoted = chip.text
				.split("\n")
				.map((line) => (line === "" ? ">" : `> ${line}`))
				.join("\n");
			buf = `${buf.trimEnd()}${buf.trim() === "" && parts.length === 0 ? "" : "\n\n"}${quoted}\n\n`;
		} else if (typeof chip.label === "string") {
			buf += chip.label;
		}
	}
	flush();
	// Drop a single trailing whitespace-only string if nothing follows.
	while (parts.length > 0 && typeof parts[0] === "string" && parts[0].trim() === "" && parts.length === 1) {
		parts.pop();
	}
	return { command, parts };
}

/** Captures `/side` and `/btw` submissions in the main session composer and opens a forked thread. */
export function ThreadsSlashSend({ where }: ComposerButtonProps) {
	const actions = Composer.useActions();
	const side = useSessionSide();
	const open = useOpenThreads();
	const [main] = usePageSlot(AreaMain, side?.area ?? "");
	const isMain =
		where.session !== undefined && where.conversation !== undefined && (main === undefined || where.conversation === main);
	const hold = useHeld(Threads, isMain && where.session ? { session: where.session } : undefined, NO_READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	const isSend = useKeyMatch(SEND);
	const isQueue = useKeyMatch(QUEUE);
	const mark = useRef<HTMLSpanElement>(null);
	const sendLatestRef = useRef<{
		readonly sendStart: typeof held;
		readonly run: typeof action.run;
		readonly open: typeof open;
	}>({ sendStart: held, run: action.run, open });
	sendLatestRef.current = { sendStart: held, run: action.run, open };

	useEffect(() => {
		const composer = composerOf(mark.current);
		if (!isMain || side === undefined || composer === undefined) return;
		const take = (event: Event) => {
			const value = actions.getValue();
			const parsed = parseSlashParts(value);
			if (parsed === undefined) return;
			const { sendStart, run, open: openPane } = sendLatestRef.current;
			const startLatest = sendStart?.can.send?.startLatest;
			if (startLatest === undefined || openPane === undefined) return;
			event.preventDefault();
			event.stopPropagation();
			const rawFallback = value.map((part) => (typeof part === "string" ? part : `@${part.label}`)).join("");
			// A chip counts as one character.
			const end = value.reduce((length, part) => length + (typeof part === "string" ? part.length : 1), 0);
			actions.insert("", { at: { start: 0, end } });
			actions.clearHistory();
			const requestId =
				typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
					? crypto.randomUUID()
					: `${Date.now()}-${Math.random().toString(36).slice(2)}`;
			void run((ctx) =>
				startLatest(
					parsed.parts.length === 0 ? { requestId } : { parts: parsed.parts, requestId },
					ctx,
				),
			).then((result) => {
				if (result.kind === "done") {
					openPane(result.value.conversation);
				} else {
					actions.insert(rawFallback);
				}
			});
		};
		const onKey = (event: KeyboardEvent) => {
			const target = event.target as Element;
			if (event.isComposing || event.keyCode === 229 || target.closest("[data-popup-open]") !== null) return;
			if (target.closest("[contenteditable]") === null) return;
			if (matchMedia("(pointer: coarse)").matches) return;
			if (isSend(event) || isQueue(event)) take(event);
		};
		const onClick = (event: MouseEvent) => {
			if ((event.target as Element).closest("[data-composer-send]") !== null) take(event);
		};
		composer.addEventListener("keydown", onKey, true);
		composer.addEventListener("click", onClick, true);
		return () => {
			composer.removeEventListener("keydown", onKey, true);
			composer.removeEventListener("click", onClick, true);
		};
	}, [actions, side, isSend, isQueue, isMain]);

	return <span hidden ref={mark} />;
}

/** The smallest element around `mark` that also holds the composer's editable input. */
function composerOf(mark: HTMLElement | null): HTMLElement | undefined {
	let at = mark?.parentElement ?? null;
	while (at !== null && at.querySelector("[contenteditable]") === null) at = at.parentElement;
	return at ?? undefined;
}

/** Offers `/side` and `/btw` in the composer's `/` completion menu inside the main conversation. */
export function ThreadsSlashSuggestion({ query, where, report }: TextSourceProps) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const [main] = usePageSlot(AreaMain, side?.area ?? "");
	const offered =
		where.session !== undefined && where.conversation !== undefined && (main === undefined || where.conversation === main);
	const sideHint = t("sideHint");
	const btwHint = t("btwHint");
	useEffect(() => {
		const items = offered
			? SLASH_COMMANDS.flatMap((name) => {
					const score = rankLabel(query, name);
					if (score <= 0) return [];
					return [
						{
							key: threadsPlugin.id(name),
							label: name,
							hint: name === "side" ? sideHint : btwHint,
							score,
							insert: `/${name} `,
						},
					];
				})
			: [];
		report({ query, items, done: true });
	}, [query, report, offered, sideHint, btwHint]);
	return null;
}
