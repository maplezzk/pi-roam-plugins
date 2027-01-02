import { Button, Input } from "@earendil-works/elanor-react";
import {
	ActionRow,
	ErrorLine,
	RestartAltIcon,
	RowHeading,
	RowList,
	RowNote,
	useAction,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { useRef, useState } from "react";
import { bindingConflict, chordOf, displayChord, isMacPlatform, validChord } from "./keybindings.ts";
import { messages } from "./messages.ts";
import styles from "./navigator.module.css";
import { DEFAULT_BINDINGS, type EditingBindings, EditingBindingsPreference } from "./preferences.ts";

export function ShortcutSettings() {
	const { t } = useMessages(messages);
	const [bindings, setBindings] = usePreference(EditingBindingsPreference);
	const [editing, setEditing] = useState<keyof EditingBindings>();
	const [candidate, setCandidate] = useState("");
	const [invalid, setInvalid] = useState<"duplicate" | "modifier" | undefined>();
	const recorder = useRef<HTMLInputElement>(null);
	const action = useAction();
	const rows = [
		{ id: "stash", title: t("stashCommand") },
		{ id: "line", title: t("deleteLineCommand") },
		{ id: "word", title: t("deleteWordCommand") },
		{ id: "yank", title: t("yankCommand") },
		{ id: "search", title: t("searchCommand") },
	] as const;
	function save() {
		if (!editing || !candidate || invalid) return;
		if (bindingConflict(bindings, editing, candidate)) {
			setInvalid("duplicate");
			return;
		}
		const next = { ...bindings, [editing]: candidate };
		void action.run(async (ctx) => {
			await setBindings(next, ctx);
			setEditing(undefined);
		});
	}
	return (
		<section className={styles.shortcutSettings}>
			<RowHeading>{t("editingTitle")}</RowHeading>
			<RowNote>{t("editingHint")}</RowNote>
			<RowList>
				{rows.map((row) => (
					<ValueRow
						key={row.id}
						label={row.title}
						control={
							editing === row.id ? (
								<div className={styles.shortcutRecorder}>
									<Input
										ref={recorder}
										readOnly
										aria-label={t("recordKeys")}
										placeholder={t("recordKeys")}
										value={candidate ? displayChord(candidate) : ""}
										onKeyDown={(event) => {
											event.preventDefault();
											event.stopPropagation();
											if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
											if (event.key === "Escape") {
												setEditing(undefined);
												return;
											}
											if (
												event.key === "Enter" &&
												!event.ctrlKey &&
												!event.altKey &&
												!event.metaKey &&
												!event.shiftKey
											) {
												save();
												return;
											}
											const chord = chordOf(event.nativeEvent);
											if (!chord) return;
											if (!validChord(event.nativeEvent)) {
												setInvalid("modifier");
												return;
											}
											setCandidate(chord);
											setInvalid(bindingConflict(bindings, row.id, chord) ? "duplicate" : undefined);
										}}
									/>
									<Button
										type="button"
										hierarchy="secondary"
										disabled={action.pending || !candidate || Boolean(invalid)}
										pending={action.pending}
										onClick={save}
									>
										{t("saveKey")}
									</Button>
									<Button type="button" hierarchy="tertiary" onClick={() => setEditing(undefined)}>
										{t("cancel")}
									</Button>
								</div>
							) : (
								<div className={styles.shortcutValue}>
									<kbd>{displayChord(bindings[row.id]) || t("noKey")}</kbd>
									<Button
										type="button"
										hierarchy="tertiary"
										disabled={action.pending}
										onClick={() => {
											setEditing(row.id);
											setCandidate("");
											setInvalid(undefined);
											requestAnimationFrame(() => recorder.current?.focus());
										}}
									>
										{t("changeKey")}
									</Button>
								</div>
							)
						}
					/>
				))}
			</RowList>
			<ErrorLine
				text={invalid && editing ? t(invalid === "duplicate" ? "duplicateKey" : "requireModifier") : action.error}
			/>
			<ActionRow
				Icon={RestartAltIcon}
				label={t("resetKeys")}
				disabled={action.pending}
				onChoose={() => {
					void action.run(async (ctx) => {
						await setBindings(DEFAULT_BINDINGS, ctx);
						setEditing(undefined);
					});
				}}
			/>
			{!isMacPlatform() && <p className={styles.settingsHint}>{t("browserKeysWarning")}</p>}
		</section>
	);
}
