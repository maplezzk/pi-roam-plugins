// roam-test: plugins ../../node_modules/@earendil-works/pi-roam/src/api/v1/testing/faux-model-provider
// The navigation rail's bottom tick on a real conversation in a real browser: it links to and reveals the
// conversation's newest message (its last reply), not the last user prompt a message above it. Every other tick still
// links to and reveals its own prompt.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { KindName } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { type ComponentPage, componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { homePath, PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";

function App() {
	return <PageView current page={usePageView()} />;
}

const COMPOSER = '[data-composer] [data-message][contenteditable="true"]';

/** The rail's ticks, top to bottom. */
function ticks(): HTMLAnchorElement[] {
	return [...document.querySelectorAll<HTMLAnchorElement>("[data-conversation-navigator] a[data-tick-entry]")];
}

/** The transcript row of entry `entry`. */
function rowOf(entry: number): HTMLElement | null {
	return document.querySelector<HTMLElement>(`[data-transcript-scroller] [data-scroll-anchor="entry:${entry}"]`);
}

/** The entry id of the transcript row holding `text`. */
function entryOfText(text: string): number | undefined {
	for (const row of document.querySelectorAll<HTMLElement>(
		'[data-transcript-scroller] [data-scroll-anchor^="entry:"]',
	)) {
		if ((row.textContent ?? "").includes(text)) return Number(row.dataset.scrollAnchor?.slice(6));
	}
	return undefined;
}

/** The newest entry-anchored transcript row. */
function newestEntry(): number | undefined {
	const rows = document.querySelectorAll<HTMLElement>('[data-transcript-scroller] [data-scroll-anchor^="entry:"]');
	const last = rows[rows.length - 1];
	return last === undefined ? undefined : Number(last.dataset.scrollAnchor?.slice(6));
}

/** A session of its own with a scripted faux model, opened in the coding app. */
async function openSession(page: ComponentPage, script: readonly string[]): Promise<void> {
	const by = { kind: "person", person: page.person } as const;
	const provider = await page.things.make({
		kind: "pi.test-model-provider.faux" as KindName,
		workspace: page.pi,
		name: "Faux",
		input: { script: [...script] },
		by,
	});
	const session = await page.things.makeWorkspace({
		kind: SessionWorkspace.name,
		workspace: page.pi,
		name: "Rail jump",
		input: { model: { provider, model: "faux-1", thinking: "off" } },
		by,
	});
	page.render(<App />);
	await page.loaded();
	await waitFor(() => assert.ok(document.querySelector(`[data-coding-item="${session}"] [data-coding-row]`) !== null));
	await page.user.click(document.querySelector<HTMLElement>(`[data-coding-item="${session}"] [data-coding-row]`)!);
	await waitFor(() => assert.ok(document.querySelector(COMPOSER) !== null));
	await waitFor(() => assert.ok(document.querySelector("[data-transcript-scroller]") !== null));
	await page.loaded();
}

/** Waits until `element`'s box holds still over two frames (the rail re-centers as its ticks change). */
async function stillBox(element: Element): Promise<void> {
	let last = "";
	for (;;) {
		const box = element.getBoundingClientRect();
		const now = `${box.x},${box.y},${box.width},${box.height}`;
		if (now === last) return;
		last = now;
		await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
	}
}

/** Clicks the rail's tick at `index` once its box holds still. */
async function clickTick(page: ComponentPage, index: number): Promise<void> {
	const tick = ticks()[index];
	assert.ok(tick !== undefined, `tick ${index + 1} is shown`);
	await stillBox(tick);
	await page.user.click(tick);
}

/** Types `text` into the composer and sends it. */
async function send(page: ComponentPage, text: string): Promise<void> {
	const composer = document.querySelector<HTMLElement>(COMPOSER);
	assert.ok(composer !== null, "the composer is shown");
	await page.user.click(composer);
	await page.user.type(composer, text);
	await page.user.keyboard("{Enter}");
}

/** The URL path of the link's target entry, when it names entry `entry`. */
function linksTo(href: string | null, entry: number): boolean {
	return new RegExp(`~entry/${entry}(?:/|$)`).test(new URL(href ?? "", location.href).pathname);
}

it("links the bottom tick to the conversation's newest message and every other tick to its own prompt", async () => {
	const page = await componentPage({ as: "owner", address: homePath([], CodingApp) });
	await openSession(page, ["First reply", "Second reply"]);

	// Turn one: a prompt and its reply, the newest message one row below the prompt.
	await send(page, "alpha prompt");
	await waitFor(() => assert.ok(entryOfText("First reply") !== undefined));
	await waitFor(() => assert.equal(ticks().length, 1));
	const prompt1 = Number(ticks()[0]!.dataset.tickEntry);
	const reply1 = entryOfText("First reply")!;
	assert.ok(reply1 > prompt1, `the reply (${reply1}) follows its prompt (${prompt1})`);
	assert.equal(newestEntry(), reply1, "the reply is the conversation's newest message");
	// The only tick is the bottom tick: it links to the reply, not to the prompt above it.
	assert.ok(linksTo(ticks()[0]!.getAttribute("href"), reply1), "the bottom tick links to the newest message");

	// Turn two: the first tick keeps its own prompt; the bottom tick moves to the second reply.
	await send(page, "beta prompt");
	await waitFor(() => assert.ok(entryOfText("Second reply") !== undefined));
	await waitFor(() => assert.equal(ticks().length, 2));
	const prompt2 = Number(ticks()[1]!.dataset.tickEntry);
	const reply2 = entryOfText("Second reply")!;
	assert.ok(prompt2 > reply1 && reply2 > prompt2, "the second turn follows the first reply");
	assert.equal(newestEntry(), reply2, "the second reply is the conversation's newest message");
	assert.equal(Number(ticks()[0]!.dataset.tickEntry), prompt1, "a tick still names its own prompt");
	assert.ok(linksTo(ticks()[0]!.getAttribute("href"), prompt1), "the first tick links to its own prompt");
	assert.ok(linksTo(ticks()[1]!.getAttribute("href"), reply2), "the bottom tick links to the newest message");
	assert.equal(Number(ticks()[1]!.dataset.tickEntry), prompt2, "the bottom tick still names its own prompt");

	// Clicking the bottom tick reveals the newest reply, not the prompt a message above it.
	await clickTick(page, 1);
	await waitFor(() => assert.ok(new URL(location.href).pathname.endsWith(`~entry/${reply2}`)));
	await waitFor(() => assert.equal(rowOf(reply2)?.dataset.revealEntry, String(reply2)));
	const scroller = document.querySelector<HTMLElement>("[data-transcript-scroller]");
	const replyRow = rowOf(reply2);
	assert.ok(scroller !== null && replyRow !== null, "the reply row is drawn");
	const box = replyRow.getBoundingClientRect();
	const bounds = scroller.getBoundingClientRect();
	assert.ok(box.bottom > bounds.top && box.top < bounds.bottom, "the reply row is in view");

	// Clicking the first tick reveals its own prompt instead.
	await clickTick(page, 0);
	await waitFor(() => assert.ok(new URL(location.href).pathname.endsWith(`~entry/${prompt1}`)));
	await waitFor(() => assert.equal(rowOf(prompt1)?.dataset.revealEntry, String(prompt1)));
	assert.notEqual(rowOf(reply2)?.dataset.revealEntry, String(reply2), "the reply is no longer the revealed row");
});
