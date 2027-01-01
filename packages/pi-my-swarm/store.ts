// Durable server store for My Swarm boards, keyed by `SwarmId`.
// Serializes mutations per swarm and persists the serialized `SwarmStateDoc` inside SQLite via Chord tables.

import {
	eq,
	type FacetHost,
	method,
	nul,
	num,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { SwarmId, type SwarmStateDoc } from "./contract.ts";
import { mySwarmPlugin } from "./plugin.ts";

export function emptySwarmDoc(init: {
	title?: string;
	cwd?: string;
	sessionId?: string;
	workflow?: SwarmStateDoc["workflow"];
	now?: number;
}): SwarmStateDoc {
	const now = init.now ?? Date.now();
	return {
		title: init.title?.trim() || "My Swarm",
		active: true,
		head: 0,
		cwd: init.cwd?.trim() || "",
		sessionId: init.sessionId?.trim() || "",
		channels: [{ name: "main", topic: "Swarm coordination", archived: false }],
		plan: null,
		members: [],
		messages: [],
		workflow: init.workflow ?? null,
		summary: null,
		updatedAt: now,
	};
}

export function parseSwarmDoc(raw: string | undefined | null): SwarmStateDoc {
	if (!raw) return emptySwarmDoc({});
	try {
		const parsed = JSON.parse(raw) as Partial<SwarmStateDoc>;
		return {
			title: typeof parsed.title === "string" && parsed.title.trim() ? parsed.title : "My Swarm",
			active: parsed.active !== false,
			head: typeof parsed.head === "number" && Number.isInteger(parsed.head) && parsed.head >= 0 ? parsed.head : 0,
			cwd: typeof parsed.cwd === "string" ? parsed.cwd : "",
			sessionId: typeof parsed.sessionId === "string" ? parsed.sessionId : "",
			channels:
				Array.isArray(parsed.channels) && parsed.channels.length > 0
					? parsed.channels
					: [{ name: "main", topic: "Swarm coordination", archived: false }],
			plan: parsed.plan ?? null,
			members: Array.isArray(parsed.members) ? parsed.members : [],
			messages: Array.isArray(parsed.messages) ? parsed.messages : [],
			workflow: parsed.workflow ?? null,
			summary: typeof parsed.summary === "string" ? parsed.summary : null,
			updatedAt: typeof parsed.updatedAt === "number" && Number.isFinite(parsed.updatedAt) ? parsed.updatedAt : 0,
		};
	} catch {
		return emptySwarmDoc({});
	}
}

export const SwarmStore = mySwarmPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		rows: queries(obj({ doc: str(), updatedAt: num() }), { one: obj({ swarm: SwarmId }) }),
		read: method(obj({ swarm: SwarmId }), union([str(), nul()])),
		put: method(obj({ swarm: SwarmId, doc: str(), updatedAt: num() })),
		clear: method(obj({ swarm: SwarmId })),
	},
});

const SwarmRows = mySwarmPlugin.table("swarms", {
	version: 1,
	columns: { swarm: SwarmId, doc: str(), updatedAt: num() },
	key: ["swarm"],
});

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(SwarmStore, (_params, self) => {
		const table = self.table(SwarmRows);
		return {
			rows: self.queries(
				table,
				{ map: ({ doc, updatedAt }) => ({ doc, updatedAt }), reads: ["doc", "updatedAt"] },
				{ one: ({ swarm }: { swarm: SwarmId }) => query(SwarmRows).where((row) => eq(row.swarm, swarm)) },
			),
			read: ({ swarm }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(table, { swarm });
					return row?.doc ?? null;
				}, ctx),
			put: ({ swarm, doc, updatedAt }, ctx) =>
				self.tx(async (tx) => {
					const existing = await tx.get(table, { swarm });
					if (existing === undefined) tx.put(table, { swarm, doc, updatedAt });
					else tx.update(table, { swarm }, { doc, updatedAt });
					return null;
				}, ctx),
			clear: ({ swarm }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(table, { swarm });
					return null;
				}, ctx),
		};
	});
}
