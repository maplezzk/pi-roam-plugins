// The conversation navigation rail's vertical alignment in a real browser: the step line, the search button and
// the settings button share one vertical axis rather than being left-aligned against each other.

import assert from "node:assert/strict";
import { it } from "node:test";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import styles from "../navigator.module.css";

function centerX(element: Element): number {
	const box = element.getBoundingClientRect();
	return (box.left + box.right) / 2;
}

it("centers the navigation step rail on the search and settings buttons", async () => {
	const page = await componentPage({ as: "owner" });
	page.render(
		<div className={styles.scope}>
			<nav className={styles.rail} aria-label="Navigation">
				<button className={styles.searchTrigger} data-rail-search="" type="button">
					S
				</button>
				<div className={styles.divider} />
				<div className={styles.ticks}>
					<a className={styles.tick} data-rail-step="" href="#1">
						<span />
					</a>
					<a className={styles.tick} href="#2">
						<span />
					</a>
				</div>
				<button className={`${styles.iconButton} ${styles.railSettings}`} data-rail-settings="" type="button">
					G
				</button>
			</nav>
		</div>,
	);
	await page.loaded();
	const search = document.querySelector("[data-rail-search]");
	const settings = document.querySelector("[data-rail-settings]");
	const step = document.querySelector("[data-rail-step] > span");
	assert.ok(search && settings && step, "search button, settings button and step line render");
	assert.ok(Math.abs(centerX(step) - centerX(search)) <= 0.5, "step line is centered on the search button");
	assert.ok(Math.abs(centerX(step) - centerX(settings)) <= 0.5, "step line is centered on the settings button");
});
