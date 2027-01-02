// What stands under an answer: in the main chat, the button that starts a thread and the threads started there; in a
// thread, the button that sends the answer to the main chat.
import { IconButton, Tooltip } from "@earendil-works/elanor-react";
import {
	ArrowUpwardIcon,
	ForumIcon,
	useAction,
	useHeld,
	useMessages,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionSide, WorkingMark } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactElement, useContext, useState } from "react";
import { type LayerProps, timeOf } from "./shared/answer-foot.tsx";
import { Threads } from "./contract.ts";
import { InlineBranchStrip } from "./inline-branches.tsx";
import { messages } from "./messages.ts";
import { AreaMain, InThread, InlineBranchesEnabled, useOpenThreads } from "./own.web.ts";
import styles from "./threads.module.css";

export function ThreadsAnswerFoot(props: LayerProps) {
	const thread = useContext(InThread);
	const { BuiltIn } = props;
	const time = timeOf(props.answer);
	if (time === undefined) return <BuiltIn {...props} />;
	return thread === undefined ? <MainFoot {...props} at={time} /> : <InThreadFoot {...props} at={time} />;
}

function InThreadFoot({ at, ...props }: LayerProps & { readonly at: number }) {
	const { t } = useMessages(messages);
	const { thread, bring } = useContext(InThread)!;
	const { BuiltIn } = props;
	// What came before the fork is in the main chat already.
	if (bring === undefined || at < thread.startedAt) return <BuiltIn {...props} />;
	return (
		<BuiltIn
			{...props}
			quoteButton={
				<>
					{props.quoteButton}
					<Named label={t("bring")}>
						<IconButton
							aria-label={t("bring")}
							data-threads-bring=""
							onClick={() => bring({ time: at, text: props.answer.markdown })}
						>
							<ArrowUpwardIcon />
						</IconButton>
					</Named>
				</>
			}
		/>
	);
}

const THREADS = ["threads"] as const;

function MainFoot({ at, ...props }: LayerProps & { readonly at: number }) {
	const { t } = useMessages(messages);
	const { BuiltIn, place } = props;
	const [main] = usePageSlot(AreaMain, useSessionSide()?.area ?? "");
	const [inlineEnabled] = usePageSlot(InlineBranchesEnabled);
	const [folded, setFolded] = useState(false);
	// Not in another conversation's transcript of the same area: a subagent's.
	const session = place !== undefined && place.conversation === main ? place.session : undefined;
	const hold = useHeld(Threads, session && { session }, THREADS);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	const open = useOpenThreads();
	// The same elements around the row's buttons from the start, so that none of them is made anew later.
	if (held === undefined || open === undefined)
		return (
			<BuiltIn
				{...props}
				quoteButton={
					<>
						{props.quoteButton}
						{null}
					</>
				}
			/>
		);
	const { send } = held.can;
	const here = held.data.threads.filter(({ answer, title }) => answer === at && title !== "");
	const start = async () => {
		if (send === undefined) return;
		const started = await action.run((ctx) => send.start({ answer: at as (typeof here)[number]["answer"] }, ctx));
		if (started.kind === "done") open(started.value.conversation);
	};
	const only = here.length === 1 ? here[0] : undefined;
	const busy = here.some((thread) => thread.busy);
	const showStrip = inlineEnabled && !folded && here.length > 0 && session !== undefined;
	return (
		<>
			<BuiltIn
				{...props}
				quoteButton={
					send === undefined ? (
						<>
							{props.quoteButton}
							{null}
						</>
					) : (
						<>
							{props.quoteButton}
							<Named label={action.error ?? t("start")}>
								<IconButton
									aria-label={t("start")}
									data-threads-start=""
									disabled={action.pending}
									focusableWhenDisabled
									onClick={() => void start()}
								>
									<ForumIcon />
								</IconButton>
							</Named>
						</>
					)
				}
				timeNode={
					<>
						{here.length === 0 ? null : (
							<button
								aria-expanded={inlineEnabled ? !folded : undefined}
								className={styles.chip}
								data-threads-answer={at}
								data-threads-here={here.length}
								onClick={() => {
									if (inlineEnabled) setFolded((v) => !v);
									else open(only?.conversation);
								}}
								type="button"
							>
								<span aria-hidden="true" className={styles.chipIcon}>
									{busy ? <WorkingMark working /> : <ForumIcon />}
								</span>
								<span className={styles.chipLabel}>
									{inlineEnabled
										? `${t("count", here.length)} ${folded ? "▸" : "▾"}`
										: `${only === undefined ? t("count", here.length) : only.title}${
												busy ? ` · ${t("replying")}` : only?.closed ? ` · ${t("closedOnes")}` : ""
											}`}
								</span>
							</button>
						)}
						{props.timeNode}
						{action.error === undefined ? null : <span role="alert">{action.error}</span>}
					</>
				}
			/>
			{showStrip ? (
				<InlineBranchStrip
					canSend={send !== undefined}
					onCollapse={() => setFolded(true)}
					onOpen={(conversation) => open(conversation)}
					onStart={() => void start()}
					session={session}
					starting={action.pending}
					threads={here}
				/>
			) : null}
		</>
	);
}

function Named({ label, children }: { readonly label: string; readonly children: ReactElement }) {
	return (
		<Tooltip.Root>
			<Tooltip.Trigger render={children} />
			<Tooltip.Portal>
				<Tooltip.Positioner>
					<Tooltip.Popup>{label}</Tooltip.Popup>
				</Tooltip.Positioner>
			</Tooltip.Portal>
		</Tooltip.Root>
	);
}
