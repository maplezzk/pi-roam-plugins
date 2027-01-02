// Shared pure-JSX Markdown renderer + real uploaded image thumbnail loader via Pi Roam `Files`.
// Used by BOTH Direction A (Columns Desk) and Direction B (Whiteboard Canvas) so `@image.png` renders as
// a crisp real thumbnail and High density displays complete unclipped formatted Markdown.
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Files } from "@earendil-works/pi-roam/v1/files";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { createPortal, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import type { AnchorImage } from "./contract.ts";
import styles from "./rich-preview.module.css";

const NO_READ = [] as const;
const WS_READ = ["info"] as const;

type CachedThumb = { readonly kind: "loading" } | { readonly kind: "loaded"; readonly src: string } | { readonly kind: "failed" };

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
	return out.trim();
}

export function stripMarkdownInline(raw: string): string {
	return raw
		.replace(/```[\s\S]*?```/g, " ")
		.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
		.replace(/[#>*_`~]+/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

/** Resolves the workspace id owning `session`, needed by `Files.download`. */
export function useSessionWorkspaceId(session: SessionId): WorkspaceId | undefined {
	const hold = useHeld(SessionWorkspace, { session }, WS_READ);
	return hold.kind === "ready" ? (hold.held.data.info.parent ?? hold.held.data.info.workspace) : undefined;
}

function UploadedThumb({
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
	const [src, setSrc] = useState<string | undefined>(() => (cached?.kind === "loaded" ? cached.src : undefined));
	const [failed, setFailed] = useState(() => cached?.kind === "failed");
	const [zoomed, setZoomed] = useState(false);

	const needFetch = workspace !== undefined && src === undefined && !failed;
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

	if (failed || (!src && !workspace)) {
		return <span className={styles.thumbPlaceholder}>{image.label}</span>;
	}
	if (!src) {
		return <span className={styles.thumbPlaceholder}>{image.label}</span>;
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
					draggable={false}
					src={src}
				/>
			</button>
			{zoomed && typeof document !== "undefined"
				? createPortal(
						<div
							className={styles.lightbox}
							onClick={(e) => {
								e.stopPropagation();
								setZoomed(false);
							}}
							role="dialog"
							aria-label={image.label}
						>
							<img alt={image.label} className={styles.lightboxImg} src={src} />
						</div>,
						document.body,
					)
				: null}
		</>
	);
}

export function ImageThumbStrip({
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
}

function renderInline(line: string, keyPrefix: string): ReactNode[] {
	const out: ReactNode[] = [];
	const pattern = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\((https?:\/\/[^)\s]+)\))/g;
	let last = 0;
	let match: RegExpExecArray | null;
	let idx = 0;
	while ((match = pattern.exec(line)) !== null) {
		if (match.index > last) out.push(line.slice(last, match.index));
		const token = match[0];
		if (token.startsWith("`")) {
			out.push(
				<code className={styles.inlineCode} key={`${keyPrefix}-c-${idx}`}>
					{token.slice(1, -1)}
				</code>,
			);
		} else if (token.startsWith("**")) {
			out.push(
				<strong className={styles.bold} key={`${keyPrefix}-b-${idx}`}>
					{token.slice(2, -2)}
				</strong>,
			);
		} else if (match[2]) {
			const labelEnd = token.indexOf("]");
			out.push(
				<a
					className={styles.link}
					href={match[2]}
					key={`${keyPrefix}-a-${idx}`}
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
	if (last < line.length) out.push(line.slice(last));
	return out;
}

type Block =
	| { readonly kind: "code"; readonly text: string }
	| { readonly kind: "heading"; readonly text: string }
	| { readonly kind: "ul"; readonly items: readonly string[] }
	| { readonly kind: "ol"; readonly items: readonly string[] }
	| { readonly kind: "quote"; readonly text: string }
	| { readonly kind: "hr" }
	| { readonly kind: "p"; readonly text: string };

function parseBlocks(markdown: string): Block[] {
	const lines = markdown.replace(/\r\n/g, "\n").split("\n");
	const blocks: Block[] = [];
	let i = 0;
	while (i < lines.length) {
		const raw = lines[i];
		const trimmed = raw.trim();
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
				/^-{3,}$|^\*{3,}$/.test(cur)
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

export function RichPreview({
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
					<div
						className={styles.clamped}
						style={clampLines ? { WebkitLineClamp: clampLines } : undefined}
					>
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
					case "p":
						return (
							<p className={styles.para} key={idx}>
								{renderInline(block.text, `p-${idx}`)}
							</p>
						);
				}
			})}
		</div>
	);
}
