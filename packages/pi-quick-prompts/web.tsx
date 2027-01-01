import { contribute, type ConversationKey, defineFacet, type SessionId, Translations, uuidv7 } from "@earendil-works/pi-roam/v1";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { Components, componentOf, useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import {
	SessionComposer,
	type SessionComposerHandle,
	type SessionComposerProps,
} from "@earendil-works/pi-roam/v1/web/transcript";
import {
	type ComponentType,
	type RefObject,
	useCallback,
	useEffect,
	useImperativeHandle,
	useMemo,
	useRef,
	useState,
} from "react";
import { messages } from "./messages.ts";
import { quickPromptsPlugin } from "./plugin.ts";
import {
	DEFAULT_QUICK_PROMPTS,
	type QuickPrompt,
	type QuickPromptAction,
	QuickPromptsBusyPref,
	QuickPromptsPref,
} from "./preference.ts";
import styles from "./quick-prompts.module.css";

const NO_READ = [] as const;

function SlidersGlyph() {
	return (
		<svg aria-hidden="true" fill="none" height="14" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" viewBox="0 0 16 16" width="14">
			<path d="M2 4h8M12 4h2M2 8h3M7 8h7M2 12h6M10 12h4" />
			<circle cx="11" cy="4" r="1.2" />
			<circle cx="6" cy="8" r="1.2" />
			<circle cx="9" cy="12" r="1.2" />
		</svg>
	);
}

function FillGlyph() {
	return (
		<svg aria-hidden="true" fill="none" height="12" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7" viewBox="0 0 16 16" width="12">
			<path d="M10.5 2.5l3 3-7.5 7.5H3v-3l7.5-7.5z" />
		</svg>
	);
}

function ArrowUpGlyph() {
	return (
		<svg aria-hidden="true" fill="none" height="12" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 16 16" width="12">
			<path d="M8 12.5V3.5M4 7.5L8 3.5l4 4" />
		</svg>
	);
}

function ArrowDownGlyph() {
	return (
		<svg aria-hidden="true" fill="none" height="12" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 16 16" width="12">
			<path d="M8 3.5v9M4 8.5l4 4 4-4" />
		</svg>
	);
}

function CloseGlyph() {
	return (
		<svg aria-hidden="true" fill="none" height="12" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" viewBox="0 0 16 16" width="12">
			<path d="M4 4l8 8M12 4l-8 8" />
		</svg>
	);
}

function TrashGlyph() {
	return (
		<svg aria-hidden="true" fill="none" height="12" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7" viewBox="0 0 16 16" width="12">
			<path d="M2.5 4.5h11M6 4.5V3h4v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" />
		</svg>
	);
}

function QuickPromptsBar({
	session,
	conversation,
	composerRef,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly composerRef: RefObject<SessionComposerHandle | null>;
}) {
	const { t } = useMessages(messages);
	const [items, setItemsRaw] = usePreference(QuickPromptsPref);
	const [whenBusy, setWhenBusyRaw] = usePreference(QuickPromptsBusyPref);
	const prefAction = useAction();

	const params = useMemo(() => ({ session, conversation }), [session, conversation]);
	const hold = useHeld(AgentConversation, params, NO_READ);
	const sender = hold.kind === "ready" ? hold.held.can.send : undefined;
	const { overlap: submit } = useAction(sender);

	const [sendingId, setSendingId] = useState<string | null>(null);
	const [errorText, setErrorText] = useState<string | null>(null);
	const [open, setOpen] = useState(false);

	const setItems = useCallback(
		async (next: readonly QuickPrompt[]) => {
			setErrorText(null);
			const saved = await prefAction.overlap((ctx) => setItemsRaw(next, ctx));
			if (saved.kind === "failed") {
				setErrorText(saved.error || t("sendFailed"));
				return false;
			}
			return true;
		},
		[prefAction, setItemsRaw, t],
	);

	const setWhenBusy = useCallback(
		async (next: typeof whenBusy) => {
			setErrorText(null);
			const saved = await prefAction.overlap((ctx) => setWhenBusyRaw(next, ctx));
			if (saved.kind === "failed") setErrorText(saved.error || t("sendFailed"));
		},
		[prefAction, setWhenBusyRaw, t],
	);

	// Form state inside editor popover
	const [editingId, setEditingId] = useState<string | null>(null);
	const [draftLabel, setDraftLabel] = useState("");
	const [draftText, setDraftText] = useState("");
	const [draftAction, setDraftAction] = useState<QuickPromptAction>("send");

	const wrapRef = useRef<HTMLDivElement>(null);
	const triggerRef = useRef<HTMLButtonElement>(null);

	const resetForm = useCallback(() => {
		setEditingId(null);
		setDraftLabel("");
		setDraftText("");
		setDraftAction("send");
	}, []);

	const closePopover = useCallback(
		(restoreFocus: boolean) => {
			setOpen(false);
			resetForm();
			if (restoreFocus) triggerRef.current?.focus();
		},
		[resetForm],
	);

	useEffect(() => {
		if (!open) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				event.stopPropagation();
				closePopover(true);
			}
		};
		const onPointerDown = (event: PointerEvent) => {
			if (!wrapRef.current?.contains(event.target as Node)) closePopover(false);
		};
		document.addEventListener("keydown", onKeyDown, true);
		document.addEventListener("pointerdown", onPointerDown, true);
		return () => {
			document.removeEventListener("keydown", onKeyDown, true);
			document.removeEventListener("pointerdown", onPointerDown, true);
		};
	}, [open, closePopover]);

	const handleChipClick = useCallback(
		async (item: QuickPrompt) => {
			setErrorText(null);
			if (item.action === "fill") {
				composerRef.current?.fill(item.text);
				return;
			}
			if (sender === undefined) {
				setErrorText(t("noPermission"));
				return;
			}
			if (sendingId !== null) return;
			setSendingId(item.id);
			try {
				const result = await submit((ctx) =>
					sender.submit({ parts: [item.text], whenBusy, requestId: uuidv7() }, ctx),
				);
				if (result.kind === "failed") setErrorText(result.error || t("sendFailed"));
			} catch (err) {
				setErrorText(err instanceof Error && err.message ? err.message : t("sendFailed"));
			} finally {
				setSendingId(null);
			}
		},
		[composerRef, sender, sendingId, submit, whenBusy, t],
	);

	const startEdit = useCallback((item: QuickPrompt) => {
		setEditingId(item.id);
		setDraftLabel(item.label);
		setDraftText(item.text === item.label ? "" : item.text);
		setDraftAction(item.action);
	}, []);

	const saveForm = useCallback(async () => {
		const label = draftLabel.trim();
		if (!label) return;
		const text = draftText.trim() || label;
		let ok = false;
		if (editingId === null) {
			if (items.length >= 64) return;
			ok = await setItems([...items, { id: uuidv7(), label, text, action: draftAction }]);
		} else {
			ok = await setItems(
				items.map((row) => (row.id === editingId ? { ...row, label, text, action: draftAction } : row)),
			);
		}
		if (ok) resetForm();
	}, [draftLabel, draftText, draftAction, editingId, items, setItems, resetForm]);

	const toggleRowAction = useCallback(
		(id: string) => {
			setItems(
				items.map((row) => (row.id === id ? { ...row, action: row.action === "send" ? "fill" : "send" } : row)),
			);
		},
		[items, setItems],
	);

	const moveRow = useCallback(
		(index: number, delta: -1 | 1) => {
			const nextIndex = index + delta;
			if (nextIndex < 0 || nextIndex >= items.length) return;
			const next = [...items];
			const [moved] = next.splice(index, 1);
			if (!moved) return;
			next.splice(nextIndex, 0, moved);
			setItems(next);
		},
		[items, setItems],
	);

	const deleteRow = useCallback(
		(id: string) => {
			setItems(items.filter((row) => row.id !== id));
			if (editingId === id) resetForm();
		},
		[items, setItems, editingId, resetForm],
	);

	const resetDefaults = useCallback(() => {
		setItems([...DEFAULT_QUICK_PROMPTS]);
		resetForm();
	}, [setItems, resetForm]);

	return (
		<div className={styles.barWrap} data-zzk-quick-prompts="" ref={wrapRef}>
			{errorText === null ? null : (
				<div className={styles.error} role="alert">
					<span>{errorText}</span>
					<button
						aria-label={t("close")}
						className={styles.errorClose}
						onClick={() => setErrorText(null)}
						type="button"
					>
						<CloseGlyph />
					</button>
				</div>
			)}

			<div aria-label={t("ariaBar")} className={styles.bar} role="toolbar">
				{items.map((item) => (
					<button
						className={item.action === "fill" ? `${styles.chip} ${styles.chipFill}` : styles.chip}
						data-zzk-quick-prompt-action={item.action}
						data-zzk-quick-prompt-chip={item.id}
						disabled={sendingId === item.id}
						key={item.id}
						onClick={() => {
							void handleChipClick(item);
						}}
						title={`${item.text} — ${item.action === "fill" ? t("hintFill") : t("hintSend")}`}
						type="button"
					>
						{item.action === "fill" ? (
							<span className={styles.chipGlyph}>
								<FillGlyph />
							</span>
						) : null}
						<span className={styles.chipLabel}>{item.label}</span>
					</button>
				))}
				<button
					aria-expanded={open}
					aria-haspopup="dialog"
					aria-label={t("configure")}
					className={styles.editBtn}
					data-zzk-quick-prompts-edit=""
					onClick={() => {
						if (open) closePopover(true);
						else setOpen(true);
					}}
					ref={triggerRef}
					title={t("configure")}
					type="button"
				>
					<SlidersGlyph />
				</button>
			</div>

			{!open ? null : (
				<div aria-label={t("dialogTitle")} className={styles.popover} data-zzk-quick-prompts-dialog="" role="dialog">
					<div className={styles.popHead}>
						<h3 className={styles.popTitle}>{t("dialogTitle")}</h3>
						<div className={styles.popHeadActions}>
							<button className={styles.linkBtn} onClick={resetDefaults} type="button">
								{t("reset")}
							</button>
							<button
								aria-label={t("close")}
								className={styles.iconBtn}
								onClick={() => closePopover(true)}
								type="button"
							>
								<CloseGlyph />
							</button>
						</div>
					</div>

					<div className={styles.busyRow}>
						<span>{t("busyLabel")}</span>
						<div className={styles.segmented} role="group">
							<button
								aria-pressed={whenBusy === "steer"}
								className={whenBusy === "steer" ? `${styles.segBtn} ${styles.segBtnActive}` : styles.segBtn}
								onClick={() => {
									void setWhenBusy("steer");
								}}
								type="button"
							>
								{t("busySteer")}
							</button>
							<button
								aria-pressed={whenBusy === "followUp"}
								className={whenBusy === "followUp" ? `${styles.segBtn} ${styles.segBtnActive}` : styles.segBtn}
								onClick={() => {
									void setWhenBusy("followUp");
								}}
								type="button"
							>
								{t("busyFollowUp")}
							</button>
						</div>
					</div>

					<div className={styles.list}>
						{items.length === 0 ? (
							<p className={styles.empty}>{t("empty")}</p>
						) : (
							items.map((item, index) => (
								<div className={styles.row} key={item.id}>
									<div className={styles.rowInfo}>
										<span className={styles.rowLabel}>{item.label}</span>
										{item.text === item.label ? null : <span className={styles.rowText}>{item.text}</span>}
									</div>
									<div className={styles.rowActions}>
										<button
											className={
												item.action === "send" ? `${styles.modePill} ${styles.modePillSend}` : styles.modePill
											}
											onClick={() => {
												void toggleRowAction(item.id);
											}}
											title={item.action === "send" ? t("hintSend") : t("hintFill")}
											type="button"
										>
											{item.action === "send" ? t("modeSend") : t("modeFill")}
										</button>
										<button
											aria-label={t("edit")}
											className={styles.iconBtn}
											onClick={() => startEdit(item)}
											title={t("edit")}
											type="button"
										>
											<FillGlyph />
										</button>
										<button
											aria-label={t("moveUp")}
											className={styles.iconBtn}
											disabled={index === 0}
											onClick={() => moveRow(index, -1)}
											title={t("moveUp")}
											type="button"
										>
											<ArrowUpGlyph />
										</button>
										<button
											aria-label={t("moveDown")}
											className={styles.iconBtn}
											disabled={index === items.length - 1}
											onClick={() => moveRow(index, 1)}
											title={t("moveDown")}
											type="button"
										>
											<ArrowDownGlyph />
										</button>
										<button
											aria-label={t("delete")}
											className={`${styles.iconBtn} ${styles.iconBtnDanger}`}
											onClick={() => deleteRow(item.id)}
											title={t("delete")}
											type="button"
										>
											<TrashGlyph />
										</button>
									</div>
								</div>
							))
						)}
					</div>

					<form
						className={styles.form}
						onSubmit={(event) => {
							event.preventDefault();
							void saveForm();
						}}
					>
						<input
							className={styles.input}
							maxLength={120}
							onChange={(event) => setDraftLabel(event.target.value)}
							placeholder={t("labelPlaceholder")}
							type="text"
							value={draftLabel}
						/>
						<textarea
							className={styles.textarea}
							maxLength={20000}
							onChange={(event) => setDraftText(event.target.value)}
							placeholder={t("textPlaceholder")}
							value={draftText}
						/>
						<div className={styles.formFoot}>
							<div className={styles.segmented} role="group">
								<button
									aria-pressed={draftAction === "send"}
									className={draftAction === "send" ? `${styles.segBtn} ${styles.segBtnActive}` : styles.segBtn}
									onClick={() => setDraftAction("send")}
									type="button"
								>
									{t("modeSend")}
								</button>
								<button
									aria-pressed={draftAction === "fill"}
									className={draftAction === "fill" ? `${styles.segBtn} ${styles.segBtnActive}` : styles.segBtn}
									onClick={() => setDraftAction("fill")}
									type="button"
								>
									{t("modeFill")}
								</button>
							</div>
							<div className={styles.formButtons}>
								{editingId === null ? null : (
									<button className={styles.btnGhost} onClick={resetForm} type="button">
										{t("cancel")}
									</button>
								)}
								<button className={styles.btnPrimary} disabled={!draftLabel.trim()} type="submit">
									{editingId === null ? t("add") : t("save")}
								</button>
							</div>
						</div>
					</form>

					<p className={styles.footNote}>{t("syncedNote")}</p>
				</div>
			)}
		</div>
	);
}

function wrapComposer(BuiltIn: ComponentType<SessionComposerProps>): ComponentType<SessionComposerProps> {
	return function QuickPromptsComposer({ session, conversation, ref }: SessionComposerProps) {
		const innerRef = useRef<SessionComposerHandle | null>(null);
		useImperativeHandle(
			ref,
			(): SessionComposerHandle => ({
				quote: (quote) => innerRef.current?.quote(quote),
				insert: (value) => innerRef.current?.insert(value),
				fill: (text) => innerRef.current?.fill(text),
				get attach() {
					return innerRef.current?.attach;
				},
				pickModel: () => innerRef.current?.pickModel(),
			}),
			[],
		);
		return (
			<>
				<QuickPromptsBar composerRef={innerRef} conversation={conversation} session={session} />
				<BuiltIn conversation={conversation} ref={innerRef} session={session} />
			</>
		);
	};
}

export default defineFacet((host, self) => {
	self.contribute(Translations, messages.translations);
	contribute(host, quickPromptsPlugin.id("composer-wrap"), (s) => {
		const components = s.registry(Components);
		const ours = s.writable<readonly ReturnType<typeof componentOf>[]>([]);
		s.contribute(Components, ours);
		let theirs: ComponentType<SessionComposerProps> | undefined;
		let mine: ComponentType<SessionComposerProps> | undefined;
		const wrap = (value: typeof components.value) => {
			const found = value?.get(SessionComposer.name)?.value.component as
				| ComponentType<SessionComposerProps>
				| undefined;
			if (found === undefined || found === mine || found === theirs) return;
			theirs = found;
			mine = wrapComposer(found);
			ours.set([componentOf(SessionComposer, mine, { replaces: true })]);
		};
		wrap(components.value);
		s.on(components, ({ value }) => wrap(value));
	});
});
