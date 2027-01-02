import assert from "node:assert/strict";
import test from "node:test";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { mergeEntries } from "../history.ts";

const entry = (id: number, data: string): EntryRecord =>
	({ id, conversationId: 1, kind: "pi.user", data }) as unknown as EntryRecord;

test("mergeEntries replaces in-place updates to an existing entry id", () => {
	const first = [entry(1, "original"), entry(3, "third")];
	const edited = entry(1, "edited");
	const merged = mergeEntries(first, [edited]);
	assert.notEqual(merged, first, "an in-place update returns a new array");
	assert.deepEqual(merged, [edited, entry(3, "third")]);

	// The same record objects are an idempotent no-op and keep the old array identity.
	assert.equal(mergeEntries(first, []), first);
	assert.equal(mergeEntries(first, first), first);

	// A new record object with identical content also counts as an update, so no stale copy lingers.
	const copy = entry(3, "third");
	assert.deepEqual(mergeEntries(first, [copy]), [entry(1, "original"), copy]);
});

test("mergeEntries applies overlapping pages with both new and updated entries", () => {
	const page1 = [entry(1, "a"), entry(5, "b"), entry(9, "c")];
	const updated5 = entry(5, "b edited");
	const page2 = [updated5, entry(7, "between"), { id: Number.NaN, kind: "bad" } as unknown as EntryRecord];
	const merged = mergeEntries(page1, page2);
	assert.deepEqual(
		merged.map((e) => [e.id, e.data]),
		[
			[1, "a"],
			[5, "b edited"],
			[7, "between"],
			[9, "c"],
		],
	);
});
