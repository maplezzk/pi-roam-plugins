// Web facet for My Swarm: native Elanor session chip, per-Swarm top-level side tabs (`tabs: "each"` + `tabName`),
// launcher directory when opened without a swarm id, and full board view.

import { Button, Stack } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import {
	AddIcon,
	ErrorLine,
	GroupIcon,
	type RouteShape,
	SubdirectoryArrowRightIcon,
	type ThingViewProps,
	thingPage,
	useAction,
	useMakeIn,
	useMessages,
	useThing,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import {
	composerPart,
	SessionParts,
	type SessionPartProps,
	type SidePartProps,
	type SideTabNameProps,
	sidePart,
	type TextSourceProps,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect } from "react";
import { type SwarmId, SwarmKind, SwarmView } from "./contract.ts";
import { SwarmPane } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { mySwarmPlugin } from "./plugin.ts";
import { SWARM_SLASH_COMMANDS } from "./slash-command.ts";
import styles from "./swarm.module.css";
import { SWARM_READ_FIELDS, SwarmBoard } from "./swarm-board.tsx";
import { countGateProgress } from "./workflow.ts";

const swarmRoute: RouteShape<SwarmId | undefined> = {
	parse: (segments) => {
		const [first, ...inner] = segments;
		return { value: first ? (first as SwarmId) : undefined, inner };
	},
	format: (id) => (id ? [id] : []),
};

export default defineFacet((_host, self) => {
	thingPage(self, SwarmKind, {
		title: messages.message("kindTitle"),
		icon: GroupIcon,
		views: [
			{
				id: SwarmView,
				title: messages.message("view"),
				area: "main",
				component: SwarmScreen,
				read: SWARM_READ_FIELDS,
			},
		],
	});

	self.contribute(SessionParts, [
		{ slot: "header", part: mySwarmPlugin.id("chip"), component: SwarmHeaderChip },
		sidePart({
			token: SwarmPane,
			title: messages.message("paneTitle"),
			icon: GroupIcon,
			component: SwarmPaneView,
			route: swarmRoute,
			tabs: "each",
			tabName: SwarmTabName,
		}),
	]);

	composerPart(self, {
		slot: "suggestions",
		part: mySwarmPlugin.id("slash-commands"),
		trigger: { character: "/", position: "start" },
		completes: { kind: "text", title: messages.message("slashGroupTitle"), source: SwarmSlashSource },
	});

	self.contribute(Translations, messages.translations);
});

function SwarmSlashSource({ query, report }: TextSourceProps) {
	const { t } = useMessages(messages);
	useEffect(() => {
		const items = SWARM_SLASH_COMMANDS.map((cmd) => ({
			key: cmd.key,
			label: cmd.label,
			hint: t(cmd.hintKey),
			score: rankLabel(query, cmd.label),
			insert: cmd.insert,
		}))
			.filter((item) => item.score > 0)
			.sort((a, b) => b.score - a.score);
		report({ query, items, done: true });
	}, [query, report, t]);
	return null;
}

function SwarmScreen({ held }: ThingViewProps<typeof SwarmKind, typeof SWARM_READ_FIELDS>) {
	return <SwarmBoard held={held} />;
}

function SwarmTabName({ session, value, onName }: SideTabNameProps<SwarmId | undefined>) {
	useEffect(() => {
		if (value === undefined) onName(undefined);
	}, [value, onName]);
	return value === undefined ? null : <SwarmTabNameLive session={session} swarm={value} onName={onName} />;
}

function SwarmTabNameLive({
	session,
	swarm,
	onName,
}: {
	readonly session: SideTabNameProps<SwarmId | undefined>["session"];
	readonly swarm: SwarmId;
	readonly onName: (name: string | undefined) => void;
}) {
	const held = useThing(SwarmKind, session, swarm, ["title"]);
	const title = held.kind === "ready" ? held.held.data.title : undefined;
	useEffect(() => {
		onName(title?.trim() || undefined);
	}, [title, onName]);
	return null;
}

function SwarmHeaderChip({ session }: SessionPartProps) {
	const side = useSessionSide();
	const list = useThings(session, { kind: SwarmKind });
	const latest = list.kind === "ready" ? list.rows.at(-1) : undefined;
	if (!side || !latest) return null;
	return <SwarmHeaderChipLive session={session} swarm={latest.thing} onOpen={() => side.open(SwarmPane, latest.thing)} />;
}

function SwarmHeaderChipLive({
	session,
	swarm,
	onOpen,
}: {
	readonly session: SessionPartProps["session"];
	readonly swarm: SwarmId;
	readonly onOpen: () => void;
}) {
	const held = useThing(SwarmKind, session, swarm, ["active", "workflow", "members"]);
	let count = "";
	let active = false;
	if (held.kind === "ready") {
		active = held.held.data.active;
		const progress = countGateProgress(held.held.data.workflow);
		if (progress.applicable > 0) count = `${progress.passed}/${progress.applicable}`;
		else if (held.held.data.members.length > 0) count = `${held.held.data.members.length}`;
	}
	return (
		<button
			type="button"
			className={`${styles.chip} ${active ? styles.chipActive : ""}`}
			data-my-swarm-chip=""
			onClick={onOpen}
		>
			<GroupIcon />
			<span>Swarm</span>
			{count && <span className={styles.chipCount}>{`· ${count}`}</span>}
		</button>
	);
}

function SwarmPaneView({ session, route }: SidePartProps<SwarmId | undefined>) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const list = useThings(session, { kind: SwarmKind });
	const makeIn = useMakeIn();
	const action = useAction();

	const start = async (preset?: string) => {
		const res = await action.run((ctx) =>
			makeIn(
				session,
				SwarmKind,
				{
					name: preset === "dev-e2e" ? "My Swarm · dev-e2e" : t("presetDefaultTitle"),
					input: {
						title: preset === "dev-e2e" ? "My Swarm · dev-e2e" : t("presetDefaultTitle"),
						sessionId: session,
						...(preset ? { preset } : {}),
					},
				},
				ctx,
			),
		);
		if (res.kind === "done") {
			route.replace(res.value.thing);
		}
	};

	if (route.value !== undefined) {
		return (
			<div className={styles.shell}>
				<SwarmPaneBody session={session} swarm={route.value} />
			</div>
		);
	}

	if (list.kind === "loading") {
		return <div className={styles.shell} />;
	}

	const rows = list.kind === "ready" ? [...list.rows].reverse() : [];

	if (rows.length === 0) {
		return (
			<div className={styles.shell}>
				<div className={styles.emptyPane}>
					<div className={styles.emptyIcon}>
						<GroupIcon />
					</div>
					<div className={styles.emptyTitle}>My Swarm</div>
					<div className={styles.emptyDesc}>{t("noSwarms")}</div>
					<Stack direction="row" gap="small">
						<Button density="compact" hierarchy="primary" pending={action.pending} onClick={() => start("dev-e2e")}>
							{t("createDevE2e")}
						</Button>
						<Button density="compact" hierarchy="secondary" disabled={action.pending} onClick={() => start(undefined)}>
							{t("createBlank")}
						</Button>
					</Stack>
					<ErrorLine text={action.error} />
				</div>
			</div>
		);
	}

	return (
		<div className={styles.shell}>
			<div className={styles.launcherWrap}>
				<div className={styles.launcherHead}>
					<div className={styles.cardTitleGroup}>
						<span className={styles.darkPill}>My Swarm</span>
						<span className={styles.cardTitle}>{t("swarmsListTitle")}</span>
					</div>
					<Stack direction="row" gap="x-small">
						<Button density="compact" hierarchy="primary" pending={action.pending} onClick={() => start("dev-e2e")}>
							<Stack direction="row" gap="x-small" align="center">
								<AddIcon />
								<span>dev-e2e</span>
							</Stack>
						</Button>
						<Button density="compact" hierarchy="secondary" disabled={action.pending} onClick={() => start(undefined)}>
							{t("createBlank")}
						</Button>
					</Stack>
				</div>
				<div className={styles.launcherList}>
					{rows.map((r) => (
						<SwarmLauncherRow
							key={r.thing}
							session={session}
							swarm={r.thing}
							fallbackName={r.name}
							onOpen={() => {
								if (side) side.open(SwarmPane, r.thing);
								else route.replace(r.thing);
							}}
						/>
					))}
				</div>
				<ErrorLine text={action.error} />
			</div>
		</div>
	);
}

function SwarmLauncherRow({
	session,
	swarm,
	fallbackName,
	onOpen,
}: {
	readonly session: SidePartProps<SwarmId | undefined>["session"];
	readonly swarm: SwarmId;
	readonly fallbackName: string;
	readonly onOpen: () => void;
}) {
	const { t } = useMessages(messages);
	const held = useThing(SwarmKind, session, swarm, ["title", "active", "workflow", "members"]);
	const title = held.kind === "ready" ? held.held.data.title : fallbackName;
	const active = held.kind === "ready" ? held.held.data.active : false;
	const progress = held.kind === "ready" ? countGateProgress(held.held.data.workflow) : undefined;
	const memberCount = held.kind === "ready" ? held.held.data.members.length : 0;
	return (
		<button type="button" className={styles.launcherRow} onClick={onOpen}>
			<div className={styles.launcherRowMain}>
				<div className={styles.launcherRowTitle}>
					<span className={`${styles.stateDot} ${active ? styles.stateDotActive : styles.stateDotDone}`} />
					<span>{title}</span>
				</div>
				<div className={styles.launcherRowMeta}>
					<span className={styles.wsPill}>{t(active ? "active" : "ended")}</span>
					{progress && progress.applicable > 0 && (
						<span className={styles.wsPill}>{`${progress.passed}/${progress.applicable}`}</span>
					)}
					<span className={styles.wsPill}>{`${memberCount} ${t("kpiMembers")}`}</span>
				</div>
			</div>
			<span className={styles.launcherRowOpen}>
				<span>{t("openSwarm")}</span>
				<SubdirectoryArrowRightIcon />
			</span>
		</button>
	);
}

function SwarmPaneBody({
	session,
	swarm,
}: {
	readonly session: SidePartProps<SwarmId | undefined>["session"];
	readonly swarm: SwarmId;
}) {
	const held = useThing(SwarmKind, session, swarm, SWARM_READ_FIELDS);
	if (held.kind === "loading") {
		return <div className={styles.shell} />;
	}
	if (held.kind !== "ready") {
		return (
			<div className={styles.emptyPane}>
				<ErrorLine text={held.kind === "failed" ? held.error : held.kind} />
			</div>
		);
	}
	return <SwarmBoard held={held.held} />;
}
