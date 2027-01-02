// Elanor look in a real browser: semantic tokens, the delayed rail reveal, tick geometry and phone touch targets.

import assert from "node:assert/strict";
import { it } from "node:test";
import { PHONE } from "@earendil-works/pi-roam/v1/testing";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import type { CSSProperties } from "react";
import styles from "../navigator.module.css";

it("keeps the rail laid out but invisible until data-rail-ready, then fades it in", async () => {
	const page = await componentPage({ as: "owner" });
	page.render(
		<div className={styles.scope}>
			<nav className={styles.rail} aria-label="Navigation" data-rail="">
				<button className={styles.searchTrigger} type="button" aria-label="Search">
					S
				</button>
				<div className={styles.divider} />
				<div className={styles.ticks}>
					<a className={styles.tick} href="#1">
						<span />
					</a>
					<a className={styles.tick} href="#2">
						<span />
					</a>
				</div>
				<button className={`${styles.iconButton} ${styles.railSettings}`} type="button" aria-label="Settings">
					G
				</button>
			</nav>
		</div>,
	);
	await page.loaded();
	const rail = document.querySelector("[data-rail]");
	assert.ok(rail, "rail renders while loading");
	const before = getComputedStyle(rail);
	assert.equal(before.visibility, "hidden", "rail stays invisible while history fills in");
	assert.equal(before.opacity, "0", "rail is transparent until ready");
	assert.ok(rail.getBoundingClientRect().width > 0, "rail still takes layout space before reveal");
	assert.notEqual(before.transitionDuration, "0s", "reveal fades in");

	rail.setAttribute("data-rail-ready", "");
	await new Promise((resolve) => setTimeout(resolve, 250));
	const after = getComputedStyle(rail);
	assert.equal(after.visibility, "visible", "rail becomes visible once ready");
	assert.equal(after.opacity, "1", "rail finishes fading in");
});

it("uses Elanor tokens, custom-property tick geometry and 44px phone touch targets", async () => {
	const page = await componentPage({ as: "owner", viewport: PHONE });
	page.render(
		<div className={styles.scope} data-look-scope="">
			<nav className={styles.rail} data-rail-ready="" aria-label="Navigation">
				<button className={styles.searchTrigger} data-search="" type="button" aria-label="Search">
					S
				</button>
				<button
					className={`${styles.iconButton} ${styles.railSettings}`}
					data-settings=""
					type="button"
					aria-label="Settings"
				>
					G
				</button>
			</nav>
			<div className={styles.tick} data-tick="" data-tick-probe="">
				<span style={{ "--tick-scale": 1.5 } as CSSProperties} />
			</div>
			<div className={styles.suggestions}>
				<button data-suggest="" type="button">
					keyword
				</button>
			</div>
			<p
				data-token-probe=""
				style={{
					color: "var(--semantic-color-text-primary)",
					fontFamily: "var(--semantic-font-family-ui)",
				}}
			>
				probe
			</p>
		</div>,
	);
	await page.loaded();
	const scope = document.querySelector("[data-look-scope]");
	const probe = document.querySelector("[data-token-probe]");
	const tick = document.querySelector("[data-tick-probe] > span");
	assert.ok(scope && probe && tick, "scope, token probe and tick render");
	assert.equal(getComputedStyle(scope).color, getComputedStyle(probe).color, "text colour follows Elanor");
	assert.equal(
		getComputedStyle(scope).fontFamily,
		getComputedStyle(probe).fontFamily,
		"font follows the Elanor UI family",
	);
	assert.equal(getComputedStyle(tick).transform, "matrix(1.5, 0, 0, 1, 0, 0)", "tick scale is a CSS custom property");
	for (const selector of ["[data-search]", "[data-settings]", "[data-suggest]"]) {
		const control = document.querySelector(selector);
		assert.ok(control, `${selector} renders`);
		const box = control.getBoundingClientRect();
		const css = getComputedStyle(control);
		assert.ok(
			box.height >= 44,
			`${selector} is a >=44px touch target (height ${box.height}, width ${box.width}, inline ${css.inlineSize}, block ${css.blockSize})`,
		);
	}
});
