// Pure-function tests for workflow normalization/monotonic merge, @mention routing, and real git worktree safety.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { isAlertOrDoneMessage, parseMentions, resolveWakeTargets } from "../board.ts";
import { assignWorkerPaletteIndices } from "../bee-palette.ts";
import { buildSwarmGraphSpec, layoutSwarmGraph } from "../graph.ts";
import { applySwarmSlashToMessages, parseSwarmSlashCommand, SWARM_SLASH_MARKER } from "../slash-command.ts";
import {
	BUILTIN_PRESETS,
	buildPresetInitialWorkflow,
	countGateProgress,
	mergeWorkflowMeta,
	sanitizeWorkflowUrl,
} from "../workflow.ts";
import { inspectWorkspace, removeWorkspaceIfClean, setupWorkspace } from "../workspace.ts";

describe("workflow", () => {
	it("sanitizes URLs to http/https only", () => {
		assert.equal(sanitizeWorkflowUrl("https://example.com/mr/1"), "https://example.com/mr/1");
		assert.equal(sanitizeWorkflowUrl("http://localhost:3000/report"), "http://localhost:3000/report");
		assert.equal(sanitizeWorkflowUrl("javascript:alert(1)"), undefined);
		assert.equal(sanitizeWorkflowUrl("file:///etc/passwd"), undefined);
		assert.equal(sanitizeWorkflowUrl("not-a-url"), undefined);
	});

	it("aligns dev-e2e preset with grouped code-reviewer dispatch instead of single code-verifier", () => {
		const preset = BUILTIN_PRESETS["dev-e2e"]!;
		const roleNames = preset.roles.map((r) => r.name);
		assert.ok(roleNames.includes("review-*"));
		assert.ok(!roleNames.includes("code-verifier"));
		assert.equal(preset.defaultGates.find((g) => g.id === "code-review")?.owner, "coordinator");
		assert.match(preset.briefHint ?? "", /prepare/);
		assert.match(preset.briefHint ?? "", /finalize/);
		assert.match(preset.briefHint ?? "", /≤8/);
	});

	it("merges gates monotonically and preserves existing labels when omitted", () => {
		const initial = buildPresetInitialWorkflow(BUILTIN_PRESETS["dev-e2e"]!, 1000);
		assert.equal(initial.gates.length, 6);
		assert.equal(countGateProgress(initial).passed, 0);
		assert.equal(countGateProgress(initial).applicable, 6);

		const updated = mergeWorkflowMeta(
			initial,
			{
				phase: "code-review",
				gates: [
					{ id: "plan", status: "passed", summary: "Plan approved", updatedAt: 2000 },
					{ id: "implement", status: "passed", updatedAt: 2000 },
					{ id: "code-review", status: "not_applicable", updatedAt: 2000 },
				],
				artifacts: [{ id: "mr", label: "MR !42", url: "https://gitlab.example.com/mr/42", kind: "mr", updatedAt: 2000 }],
			},
			2000,
		)!;
		assert.equal(updated.phase, "code-review");
		assert.equal(updated.gates.find((g) => g.id === "plan")?.label, "建区与计划");
		assert.equal(updated.gates.find((g) => g.id === "plan")?.status, "passed");
		const prog = countGateProgress(updated);
		assert.equal(prog.passed, 2);
		assert.equal(prog.skipped, 1);
		assert.equal(prog.applicable, 5);
		assert.equal(prog.total, 6);
		assert.equal(updated.artifacts.length, 1);

		// Older timestamp must not roll back a newer gate.
		const stale = mergeWorkflowMeta(
			updated,
			{ gates: [{ id: "plan", status: "running", updatedAt: 1500 }] },
			1500,
		)!;
		assert.equal(stale.gates.find((g) => g.id === "plan")?.status, "passed");
		assert.equal(stale.gates.find((g) => g.id === "plan")?.summary, "Plan approved");
	});
});

describe("board mentions", () => {
	const members = [
		{ name: "slice-a", group: "writers", channels: ["main", "impl"], state: "working" },
		{ name: "slice-b", group: "writers", channels: ["main"], state: "done" },
		{ name: "e2e-runner", channels: ["main", "verify"], state: "idle" },
		{ name: "old", channels: ["main"], state: "killed" },
	];

	it("parses @name, @group, @#channel, and @all", () => {
		const parsed = parseMentions(
			"cc @slice-a @writers @#verify @all @coordinator",
			new Set(members.map((m) => m.name)),
			new Set(["writers"]),
			new Set(["main", "impl", "verify"]),
		);
		assert.deepEqual(parsed.members.sort(), ["coordinator", "slice-a"]);
		assert.deepEqual(parsed.groups, ["writers"]);
		assert.deepEqual(parsed.channels, ["verify"]);
		assert.equal(parsed.all, true);

		const targets = resolveWakeTargets("slice-a", "main", parsed, members).sort();
		assert.deepEqual(targets, ["coordinator", "e2e-runner"]);
	});

	it("detects done/stopped/error alerts", () => {
		assert.equal(isAlertOrDoneMessage("[done] shipped cleanly"), true);
		assert.equal(isAlertOrDoneMessage("@coordinator [stopped] user cancelled"), true);
		assert.equal(isAlertOrDoneMessage("build failed on step 2"), true);
		assert.equal(isAlertOrDoneMessage("working on parser"), false);
	});
});

describe("swarm slash command", () => {
	it("parses /swarm variants and strips leading person sender header only", () => {
		assert.deepEqual(parseSwarmSlashCommand("/swarm"), { task: "", rawArgs: "" });
		assert.deepEqual(parseSwarmSlashCommand("/swarm 修复登录异常"), {
			task: "修复登录异常",
			rawArgs: "修复登录异常",
		});
		assert.deepEqual(parseSwarmSlashCommand("/swarm --preset dev-e2e 改造看板"), {
			preset: "dev-e2e",
			task: "改造看板",
			rawArgs: "--preset dev-e2e 改造看板",
		});
		assert.deepEqual(parseSwarmSlashCommand("/swarm --preset=dev-e2e 修复问题"), {
			preset: "dev-e2e",
			task: "修复问题",
			rawArgs: "--preset=dev-e2e 修复问题",
		});
		assert.deepEqual(
			parseSwarmSlashCommand('<sender kind="person" person="p1" name="Zzk"/>/swarm --preset dev-e2e'),
			{ preset: "dev-e2e", task: "", rawArgs: "--preset dev-e2e" },
		);
		assert.deepEqual(
			parseSwarmSlashCommand('<sender kind="person" person="p1" name="Zzk"/><chat>hi</chat>/swarm 查日志'),
			{ task: "查日志", rawArgs: "查日志" },
		);
		assert.equal(parseSwarmSlashCommand('<sender kind="subagent" conversation="c1" name="a" outcome="done"/>/swarm foo'), undefined);
		assert.equal(parseSwarmSlashCommand("/swarm-extra foo"), undefined);
		assert.equal(parseSwarmSlashCommand("请帮我看 /swarm"), undefined);
		assert.equal(parseSwarmSlashCommand("/compact"), undefined);
		assert.deepEqual(parseSwarmSlashCommand("/swarm --preset bad/name task"), {
			task: "--preset bad/name task",
			rawArgs: "--preset bad/name task",
		});
	});

	it("injects one-shot trigger instruction cleanly and idempotently on trailing user message", () => {
		const original = [
			{
				role: "user",
				content: [{ type: "text", text: '<sender kind="person" person="p1" name="Zzk"/>/swarm --preset dev-e2e 改列表' }],
			},
		];
		const updated = applySwarmSlashToMessages(original, ["s1"]);
		assert.ok(updated);
		assert.equal(original[0]!.content.length, 1);
		const blocks = updated[0]!.content as Array<{ type: string; text: string }>;
		assert.equal(blocks.length, 2);
		assert.match(blocks[1]!.text, /swarm__start/);
		assert.match(blocks[1]!.text, /"preset": "dev-e2e"|preset: "dev-e2e"/);
		assert.match(blocks[1]!.text, /s1/);
		assert.ok(blocks[1]!.text.includes(SWARM_SLASH_MARKER));

		// Idempotent on retry
		assert.equal(applySwarmSlashToMessages(updated, ["s1"]), undefined);
		// String content supported
		const strUpdated = applySwarmSlashToMessages([{ role: "user", content: "/swarm" }]);
		assert.ok(strUpdated);
		assert.match(String(strUpdated[0]!.content), /swarm__start/);
		// Non-trailing user message (after tool result) is untouched
		assert.equal(
			applySwarmSlashToMessages([
				{ role: "user", content: "/swarm" },
				{ role: "toolResult", content: "ok" },
			]),
			undefined,
		);
	});
});

describe("workspace git isolation", () => {
	it("creates share worktree, refuses deleting dirty/unmerged work, and cleans when merged", async () => {
		const tempRoot = mkdtempSync(join(tmpdir(), "my-swarm-wt-test-"));
		const repo = join(tempRoot, "repo");
		const wtRoot = join(tempRoot, "worktrees");
		try {
			execFileSync("git", ["init", "-b", "main", repo]);
			execFileSync("git", ["-C", repo, "config", "core.hooksPath", "/dev/null"]);
			execFileSync("git", ["-C", repo, "config", "user.email", "test@example.com"]);
			execFileSync("git", ["-C", repo, "config", "user.name", "Tester"]);
			writeFileSync(join(repo, "hello.txt"), "v1\n");
			execFileSync("git", ["-C", repo, "add", "."]);
			execFileSync("git", ["-C", repo, "commit", "-m", "init"]);

			const ws = await setupWorkspace({
				mode: "share",
				hostCwd: repo,
				swarmId: "swarm-12345678-test",
				workerName: "slice-a",
				worktreeRoot: wtRoot,
			});
			assert.equal(ws.mode, "share");
			assert.equal(ws.workspaceBranch, "swarm/12345678/slice-a");
			assert.equal(existsSync(ws.workspacePath), true);

			// Dirty worktree is kept.
			writeFileSync(join(ws.workspacePath, "dirty.txt"), "wip\n");
			const dirtyCheck = await removeWorkspaceIfClean("share", ws.workspacePath, repo, ws.workspaceBranch);
			assert.equal(dirtyCheck.status, "kept_dirty");
			assert.equal(existsSync(ws.workspacePath), true);

			// Committed but unmerged branch is kept.
			execFileSync("git", ["-C", ws.workspacePath, "add", "."]);
			execFileSync("git", ["-C", ws.workspacePath, "commit", "-m", "slice commit"]);
			const unmergedCheck = await inspectWorkspace("share", ws.workspacePath, repo, ws.workspaceBranch);
			assert.equal(unmergedCheck.status, "kept_unmerged");
			const keptUnmerged = await removeWorkspaceIfClean("share", ws.workspacePath, repo, ws.workspaceBranch);
			assert.equal(keptUnmerged.status, "kept_unmerged");
			assert.equal(existsSync(ws.workspacePath), true);

			// Once merged into host HEAD, cleanup succeeds.
			execFileSync("git", ["-C", repo, "merge", "--ff-only", ws.workspaceBranch!]);
			const cleaned = await removeWorkspaceIfClean("share", ws.workspacePath, repo, ws.workspaceBranch);
			assert.equal(cleaned.status, "removed");
			assert.equal(existsSync(ws.workspacePath), false);
		} finally {
			rmSync(tempRoot, { recursive: true, force: true });
		}
	});
});

describe("graph & avatars", () => {
	it("assigns deterministic sorted palette indices and builds replay graph specs with active frame edges", () => {
		const members = [
			{
				name: "worker-b",
				workspaceMode: "inherit" as const,
				workspacePath: "/tmp",
				channels: ["main"],
				state: "done" as const,
				lastReadSeq: 0,
				addedAt: 1,
			},
			{
				name: "worker-a",
				workspaceMode: "inherit" as const,
				workspacePath: "/tmp",
				channels: ["main"],
				state: "working" as const,
				lastReadSeq: 0,
				addedAt: 2,
			},
		];
		const palettes = assignWorkerPaletteIndices(members);
		assert.equal(palettes.get("worker-a"), 0);
		assert.equal(palettes.get("worker-b"), 1);

		const messages = [
			{
				seq: 1,
				timestamp: 1000,
				author: "coordinator",
				channel: "main",
				text: "@all start",
				mentions: { members: [], groups: [], channels: [], all: true },
			},
			{
				seq: 2,
				timestamp: 2000,
				author: "worker-a",
				channel: "main",
				text: "@worker-b ping",
				mentions: { members: ["worker-b"], groups: [], channels: [], all: false },
			},
		];
		const frame1 = buildSwarmGraphSpec(members, messages.slice(0, 1), true);
		assert.equal(frame1.edges.length, 2);
		assert.equal(frame1.edges.every((e) => e.allBroadcast && e.isActiveFrame), true);

		const frame2 = buildSwarmGraphSpec(members, messages, true);
		assert.equal(frame2.edges.length, 3);
		const activeEdge = frame2.edges.find((e) => e.isActiveFrame);
		assert.equal(activeEdge?.from, "worker-a");
		assert.equal(activeEdge?.to, "worker-b");
		assert.deepEqual(frame2.activeTargets, ["worker-b"]);

		const layout = layoutSwarmGraph(frame2);
		assert.equal(layout.nodes.length, 3);
		assert.equal(layout.edges.length, 3);
	});
});
