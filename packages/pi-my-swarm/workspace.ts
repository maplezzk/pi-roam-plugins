// Git workspace isolation helper for `inherit`, `share` (git worktree), and `branch` (local clone).
// Modeled after feishu-codex-bridge/vendor/pi-swarm/upstream/src/workspace.ts, with safer non-destructive cleanup.

import { execFile } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { makeShortId } from "./board.ts";

const execFileAsync = promisify(execFile);

export type WorkspaceMode = "inherit" | "share" | "branch";

export interface SetupWorkspaceOptions {
	readonly mode: WorkspaceMode;
	readonly hostCwd: string;
	readonly swarmId: string;
	readonly workerName: string;
	readonly worktreeRoot?: string;
}

export interface WorkspaceSetupResult {
	readonly mode: WorkspaceMode;
	readonly workspacePath: string;
	readonly workspaceBranch?: string;
	readonly dirtyWarning?: string;
}

export type WorkspaceCleanupStatus = "none" | "missing" | "removed" | "kept_dirty" | "kept_unmerged" | "error";

export interface WorkspaceInspectResult {
	readonly mode: WorkspaceMode;
	readonly workspacePath: string;
	readonly workspaceBranch?: string;
	readonly status: WorkspaceCleanupStatus;
	readonly detail?: string;
}

/** Resolve the worktree root from env vars matching Bridge (`BRIDGE_PI_SWARM_ROOT` / `GWT_WORKTREE_ROOT` / `WORKTREE_ROOT`). */
export function resolveSwarmsRoot(env: Readonly<Record<string, string | undefined>> = process.env): string {
	const explicit = env.BRIDGE_PI_SWARM_ROOT?.trim();
	if (explicit) return explicit;
	const worktreeRoot = env.GWT_WORKTREE_ROOT?.trim() || env.WORKTREE_ROOT?.trim() || join(homedir(), "GitWorktree");
	return join(worktreeRoot, "pi-swarms");
}

async function runGit(args: string[], cwd: string): Promise<{ stdout: string; stderr: string }> {
	const result = await execFileAsync("git", args, {
		cwd,
		windowsHide: true,
		encoding: "utf-8",
	});
	return { stdout: result.stdout.trim(), stderr: result.stderr.trim() };
}

async function resolveGitRoot(cwd: string, mode: WorkspaceMode): Promise<string> {
	try {
		const { stdout } = await runGit(["rev-parse", "--show-toplevel"], cwd);
		if (!stdout) throw new Error("Empty git top-level path.");
		return stdout;
	} catch (err) {
		const detail = err instanceof Error ? err.message : String(err);
		throw new Error(`Workspace mode "${mode}" requires a git repository at "${cwd}" (${detail}).`);
	}
}

async function getDirtyWarning(repoRoot: string): Promise<string | undefined> {
	const { stdout } = await runGit(["status", "--porcelain"], repoRoot);
	if (stdout.length === 0) return undefined;
	return "Host repository has uncommitted changes; worker workspace starts from committed HEAD.";
}

/** Create or resolve a worker workspace (`inherit`, `share` worktree, or `branch` local clone). */
export async function setupWorkspace(options: SetupWorkspaceOptions): Promise<WorkspaceSetupResult> {
	if (options.mode === "inherit") {
		return { mode: "inherit", workspacePath: options.hostCwd };
	}

	const repoRoot = await resolveGitRoot(options.hostCwd, options.mode);
	try {
		await runGit(["rev-parse", "--verify", "HEAD"], repoRoot);
	} catch {
		throw new Error(`Cannot create "${options.mode}" workspace: git repository at "${repoRoot}" has no commits.`);
	}

	const shortId = makeShortId(options.swarmId);
	const root = options.worktreeRoot?.trim() || resolveSwarmsRoot();
	const workspacesRoot = join(root, shortId, "workspaces");
	mkdirSync(workspacesRoot, { recursive: true });
	const workspacePath = join(workspacesRoot, options.workerName);
	if (existsSync(workspacePath)) {
		throw new Error(`Workspace path already exists: "${workspacePath}".`);
	}
	const dirtyWarning = await getDirtyWarning(repoRoot);

	if (options.mode === "share") {
		const branch = `swarm/${shortId}/${options.workerName}`;
		await runGit(["worktree", "add", "-b", branch, workspacePath, "HEAD"], repoRoot);
		return {
			mode: "share",
			workspacePath,
			workspaceBranch: branch,
			...(dirtyWarning !== undefined ? { dirtyWarning } : {}),
		};
	}

	await runGit(["clone", "--local", repoRoot, workspacePath], repoRoot);
	let workspaceBranch: string | undefined;
	try {
		const headInfo = await runGit(["rev-parse", "--abbrev-ref", "HEAD"], workspacePath);
		if (headInfo.stdout && headInfo.stdout !== "HEAD") workspaceBranch = headInfo.stdout;
	} catch {
		// Detached HEAD clone has no branch name.
	}
	return {
		mode: "branch",
		workspacePath,
		...(workspaceBranch !== undefined ? { workspaceBranch } : {}),
		...(dirtyWarning !== undefined ? { dirtyWarning } : {}),
	};
}

/** Check whether a `share` worktree or `branch` clone is dirty or has unmerged commits relative to `hostCwd`'s HEAD. */
export async function inspectWorkspace(
	mode: WorkspaceMode,
	workspacePath: string,
	hostCwd: string,
	workspaceBranch?: string,
): Promise<WorkspaceInspectResult> {
	if (mode === "inherit") return { mode, workspacePath, status: "none" };
	if (!existsSync(workspacePath)) {
		return { mode, workspacePath, ...(workspaceBranch ? { workspaceBranch } : {}), status: "missing" };
	}
	try {
		const statusOut = await runGit(["status", "--porcelain"], workspacePath);
		if (statusOut.stdout.length > 0) {
			return {
				mode,
				workspacePath,
				...(workspaceBranch ? { workspaceBranch } : {}),
				status: "kept_dirty",
				detail: "Has uncommitted changes.",
			};
		}
		if (mode === "share" && existsSync(hostCwd)) {
			const repoRoot = (await runGit(["rev-parse", "--show-toplevel"], hostCwd)).stdout;
			const wtHead = (await runGit(["rev-parse", "HEAD"], workspacePath)).stdout;
			try {
				await runGit(["merge-base", "--is-ancestor", wtHead, "HEAD"], repoRoot);
			} catch {
				return {
					mode,
					workspacePath,
					...(workspaceBranch ? { workspaceBranch } : {}),
					status: "kept_unmerged",
					detail: "Branch HEAD is not merged into host repository HEAD.",
				};
			}
		}
		return {
			mode,
			workspacePath,
			...(workspaceBranch ? { workspaceBranch } : {}),
			status: "removed",
		};
	} catch (err) {
		return {
			mode,
			workspacePath,
			...(workspaceBranch ? { workspaceBranch } : {}),
			status: "error",
			detail: err instanceof Error ? err.message : String(err),
		};
	}
}

/** Remove a `share` worktree or `branch` clone only when it is clean and merged. Never force-deletes user work. */
export async function removeWorkspaceIfClean(
	mode: WorkspaceMode,
	workspacePath: string,
	hostCwd: string,
	workspaceBranch?: string,
): Promise<WorkspaceInspectResult> {
	const check = await inspectWorkspace(mode, workspacePath, hostCwd, workspaceBranch);
	if (check.status !== "removed") return check;

	try {
		if (mode === "share") {
			const repoRoot = (await runGit(["rev-parse", "--show-toplevel"], hostCwd)).stdout;
			await runGit(["worktree", "remove", workspacePath], repoRoot);
			await runGit(["worktree", "prune"], repoRoot);
		} else {
			rmSync(workspacePath, { recursive: true, force: false });
		}
		return check;
	} catch (err) {
		return {
			mode,
			workspacePath,
			...(workspaceBranch ? { workspaceBranch } : {}),
			status: "error",
			detail: err instanceof Error ? err.message : String(err),
		};
	}
}
