// Server integration tests for `SwarmKind`: preset seeding, member brief, @mention routing,
// monotonic workflow metadata, viewer permission boundary, and finish transition.

import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { SwarmKind } from "../contract.ts";
import { mySwarmPlugin } from "../plugin.ts";
import swarmServer from "../server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let k: KindServer<typeof SwarmKind>;
beforeEach(async () => {
	k = await kindServer({ name: mySwarmPlugin.name, root: ROOT, server: swarmServer }, SwarmKind, context);
});
afterEach(() => k.close());

it("seeds dev-e2e gates, tracks members/messages/meta, and finishes cleanly for an Editor", async () => {
	const lead = await k.person("Lead");
	const swarm = await k.thingIn(k.pi, "Demo Swarm", { title: "Demo Swarm", preset: "dev-e2e" });
	await k.role(k.pi, swarm, { kind: "person", person: lead.person }, "editor");

	await k.holding(lead, k.pi, swarm, async (ref, ctx) => {
		await until(ref.title!, (t) => t === "Demo Swarm", within("initial title", ctx));
		await until(ref.workflow!, (wf) => wf?.gates.length === 6, within("seeded dev-e2e gates", ctx));

		const added = await ref.addMember!(
			{
				name: "slice-a",
				brief: "Implement parser changes",
				workspaceMode: "inherit",
				workspacePath: "/tmp/demo",
			},
			ctx,
		);
		assert.equal(added.member.name, "slice-a");
		assert.equal(added.briefSeq, 1);

		const posted = await ref.post!(
			{ author: "slice-a", text: "@coordinator finished parser slice", noWake: true },
			ctx,
		);
		assert.deepEqual(posted.wakeTargets, ["coordinator"]);
		assert.equal(posted.message.seq, 2);

		const readOut = await ref.readBoard!({ since: 1, viewer: "coordinator" }, ctx);
		assert.equal(readOut.head, 2);
		assert.equal(readOut.messages.length, 1);
		assert.equal(readOut.messages[0]?.author, "slice-a");

		const meta = await ref.updateMeta!(
			{
				phase: "code-review",
				gates: [{ id: "plan", status: "passed", summary: "Plan ready" }],
				artifacts: [{ id: "plan", label: "Plan", path: "/tmp/plan.md", kind: "plan" }],
			},
			ctx,
		);
		assert.equal(meta?.gates.find((g) => g.id === "plan")?.status, "passed");
		assert.equal(meta?.gates.find((g) => g.id === "plan")?.label, "建区与计划");
		assert.equal(meta?.artifacts.length, 1);

		const finished = await ref.finish!({ summary: "All slices merged", reason: "done" }, ctx);
		assert.equal(finished.active, false);
		assert.equal(finished.summary, "All slices merged");
		assert.equal(finished.members[0]?.state, "done");
	});
});

it("lets a Viewer read the swarm but hides write/edit methods", async () => {
	const viewer = await k.person("Viewer");
	const swarm = await k.thingIn(k.pi, "Readonly Swarm", { title: "Readonly Swarm" });
	await k.role(k.pi, swarm, { kind: "person", person: viewer.person }, "viewer");

	await k.holding(viewer, k.pi, swarm, async (ref, ctx) => {
		assert.equal(ref.post, undefined);
		assert.equal(ref.addMember, undefined);
		assert.equal(ref.finish, undefined);
		await until(ref.title!, (t) => t === "Readonly Swarm", within("readonly title", ctx));
	});
});
