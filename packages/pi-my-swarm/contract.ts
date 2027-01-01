// Contract for `zzk.my-swarm.swarm`: a persistent Swarm coordination board inside a session,
// modeled on feishu-codex-bridge's pi-swarm contract and my-swarm gates/artifacts workflow.
// Data only: imported by server, worker, web, and tests.

import {
	arr,
	bool,
	editor,
	type IdOf,
	int,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	participant,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { mySwarmPlugin } from "./plugin.ts";
import { VALID_ARTIFACT_KINDS, VALID_GATE_STATUSES } from "./workflow.ts";

export const SwarmView = mySwarmPlugin.view("swarm");

export const WorkspaceModeSchema = oneOf("inherit", "share", "branch");
export const MemberStateSchema = oneOf("planned", "working", "idle", "done", "killed");
export const GateStatusSchema = oneOf(...VALID_GATE_STATUSES);
export const ArtifactKindSchema = oneOf(...VALID_ARTIFACT_KINDS);

export const SwarmChannelSchema = obj({
	name: str(),
	topic: str(),
	archived: bool(),
});

export const SwarmPlanSchema = obj({
	goal: obj({ title: str(), line: str() }),
	tasks: arr(obj({ worker: str(), task: str() })),
	threads: arr(obj({ id: str(), title: str(), goal: str(), tasks: arr(str()) })),
});

export const SwarmMemberSchema = obj({
	name: str(),
	group: opt(str()),
	role: opt(str()),
	model: opt(str()),
	workspaceMode: WorkspaceModeSchema,
	workspacePath: str(),
	workspaceBranch: opt(str()),
	dirtyWarning: opt(str()),
	channels: arr(str()),
	state: MemberStateSchema,
	conversation: opt(str()),
	lastReadSeq: int(),
	lastPostSeq: opt(int()),
	lastPostTime: opt(num()),
	addedAt: num(),
});

export const SwarmMentionsSchema = obj({
	members: arr(str()),
	groups: arr(str()),
	channels: arr(str()),
	all: bool(),
});

export const SwarmMessageSchema = obj({
	seq: int(),
	timestamp: num(),
	author: str(),
	channel: str(),
	text: str(),
	mentions: SwarmMentionsSchema,
});

export const SwarmGateSchema = obj({
	id: str(),
	label: str(),
	status: GateStatusSchema,
	summary: opt(str()),
	owner: opt(str()),
	updatedAt: num(),
});

export const SwarmArtifactSchema = obj({
	id: str(),
	label: str(),
	url: opt(str()),
	path: opt(str()),
	kind: opt(ArtifactKindSchema),
	updatedAt: num(),
});

export const SwarmWorkflowSchema = obj({
	workflow: opt(str()),
	phase: opt(str()),
	preset: opt(str()),
	gates: arr(SwarmGateSchema),
	artifacts: arr(SwarmArtifactSchema),
});

export const SwarmGatePatchSchema = obj({
	id: str({ min: 1, max: 48 }),
	label: opt(str({ max: 48 })),
	status: GateStatusSchema,
	summary: opt(str({ max: 120 })),
	owner: opt(str({ max: 48 })),
	updatedAt: opt(num()),
});

export const SwarmArtifactPatchSchema = obj({
	id: str({ min: 1, max: 48 }),
	label: opt(str({ max: 48 })),
	url: opt(str({ max: 500 })),
	path: opt(str({ max: 240 })),
	kind: opt(ArtifactKindSchema),
	updatedAt: opt(num()),
});

export const SwarmWorkflowPatchSchema = obj({
	workflow: opt(str({ max: 48 })),
	phase: opt(str({ max: 48 })),
	preset: opt(str({ max: 48 })),
	gates: opt(arr(SwarmGatePatchSchema)),
	artifacts: opt(arr(SwarmArtifactPatchSchema)),
});

export const PostResultSchema = obj({
	message: SwarmMessageSchema,
	wakeTargets: arr(str()),
	woken: arr(str()),
	wakeErrors: arr(obj({ target: str(), error: str() })),
});

export const ReadResultSchema = obj({
	head: int(),
	messages: arr(SwarmMessageSchema),
});

export const FinishResultSchema = obj({
	active: bool(),
	summary: union([str(), nul()]),
	members: arr(SwarmMemberSchema),
});

export const SyncMemberEntrySchema = obj({
	name: str(),
	conversation: opt(str()),
	model: opt(str()),
	archived: opt(bool()),
});

export type SwarmChannel = Static<typeof SwarmChannelSchema>;
export type SwarmPlan = Static<typeof SwarmPlanSchema>;
export type SwarmMember = Static<typeof SwarmMemberSchema>;
export type SwarmMessage = Static<typeof SwarmMessageSchema>;
export type SwarmWorkflow = Static<typeof SwarmWorkflowSchema>;
export type SwarmWorkflowPatchInput = Static<typeof SwarmWorkflowPatchSchema>;
export type SwarmStateDoc = {
	title: string;
	active: boolean;
	head: number;
	cwd: string;
	sessionId: string;
	channels: SwarmChannel[];
	plan: SwarmPlan | null;
	members: SwarmMember[];
	messages: SwarmMessage[];
	workflow: SwarmWorkflow | null;
	summary: string | null;
	updatedAt: number;
};

/** The Swarm content kind: one board per Swarm run inside a session. */
export const SwarmKind = mySwarmPlugin.thing("swarm", {
	version: 1,
	make: { atLeast: editor },
	state: {
		title: str(),
		active: bool(),
		head: int(),
		cwd: str(),
		sessionId: str(),
		channels: arr(SwarmChannelSchema),
		plan: union([SwarmPlanSchema, nul()]),
		members: arr(SwarmMemberSchema),
		messages: arr(SwarmMessageSchema),
		workflow: union([SwarmWorkflowSchema, nul()]),
		summary: union([str(), nul()]),
		updatedAt: num(),
	},
	methods: {
		configure: method(
			obj({
				title: opt(str({ min: 1, max: 120 })),
				cwd: opt(str()),
				sessionId: opt(str()),
				workflow: opt(SwarmWorkflowPatchSchema),
			}),
		),
		setTitle: method(obj({ title: str({ min: 1, max: 120 }) })),
		setPlan: method(SwarmPlanSchema),
		channelOp: method(
			obj({
				op: oneOf("create", "list", "subscribe", "unsubscribe", "archive"),
				channel: opt(str()),
				topic: opt(str()),
				name: opt(str()),
			}),
			arr(SwarmChannelSchema),
		),
		addMember: method(
			obj({
				name: str({ min: 1, max: 48 }),
				brief: str({ min: 1 }),
				group: opt(str()),
				role: opt(str()),
				model: opt(str()),
				workspaceMode: WorkspaceModeSchema,
				workspacePath: str(),
				workspaceBranch: opt(str()),
				dirtyWarning: opt(str()),
				channels: opt(arr(str())),
				conversation: opt(str()),
			}),
			obj({ member: SwarmMemberSchema, briefSeq: int() }),
		),
		bindMember: method(
			obj({
				name: str({ min: 1, max: 48 }),
				conversation: opt(str()),
				model: opt(str()),
				state: opt(MemberStateSchema),
			}),
			union([SwarmMemberSchema, nul()]),
		),
		syncMembers: method(obj({ entries: arr(SyncMemberEntrySchema) }), int()),
		killMember: method(obj({ name: str({ min: 1, max: 48 }) }), union([SwarmMemberSchema, nul()])),
		post: method(
			obj({
				author: str({ min: 1, max: 48 }),
				channel: opt(str()),
				text: str({ min: 1, max: 8000 }),
				noWake: opt(bool()),
			}),
			PostResultSchema,
		),
		readBoard: method(
			obj({
				since: opt(int({ min: 0 })),
				limit: opt(int({ min: 1, max: 500 })),
				channel: opt(str()),
				viewer: opt(str()),
				alertsOnly: opt(bool()),
			}),
			ReadResultSchema,
		),
		updateMeta: method(SwarmWorkflowPatchSchema, union([SwarmWorkflowSchema, nul()])),
		finish: method(
			obj({
				summary: opt(str({ max: 2000 })),
				reason: opt(oneOf("done", "stopped")),
			}),
			FinishResultSchema,
		),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: [
				"title",
				"active",
				"head",
				"cwd",
				"sessionId",
				"channels",
				"plan",
				"members",
				"messages",
				"workflow",
				"summary",
				"updatedAt",
				"readBoard",
			],
			atLeast: viewer,
		},
		write: {
			label: messages.message("tickWrite"),
			gives: ["read", "post", "updateMeta", "bindMember", "syncMembers"],
			atLeast: participant,
		},
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "write", "configure", "setTitle", "setPlan", "channelOp", "addMember", "killMember", "finish"],
			atLeast: editor,
		},
	},
	input: obj({
		title: opt(str({ max: 120 })),
		cwd: opt(str()),
		sessionId: opt(str()),
		preset: opt(str({ max: 48 })),
	}),
});

export type SwarmId = IdOf<typeof SwarmKind>;
export const SwarmId = str<SwarmId>();
