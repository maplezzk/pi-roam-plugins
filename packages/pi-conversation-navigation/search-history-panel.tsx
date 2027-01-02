import { Button } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { type Ref, useState } from "react";
import type { SearchTerm } from "./contract.ts";
import { Icon } from "./icons.tsx";
import { messages } from "./messages.ts";
import styles from "./navigator.module.css";

export function SearchHistoryPanel({
	terms,
	onPick,
	onClear,
	selected,
	onSelect,
	listRef,
}: {
	terms: readonly SearchTerm[];
	onPick(query: string): void;
	onClear(): void;
	selected: number;
	onSelect(index: number): void;
	listRef: Ref<HTMLDivElement>;
}) {
	const { t } = useMessages(messages);
	const [confirming, setConfirming] = useState(false);
	return (
		<section className={styles.queryHistory} data-search-history="" aria-label={t("searchHistoryTitle")}>
			<div className={styles.historyHeading}>
				<h3>{t("searchHistoryTitle")}</h3>
				<p>{t("searchHistoryHint")}</p>
				{confirming && terms.length ? (
					<fieldset className={styles.confirmLine} aria-label={t("clearSearchHistory")}>
						<span>{t("clearSearchHistoryPrompt")}</span>
						<Button type="button" hierarchy="tertiary" onClick={() => setConfirming(false)}>
							{t("cancel")}
						</Button>
						<Button
							type="button"
							hierarchy="secondary"
							semantic="negative"
							data-search-history-confirm=""
							onClick={() => {
								setConfirming(false);
								onClear();
							}}
						>
							{t("clearSearchHistory")}
						</Button>
					</fieldset>
				) : (
					<Button
						type="button"
						hierarchy="tertiary"
						semantic="negative"
						data-search-history-clear=""
						disabled={!terms.length}
						onClick={() => setConfirming(true)}
					>
						{t("clearSearchHistory")}
					</Button>
				)}
			</div>
			<div ref={listRef} className={styles.historyTerms}>
				{terms.map((term, index) => (
					<div key={term.query} className={styles.historyTerm} data-selected={selected === index ? "" : undefined}>
						<button
							type="button"
							data-history-index={index}
							aria-current={selected === index ? "true" : undefined}
							onPointerMove={() => onSelect(index)}
							onClick={() => onPick(term.query)}
						>
							<Icon name="history" />
							<span>{term.query}</span>
							<Icon name="arrow" />
						</button>
					</div>
				))}
				{!terms.length && (
					<div className={styles.empty}>
						<Icon name="history" />
						<p>{t("noSearchHistory")}</p>
						<span>{t("noSearchHistoryHint")}</span>
					</div>
				)}
			</div>
		</section>
	);
}
