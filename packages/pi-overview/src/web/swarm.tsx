// Shows `zzk.my-swarm` boards inside the Overview card, right between Side threads and Lineage.
// Self-contained full contract mirror so `pi-overview` keeps working gracefully when `zzk.my-swarm` is disabled.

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
	plugin,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import {
	DockToRightIcon,
	ErrorLine,
	GroupIcon,
	plugin as webPlugin,
	useMessages,
	useThing,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { messages } from "../messages.ts";
import { useCard } from "./context.ts";
import styles from "./overview.module.css";
import { Row } from "./ui.tsx";

const mySwarmPlugin = plugin("zzk.my-swarm");
const mySwarmWeb = webPlugin("zzk.my-swarm");

const WorkspaceModeSchema = oneOf("inherit", "share", "branch");
const GateStatusSchema = oneOf("pending", "running", "passed", "blocked", "failed", "skipped", "not_applicable");
const ArtifactKindSchema = oneOf("doc", "mr", "plan", "evidence", "other");
const MemberStateSchema = oneOf("planned", "working", "idle", "done", "killed");

const SwarmChannelSchema = obj({
	name: str(),
	topic: str(),
	archived: bool(),
});

const SwarmPlanSchema = obj({
	goal: obj({ title: str(), line: str() }),
	tasks: arr(obj({ worker: str(), task: str() })),
	threads: arr(obj({ id: str(), title: str(), goal: str(), tasks: arr(str()) })),
});

const SwarmMemberSchema = obj({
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

const SwarmMentionsSchema = obj({
	members: arr(str()),
	groups: arr(str()),
	channels: arr(str()),
	all: bool(),
});

const SwarmMessageSchema = obj({
	seq: int(),
	timestamp: num(),
	author: str(),
	channel: str(),
	text: str(),
	mentions: SwarmMentionsSchema,
});

const SwarmGateSchema = obj({
	id: str(),
	label: str(),
	status: GateStatusSchema,
	summary: opt(str()),
	owner: opt(str()),
	updatedAt: num(),
});

const SwarmArtifactSchema = obj({
	id: str(),
	label: str(),
	url: opt(str()),
	path: opt(str()),
	kind: opt(ArtifactKindSchema),
	updatedAt: num(),
});

const SwarmWorkflowSchema = obj({
	workflow: opt(str()),
	phase: opt(str()),
	preset: opt(str()),
	gates: arr(SwarmGateSchema),
	artifacts: arr(SwarmArtifactSchema),
});

const SwarmGatePatchSchema = obj({
	id: str({ min: 1, max: 48 }),
	label: opt(str({ max: 48 })),
	status: GateStatusSchema,
	summary: opt(str({ max: 120 })),
	owner: opt(str({ max: 48 })),
	updatedAt: opt(num()),
});

const SwarmArtifactPatchSchema = obj({
	id: str({ min: 1, max: 48 }),
	label: opt(str({ max: 48 })),
	url: opt(str({ max: 500 })),
	path: opt(str({ max: 240 })),
	kind: opt(ArtifactKindSchema),
	updatedAt: opt(num()),
});

const SwarmWorkflowPatchSchema = obj({
	workflow: opt(str({ max: 48 })),
	phase: opt(str({ max: 48 })),
	preset: opt(str({ max: 48 })),
	gates: opt(arr(SwarmGatePatchSchema)),
	artifacts: opt(arr(SwarmArtifactPatchSchema)),
});

const PostResultSchema = obj({
	message: SwarmMessageSchema,
	wakeTargets: arr(str()),
	woken: arr(str()),
	wakeErrors: arr(obj({ target: str(), error: str() })),
});

const ReadResultSchema = obj({
	head: int(),
	messages: arr(SwarmMessageSchema),
});

const FinishResultSchema = obj({
	active: bool(),
	summary: union([str(), nul()]),
	members: arr(SwarmMemberSchema),
});

const SyncMemberEntrySchema = obj({
	name: str(),
	conversation: opt(str()),
	model: opt(str()),
	archived: opt(bool()),
});

/** Exact read-only mirror of `zzk.my-swarm`'s `SwarmKind` contract so Chord fingerprints match. */
const SwarmKind = mySwarmPlugin.thing("swarm", {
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
			label: messages.message("itemSwarm"),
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
			label: messages.message("itemSwarm"),
			gives: ["read", "post", "updateMeta", "bindMember", "syncMembers"],
			atLeast: participant,
		},
		edit: {
			label: messages.message("itemSwarm"),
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

type SwarmId = IdOf<typeof SwarmKind>;
const SwarmPane = mySwarmWeb.sidePart<SwarmId | undefined>("pane");
const READ_FIELDS = ["title", "active", "members", "workflow"] as const;

export function SwarmSection() {
	const { of } = useCard();
	return of.kind === "session" ? <SessionSwarms session={of.session} /> : null;
}

function SessionSwarms({ session }: { readonly session: Parameters<typeof useThings>[0] }) {
	const list = useThings(session, { kind: SwarmKind });
	if (list.kind !== "ready" || list.rows.length === 0) return null;
	const latest = list.rows.at(-1)!;
	return <SwarmCard session={session} swarm={latest.thing} total={list.rows.length} />;
}

function SwarmCard({
	session,
	swarm,
	total,
}: {
	readonly session: Parameters<typeof useThings>[0];
	readonly swarm: SwarmId;
	readonly total: number;
}) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const held = useThing(SwarmKind, session, swarm, READ_FIELDS);
	const openBoard = side === undefined ? undefined : () => side.open(SwarmPane, swarm);

	if (held.kind === "loading") return null;
	if (held.kind === "failed") {
		return (
			<>
				<div className={styles.heading}>
					<span>{t("itemSwarm")}</span>
				</div>
				<ErrorLine text={held.error} />
			</>
		);
	}
	if (held.kind !== "ready") return null;

	const { title, active, members, workflow } = held.held.data;
	const gates = workflow?.gates.filter((gate) => gate.status !== "not_applicable") ?? [];
	const passedGates = gates.filter((gate) => gate.status === "passed").length;
	const gateText = gates.length > 0 ? `${passedGates}/${gates.length}` : undefined;
	const visibleMembers = members.filter((member) => member.state !== "killed");
	const workingCount = visibleMembers.filter((member) => member.state === "working").length;

	const heading =
		workingCount > 0
			? t("swarmRunning", workingCount, gateText ?? "")
			: gateText !== undefined
				? t("swarmProgress", gateText)
				: total > 1
					? t("swarmCount", total)
					: t("itemSwarm");

	const boardTrailing = active
		? gateText ?? (total > 1 ? `${total}` : null)
		: t("swarmEnded");

	return (
		<>
			<div className={styles.heading}>
				<span>{heading}</span>
				{openBoard === undefined ? null : (
					<button
						aria-label={t("swarmOpen")}
						className={styles.small}
						onClick={openBoard}
						title={t("swarmOpen")}
						type="button"
					>
						<DockToRightIcon />
					</button>
				)}
			</div>
			<Row
				onPress={openBoard}
				trailing={
					active && workingCount > 0 ? (
						<span
							aria-label={heading}
							className={styles.agySpinner}
							data-session-mark="working"
							role="img"
							title={heading}
						>
							<span />
							<span />
							<span />
							<span />
						</span>
					) : (
						<span className={styles.count}>{boardTrailing}</span>
					)
				}
			>
				{title.trim() || t("itemSwarm")}
			</Row>
			{visibleMembers.map((member) => {
				const working = member.state === "working";
				const statusLabel =
					member.state === "working"
						? t("swarmMemberWorking")
						: member.state === "done"
							? t("swarmMemberDone")
							: member.state === "planned"
								? t("swarmMemberPlanned")
								: t("swarmMemberIdle");
				return (
					<Row
						key={member.name}
						onPress={openBoard}
						trailing={
							working ? (
								<span
									aria-label={statusLabel}
									className={styles.agySpinner}
									data-session-mark="working"
									role="img"
									title={statusLabel}
								>
									<span />
									<span />
									<span />
									<span />
								</span>
							) : (
								<span className={styles.count}>{statusLabel}</span>
							)
						}
					>
						{member.name}
					</Row>
				);
			})}
			{total > 1 ? (
				<Row icon={<GroupIcon />} onPress={openBoard} trailing={<span className={styles.count}>{total}</span>}>
					{t("swarmBoards")}
				</Row>
			) : null}
		</>
	);
}
