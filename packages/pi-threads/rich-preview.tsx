// Shared pure-JSX Markdown renderer + lazy cached image thumbnail loader (v1.0.0).
// - Lazily loads thumbnails via IntersectionObserver so offscreen cards never download or decode images.
// - Supports Markdown tables, <br>, nested bold/code/links, headings, lists, blockquotes, and code blocks.
// - Strips literal `@image.png` text when the real uploaded image thumbnail is shown alongside it.
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Files } from "@earendil-works/pi-roam/v1/files";
import { createPortal, useAction, useHeld, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { Fragment, memo, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { AnchorImage } from "./contract.ts";
import styles from "./rich-preview.module.css";

const NO_READ = [] as const;
const WS_READ = ["info"] as const;

type CachedThumb =
	| { readonly kind: "loading" }
	| { readonly kind: "loaded"; readonly src: string }
	| { readonly kind: "failed" };

const thumbCache = new Map<string, CachedThumb>();
const pendingLoads = new Map<string, Promise<string | undefined>>();

function imageKey(img: AnchorImage): string {
	return `${img.machine}:${img.path}`;
}

/** Strips literal `@image.png` tokens when real uploaded thumbnails are displayed alongside the text. */
export function stripReplacedImageTokens(text: string, images: readonly AnchorImage[] | undefined): string {
	if (!images || images.length === 0) return text;
	let out = text;
	for (const img of images) {
		const escaped = img.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		out = out.replace(new RegExp(`@${escaped}\\s*`, "g"), "");
	}
	const trimmed = out.trim();
	// Drop dangling bare Q/A prefix when a message was image-only (fixes empty "问：" line on 01-01 15:30).
	return /^(?:问|答|Q|A|F)[:：]?\s*$/i.test(trimmed) ? "" : trimmed;
}

export function stripMarkdownInline(raw: string): string {
	return raw
		.replace(/```[\s\S]*?```/g, " ")
		.replace(/<br\s*\/?>/gi, " ")
		.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
		.replace(/[#>*_`~|]+/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

/** Resolves the workspace id owning `session`, needed by `Files.download`. */
export function useSessionWorkspaceId(session: SessionId): WorkspaceId | undefined {
	const hold = useWorkspace(session as unknown as WorkspaceId, WS_READ);
	return hold.kind === "ready" ? hold.held.data.info.workspace : (session as unknown as WorkspaceId);
}

const UploadedThumb = memo(function UploadedThumb({
	workspace,
	image,
	full,
}: {
	readonly workspace: WorkspaceId | undefined;
	readonly image: AnchorImage;
	readonly full: boolean;
}) {
	const key = imageKey(image);
	const cached = thumbCache.get(key);
	const [inView, setInView] = useState(() => cached?.kind === "loaded");
	const [src, setSrc] = useState<string | undefined>(() => (cached?.kind === "loaded" ? cached.src : undefined));
	const [failed, setFailed] = useState(() => cached?.kind === "failed");
	const [zoomed, setZoomed] = useState(false);
	const sentinelRef = useRef<HTMLSpanElement>(null);

	// Defer downloading & decoding offscreen screenshots until within 300px of viewport.
	useEffect(() => {
		if (inView || src !== undefined || failed) return;
		const el = sentinelRef.current;
		if (!el || typeof IntersectionObserver === "undefined") {
			setInView(true);
			return;
		}
		const io = new IntersectionObserver(
			(entries) => {
				if (entries.some((e) => e.isIntersecting)) {
					setInView(true);
					io.disconnect();
				}
			},
			{ rootMargin: "300px" },
		);
		io.observe(el);
		return () => io.disconnect();
	}, [inView, src, failed]);

	const needFetch = inView && workspace !== undefined && src === undefined && !failed;
	const filesHold = useHeld(
		Files,
		needFetch ? { workspace, machine: image.machine as MachineId } : undefined,
		NO_READ,
	);
	const plain = filesHold.kind === "ready" ? filesHold.held.plain : undefined;
	const { overlap } = useAction(filesHold.kind === "ready" ? filesHold.held : undefined);

	useEffect(() => {
		if (!needFetch || !plain) return;
		const hit = thumbCache.get(key);
		if (hit?.kind === "loaded") {
			setSrc(hit.src);
			return;
		}
		if (hit?.kind === "failed") {
			setFailed(true);
			return;
		}
		let cancelled = false;
		let inflight = pendingLoads.get(key);
		if (!inflight) {
			thumbCache.set(key, { kind: "loading" });
			inflight = (async () => {
				const ans = await overlap(async (ctx) => {
					const { url } = await plain.download({ path: image.path, lasts: "once" }, ctx);
					const res = await fetch(url, ctx.abortSignal ? { signal: ctx.abortSignal } : {});
					if (!res.ok) return undefined;
					const blob = await res.blob();
					return URL.createObjectURL(blob);
				});
				const loaded = ans.kind === "done" ? ans.value : undefined;
				thumbCache.set(key, loaded ? { kind: "loaded", src: loaded } : { kind: "failed" });
				pendingLoads.delete(key);
				return loaded;
			})();
			pendingLoads.set(key, inflight);
		}
		void inflight.then((loaded) => {
			if (cancelled) return;
			if (loaded) setSrc(loaded);
			else setFailed(true);
		});
		return () => {
			cancelled = true;
		};
	}, [needFetch, plain, overlap, key, image.path]);

	if (!src) {
		return (
			<span className={styles.thumbPlaceholder} ref={sentinelRef} title={image.label}>
				{image.label}
			</span>
		);
	}

	return (
		<>
			<button
				aria-label={image.label}
				className={styles.thumbBtn}
				onClick={(e) => {
					e.stopPropagation();
					setZoomed(true);
				}}
				onPointerDown={(e) => e.stopPropagation()}
				title={image.label}
				type="button"
			>
				<img
					alt={image.label}
					className={full ? styles.thumbImgFull : styles.thumbImgSmall}
					decoding="async"
					draggable={false}
					loading="lazy"
					src={src}
				/>
			</button>
			{zoomed && typeof document !== "undefined"
				? createPortal(
						<div
							aria-label={image.label}
							className={styles.lightbox}
							onClick={(e) => {
								e.stopPropagation();
								setZoomed(false);
							}}
							role="dialog"
						>
							<img alt={image.label} className={styles.lightboxImg} src={src} />
						</div>,
						document.body,
					)
				: null}
		</>
	);
});

export const ImageThumbStrip = memo(function ImageThumbStrip({
	workspace,
	images,
	full = false,
}: {
	readonly workspace: WorkspaceId | undefined;
	readonly images: readonly AnchorImage[] | undefined;
	readonly full?: boolean;
}) {
	if (!images || images.length === 0) return null;
	return (
		<div className={styles.thumbRow} data-rich-thumbs="">
			{images.map((img) => (
				<UploadedThumb full={full} image={img} key={imageKey(img)} workspace={workspace} />
			))}
		</div>
	);
});

/** Recursive inline parser: handles `<br>`, `` `code` ``, `**bold**` (with nested code/links), `*em*`, and `[text](url)`. */
function renderInline(input: string, keyPrefix: string, depth = 0): ReactNode[] {
	if (depth > 4) return [input];
	const out: ReactNode[] = [];
	const parts = input.split(/<br\s*\/?>/gi);
	parts.forEach((segment, segIdx) => {
		if (segIdx > 0) out.push(<br key={`${keyPrefix}-br-${segIdx}`} />);
		const pattern = /(`[^`\n]+`|\*\*[\s\S]+?\*\*|\*[^*\n]+\*|\[[^\]]+\]\((https?:\/\/[^)\s]+)\))/g;
		let last = 0;
		let match: RegExpExecArray | null;
		let idx = 0;
		while ((match = pattern.exec(segment)) !== null) {
			if (match.index > last) out.push(segment.slice(last, match.index));
			const token = match[0];
			if (token.startsWith("`")) {
				out.push(
					<code className={styles.inlineCode} key={`${keyPrefix}-${segIdx}-c-${idx}`}>
						{token.slice(1, -1)}
					</code>,
				);
			} else if (token.startsWith("**")) {
				out.push(
					<strong className={styles.bold} key={`${keyPrefix}-${segIdx}-b-${idx}`}>
						{renderInline(token.slice(2, -2), `${keyPrefix}-${segIdx}-bi-${idx}`, depth + 1)}
					</strong>,
				);
			} else if (token.startsWith("*")) {
				out.push(
					<em className={styles.em} key={`${keyPrefix}-${segIdx}-e-${idx}`}>
						{renderInline(token.slice(1, -1), `${keyPrefix}-${segIdx}-ei-${idx}`, depth + 1)}
					</em>,
				);
			} else if (match[2]) {
				const labelEnd = token.indexOf("]");
				out.push(
					<a
						className={styles.link}
						href={match[2]}
						key={`${keyPrefix}-${segIdx}-a-${idx}`}
						onClick={(e) => e.stopPropagation()}
						rel="noreferrer"
						target="_blank"
					>
						{token.slice(1, labelEnd)}
					</a>,
				);
			}
			last = match.index + token.length;
			idx += 1;
		}
		if (last < segment.length) out.push(segment.slice(last));
	});
	return out;
}

type Block =
	| { readonly kind: "code"; readonly text: string }
	| { readonly kind: "heading"; readonly text: string }
	| { readonly kind: "ul"; readonly items: readonly string[] }
	| { readonly kind: "ol"; readonly items: readonly string[] }
	| { readonly kind: "quote"; readonly text: string }
	| { readonly kind: "hr" }
	| { readonly kind: "table"; readonly head: readonly string[]; readonly rows: readonly (readonly string[])[] }
	| { readonly kind: "p"; readonly text: string };

function splitTableRow(line: string): string[] {
	return line
		.trim()
		.replace(/^\|/, "")
		.replace(/\|$/, "")
		.split("|")
		.map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
	return /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?$/.test(line.trim());
}

function parseBlocks(markdown: string): Block[] {
	const lines = markdown.replace(/\r\n/g, "\n").split("\n");
	const blocks: Block[] = [];
	let i = 0;
	while (i < lines.length) {
		const trimmed = lines[i].trim();
		if (trimmed === "") {
			i += 1;
			continue;
		}
		if (trimmed.startsWith("```")) {
			const buf: string[] = [];
			i += 1;
			while (i < lines.length && !lines[i].trim().startsWith("```")) {
				buf.push(lines[i]);
				i += 1;
			}
			i += 1;
			blocks.push({ kind: "code", text: buf.join("\n") });
			continue;
		}
		if (trimmed.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
			const head = splitTableRow(trimmed);
			i += 2;
			const rows: string[][] = [];
			while (i < lines.length && lines[i].trim().includes("|") && lines[i].trim() !== "") {
				rows.push(splitTableRow(lines[i]));
				i += 1;
			}
			blocks.push({ kind: "table", head, rows });
			continue;
		}
		if (/^-{3,}$|^\*{3,}$/.test(trimmed)) {
			blocks.push({ kind: "hr" });
			i += 1;
			continue;
		}
		if (/^#{1,6}\s+/.test(trimmed)) {
			blocks.push({ kind: "heading", text: trimmed.replace(/^#{1,6}\s+/, "") });
			i += 1;
			continue;
		}
		if (trimmed.startsWith(">")) {
			const buf: string[] = [];
			while (i < lines.length && lines[i].trim().startsWith(">")) {
				buf.push(lines[i].trim().replace(/^>\s?/, ""));
				i += 1;
			}
			blocks.push({ kind: "quote", text: buf.join(" ") });
			continue;
		}
		if (/^[-*+]\s+/.test(trimmed)) {
			const items: string[] = [];
			while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
				items.push(lines[i].trim().replace(/^[-*+]\s+/, ""));
				i += 1;
			}
			blocks.push({ kind: "ul", items });
			continue;
		}
		if (/^\d+[.)]\s+/.test(trimmed)) {
			const items: string[] = [];
			while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
				items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ""));
				i += 1;
			}
			blocks.push({ kind: "ol", items });
			continue;
		}
		const pBuf: string[] = [];
		while (i < lines.length) {
			const cur = lines[i].trim();
			if (
				cur === "" ||
				cur.startsWith("```") ||
				/^#{1,6}\s+/.test(cur) ||
				cur.startsWith(">") ||
				/^[-*+]\s+/.test(cur) ||
				/^\d+[.)]\s+/.test(cur) ||
				/^-{3,}$|^\*{3,}$/.test(cur) ||
				(cur.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
			) {
				break;
			}
			pBuf.push(cur);
			i += 1;
		}
		blocks.push({ kind: "p", text: pBuf.join("\n") });
	}
	return blocks;
}

export const RichPreview = memo(function RichPreview({
	text,
	images,
	workspace,
	mode,
	clampLines,
}: {
	readonly text: string;
	readonly images?: readonly AnchorImage[];
	readonly workspace: WorkspaceId | undefined;
	readonly mode: "compact" | "clamped" | "full";
	readonly clampLines?: number;
}) {
	const cleaned = useMemo(() => stripReplacedImageTokens(text, images), [text, images]);
	const blocks = useMemo(() => (mode === "full" ? parseBlocks(cleaned) : []), [mode, cleaned]);

	if (mode === "compact") {
		const single = stripMarkdownInline(cleaned);
		return (
			<div className={styles.root}>
				<ImageThumbStrip images={images} workspace={workspace} />
				{single ? <div className={styles.compact}>{single}</div> : null}
			</div>
		);
	}

	if (mode === "clamped") {
		const flat = stripMarkdownInline(cleaned);
		return (
			<div className={styles.root}>
				<ImageThumbStrip images={images} workspace={workspace} />
				{flat ? (
					<div className={styles.clamped} style={clampLines ? { WebkitLineClamp: clampLines } : undefined}>
						{flat}
					</div>
				) : null}
			</div>
		);
	}

	return (
		<div className={`${styles.root} ${styles.full}`} data-rich-full="">
			<ImageThumbStrip full images={images} workspace={workspace} />
			{blocks.map((block, idx) => {
				switch (block.kind) {
					case "heading":
						return (
							<h4 className={styles.heading} key={idx}>
								{renderInline(block.text, `h-${idx}`)}
							</h4>
						);
					case "code":
						return (
							<pre className={styles.codeBlock} key={idx}>
								<code>{block.text}</code>
							</pre>
						);
					case "hr":
						return <hr className={styles.hr} key={idx} />;
					case "quote":
						return (
							<blockquote className={styles.quote} key={idx}>
								{renderInline(block.text, `q-${idx}`)}
							</blockquote>
						);
					case "ul":
						return (
							<ul className={styles.list} key={idx}>
								{block.items.map((item, j) => (
									<li className={styles.listItem} key={j}>
										{renderInline(item, `ul-${idx}-${j}`)}
									</li>
								))}
							</ul>
						);
					case "ol":
						return (
							<ol className={styles.list} key={idx}>
								{block.items.map((item, j) => (
									<li className={styles.listItem} key={j}>
										{renderInline(item, `ol-${idx}-${j}`)}
									</li>
								))}
							</ol>
						);
					case "table":
						return (
							<div className={styles.tableWrap} key={idx}>
								<table className={styles.table}>
									<thead>
										<tr className={styles.tr}>
											{block.head.map((cell, c) => (
												<th className={styles.th} key={c}>
													{renderInline(cell, `th-${idx}-${c}`)}
												</th>
											))}
										</tr>
									</thead>
									<tbody>
										{block.rows.map((row, r) => (
											<tr className={styles.tr} key={r}>
												{row.map((cell, c) => (
													<td className={styles.td} key={c}>
														{renderInline(cell, `td-${idx}-${r}-${c}`)}
													</td>
												))}
											</tr>
										))}
									</tbody>
								</table>
							</div>
						);
					case "p":
						return (
							<p className={styles.para} key={idx}>
								{renderInline(block.text, `p-${idx}`).map((node, n) => (
									<Fragment key={n}>{node}</Fragment>
								))}
							</p>
						);
				}
			})}
		</div>
	);
});
