// Shows `zzk.my-swarm` boards inside the Overview card, right between Side threads and Lineage.
// Self-contained contract mirror so `pi-overview` keeps working gracefully when `zzk.my-swarm` is disabled.

import {
	arr,
	bool,
	editor,
	type IdOf,
	int,
	nul,
	num,
	obj,
	oneOf,
	opt,
	plugin,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { DockToRightIcon, GroupIcon, plugin as webPlugin, useMessages, useThing, useThings } from "@earendil-works/pi-roam/v1/web";
import { useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { messages } from "../messages.ts";
import { useCard } from "./context.ts";
import styles from "./overview.module.css";
import { Row } from "./ui.tsx";

const mySwarmPlugin = plugin("zzk.my-swarm");
const mySwarmWeb = webPlugin("zzk.my-swarm");

const GateStatusSchema = oneOf("pending", "running", "passed", "blocked", "failed", "skipped", "not_applicable");
const ArtifactKindSchema = oneOf("doc", "mr", "plan", "evidence", "other");
const MemberStateSchema = oneOf("planned", "working", "idle", "done", "killed");

const SwarmMemberSchema = obj({
	name: str(),
	group: opt(str()),
	role: opt(str()),
	model: opt(str()),
	workspaceMode: oneOf("inherit", "share", "branch"),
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

/** Minimal read-only mirror of `zzk.my-swarm`'s `SwarmKind` state shape. */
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
	methods: {},
	ticks: {
		read: {
			label: messages.message("title"),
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
			],
			atLeast: viewer,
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

	const openBoard = side === undefined ? undefined : () => side.open(SwarmPane, swarm);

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
				icon={
					<span
						className={styles.dot}
						data-state={active ? "running" : "ok"}
					/>
				}
				onPress={openBoard}
				trailing={<span className={styles.count}>{gateText ?? (total > 1 ? `${total}` : null)}</span>}
			>
				{title.trim() || t("itemSwarm")}
			</Row>
			{visibleMembers.map((member) => {
				const dotState =
					member.state === "working"
						? "running"
						: member.state === "done"
							? "ok"
							: undefined;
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
						icon={<span className={styles.dot} data-state={dotState} />}
						key={member.name}
						onPress={openBoard}
						trailing={<span className={styles.count}>{statusLabel}</span>}
					>
						{member.name}
					</Row>
				);
			})}
			{total > 1 ? (
				<Row
					icon={<GroupIcon />}
					onPress={openBoard}
					trailing={<span className={styles.count}>{total}</span>}
				>
					{t("swarmBoards")}
				</Row>
			) : null}
		</>
	);
}
