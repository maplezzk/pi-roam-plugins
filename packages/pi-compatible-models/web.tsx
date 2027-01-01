import { Button, CodeSnippet, Collapsible, CopyButton, Form, Notice, Search, Stack, Text } from "@earendil-works/elanor-react";
import { type Context, defineFacet, type InputOf, Translations } from "@earendil-works/pi-roam/v1";
import { type AttemptId, flowOf } from "@earendil-works/pi-roam/v1/auth";
import { COMPATIBLE_APIS, type CompatibleApi, type ModelId, type ModelInfo } from "@earendil-works/pi-roam/v1/providers";
import {
	ActionRow,
	ArrowBackIcon,
	CheckRow,
	CodeIcon,
	ConfirmPopover,
	ErrorLine,
	ExpandLessIcon,
	ExpandMoreIcon,
	InputRow,
	type MakeProps,
	NeurologyIcon,
	PickRow,
	RefreshIcon,
	RowHeading,
	RowList,
	RowNote,
	RowSheet,
	SwitchRow,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMakeState,
	useMessages,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { SignInForm } from "@earendil-works/pi-roam/v1/web/auth";
import { ModelsRefreshedRow, PromptCacheSettings } from "@earendil-works/pi-roam/v1/web/providers";
import { useEffect, useMemo, useState } from "react";
import { isHttpUrl } from "./catalog-fetch.ts";
import {
	CompatibleModelsKind,
	type CustomModelSchema,
	type EndpointConfigView,
	type EndpointModelView,
	type OverridePatch,
} from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./web.module.css";

const STATUS_READ = ["info"] as const;
const SETTINGS_READ = ["info", "models", "modelsRefreshedAt", "promptCache", "lastError"] as const;
const SEARCH_FROM = 12;

function hostOf(address: string): string | undefined {
	return isHttpUrl(address) ? new URL(address).host || undefined : undefined;
}

function EndpointMake({ onState, blocked }: MakeProps<InputOf<typeof CompatibleModelsKind>>) {
	const { t } = useMessages(messages);
	const flow = flowOf(CompatibleModelsKind);
	const [address, setAddress] = useState("");
	const [api, setApi] = useState<CompatibleApi>(COMPATIBLE_APIS[0]);
	const [modelsUrl, setModelsUrl] = useState("");
	const [authHeader, setAuthHeader] = useState(false);
	const [done, setDone] = useState<AttemptId | undefined>(undefined);

	const trimmedAddress = address.trim();
	const trimmedModelsUrl = modelsUrl.trim();
	const host = hostOf(trimmedAddress);
	const validModelsUrl = trimmedModelsUrl === "" || isHttpUrl(trimmedModelsUrl);

	useMakeState(
		onState,
		() => {
			if (host === undefined) return { kind: "missing", line: t("checkAddress") };
			if (!validModelsUrl) return { kind: "missing", line: t("checkModelsUrl") };
			if (done === undefined) return { kind: "missing", line: t("finishSignIn") };
			return {
				kind: "ready",
				input: {
					connection: {
						api,
						baseUrl: trimmedAddress,
						...(trimmedModelsUrl === "" ? {} : { modelsUrl: trimmedModelsUrl }),
						...(authHeader ? { authHeader: true } : {}),
					},
					attempt: done,
				},
				name: host,
			};
		},
		[api, authHeader, done, host, t, trimmedAddress, trimmedModelsUrl, validModelsUrl],
	);

	return (
		<div data-zzk-compatible-models-make={blocked ? "blocked" : ""} inert={blocked}>
			<RowList>
				<InputRow
					label={t("address")}
					onChange={setAddress}
					placeholder="http://localhost:11434/v1"
					value={address}
				/>
				<PickRow
					label={t("api")}
					onPick={setApi}
					presentation="dropdown"
					options={COMPATIBLE_APIS.map((value) => ({ value, label: value }))}
					value={api}
				/>
				<InputRow
					label={t("modelsUrl")}
					onChange={setModelsUrl}
					placeholder="Optional"
					value={modelsUrl}
				/>
				<SwitchRow
					checked={authHeader}
					description={t("authHeaderHint")}
					label={t("authHeader")}
					onChange={setAuthHeader}
				/>
			</RowList>
			<RowNote>{t("modelsUrlHint")}</RowNote>
			<RowNote>{t("anyKeyHint")}</RowNote>
			<SignInForm
				flow={flow}
				name={t("providerName")}
				onDone={setDone}
				onUndone={() => setDone(undefined)}
				press="choices"
			/>
		</div>
	);
}

function EndpointStatus({ held }: ThingSettingsProps<typeof CompatibleModelsKind, typeof STATUS_READ>) {
	const { t } = useMessages(messages);
	const { info } = held.data;
	const status =
		info.status === "signInAgain"
			? t("signInNeeded")
			: t("signedInHow", t("methodApiKey"));
	return (
		<Text data-zzk-compatible-models-status={info.status}>
			<span className={styles.dot} data-ok={info.status === "signedIn" ? "" : undefined} />
			{status}
		</Text>
	);
}

type ModelEntryRow = {
	readonly id: string;
	readonly name: string;
	readonly hidden: boolean;
	readonly custom: boolean;
};

function EndpointSettings({
	thing,
	held,
	readOnly,
}: ThingSettingsProps<typeof CompatibleModelsKind, typeof SETTINGS_READ>) {
	const { t } = useMessages(messages);
	const flow = flowOf(CompatibleModelsKind);
	const { info, models, modelsRefreshedAt, promptCache, lastError } = held.data;
	const manage = readOnly ? undefined : held.can.manage;
	const configure = readOnly ? undefined : held.can.configure;
	const config = useWatch(held.can.configure?.config);
	const refreshing = useAction(manage);
	const reauth = useAction(manage);

	const refresh =
		modelsRefreshedAt.kind === "none" || manage?.refreshModels === undefined
			? undefined
			: {
					run: () => void refreshing.run((ctx) => manage.refreshModels({}, ctx)),
					pending: refreshing.pending,
				};

	return (
		<div className={styles.settings} data-zzk-compatible-models-settings="">
			<RowList>
				<ModelsSection
					models={models.rows}
					config={config}
					providerName={info.providerName}
					inspect={held.can.configure}
					change={configure}
				/>
				<ModelsRefreshedRow refreshedAt={modelsRefreshedAt} refresh={refresh} />
			</RowList>
			<ErrorLine text={refreshing.error} />
			{lastError !== "" ? (
				<Notice.Root semantic="negative" live={false} defaultOpen>
					<Notice.Icon />
					<Notice.Title>{t("refreshFailed")}</Notice.Title>
					<Notice.Detail>
						<Collapsible.Root>
							<Collapsible.Trigger>{t("details")}</Collapsible.Trigger>
							<Collapsible.Panel>
								<Stack align="start" gap="xxSmall">
									<CodeSnippet>{lastError}</CodeSnippet>
									<CopyButton aria-label={t("details")} copiedLabel={t("copied")} value={lastError} />
								</Stack>
							</Collapsible.Panel>
						</Collapsible.Root>
					</Notice.Detail>
				</Notice.Root>
			) : null}
			{manage?.signInAgain === undefined ? null : (
				<div className={styles.again}>
					<SignInForm
						flow={flow}
						Icon={RefreshIcon}
						label={t("signInAgain")}
						name={info.providerName}
						onDone={(attempt) => void reauth.run((ctx) => manage.signInAgain({ attempt }, ctx))}
						press="row"
					/>
					<ErrorLine text={reauth.error} />
				</div>
			)}
			<PromptCacheSettings promptCache={promptCache} provider={thing} set={manage?.setPromptCache} />
			{config === undefined ? null : (
				<ConnectionSection config={config} configure={configure} />
			)}
		</div>
	);
}

type Editor = { readonly kind: "model"; readonly model: ModelId } | { readonly kind: "add" };

function ModelsSection({
	models,
	config,
	providerName,
	inspect,
	change,
}: {
	readonly models: readonly ModelInfo[];
	readonly config: EndpointConfigView | undefined;
	readonly providerName: string;
	readonly inspect: { readonly model: (args: { readonly model: ModelId }, ctx: Context) => Promise<EndpointModelView> } | undefined;
	readonly change:
		| {
				readonly setOverride: (
					args: { readonly model: ModelId; readonly patch: OverridePatch },
					ctx: Context,
				) => Promise<EndpointConfigView>;
				readonly setCustomModel: (
					args: { readonly model: ModelId; readonly definition: CustomModelSchema | null },
					ctx: Context,
				) => Promise<EndpointConfigView>;
		  }
		| undefined;
}) {
	const { t } = useMessages(messages);
	const [expanded, setExpanded] = useState(false);
	const [query, setQuery] = useState("");
	const [editor, setEditor] = useState<Editor | undefined>(undefined);

	const allRows = useMemo((): ModelEntryRow[] => {
		const hiddenSet = new Set(config?.hiddenIds ?? []);
		const customSet = new Set((config?.customModels ?? []).map((m) => m.id));
		const byId = new Map<string, ModelEntryRow>();
		for (const m of models) {
			byId.set(m.model, { id: m.model, name: m.name, hidden: false, custom: customSet.has(m.model) });
		}
		if (config !== undefined) {
			for (const id of config.catalogIds) {
				if (!byId.has(id)) {
					const overrideName = config.modelOverrides[id]?.name;
					byId.set(id, { id, name: overrideName ?? id, hidden: hiddenSet.has(id), custom: customSet.has(id) });
				}
			}
			for (const c of config.customModels) {
				if (!byId.has(c.id)) {
					byId.set(c.id, { id: c.id, name: c.name ?? c.id, hidden: hiddenSet.has(c.id), custom: true });
				}
			}
		}
		return [...byId.values()].sort((a, b) => Number(a.hidden) - Number(b.hidden) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
	}, [config, models]);

	const hiddenCount = allRows.filter((r) => r.hidden).length;
	const shownCount = allRows.length - hiddenCount;
	const q = query.trim().toLowerCase();
	const filtered = useMemo(
		() =>
			q === ""
				? allRows
				: allRows.filter((r) => r.name.toLowerCase().includes(q) || r.id.toLowerCase().includes(q)),
		[allRows, q],
	);

	if (!expanded) {
		return (
			<ValueRow
				label={t("models")}
				onChoose={() => setExpanded(true)}
				value={t("catalogCount", shownCount, allRows.length)}
			/>
		);
	}

	return (
		<>
			<ActionRow
				Icon={ExpandLessIcon}
				label={t("hideModels")}
				onChoose={() => setExpanded(false)}
			/>
			<li className={styles.models}>
				<Stack align="stretch" gap="small">
					{query !== "" || allRows.length >= SEARCH_FROM ? (
						<Search
							aria-label={t("search")}
							onChange={(event) => setQuery(event.currentTarget.value)}
							placeholder={t("search")}
							value={query}
						/>
					) : null}
					{allRows.length === 0 ? <Text>{t("noModels")}</Text> : null}
					{allRows.length > 0 && filtered.length === 0 ? <Text>{t("noneFound")}</Text> : null}
					<RowList>
						{filtered.map((row) => (
							<ValueRow
								key={row.id}
								label={row.name}
								description={row.id === row.name ? undefined : row.id}
								value={row.hidden ? t("fieldHidden") : undefined}
								onChoose={
									inspect === undefined
										? undefined
										: () => setEditor({ kind: "model", model: row.id as ModelId })
								}
							/>
						))}
					</RowList>
					{change === undefined ? null : (
						<RowList>
							<ActionRow
								label={t("addModel")}
								onChoose={() => setEditor({ kind: "add" })}
							/>
						</RowList>
					)}
				</Stack>
			</li>
			{editor === undefined ? null : (
				<RowSheet
					Icon={NeurologyIcon}
					title={
						editor.kind === "add"
							? t("addModel")
							: (allRows.find((r) => r.id === editor.model)?.name ?? editor.model)
					}
					line={providerName}
					onClose={() => setEditor(undefined)}
				>
					{({ close }) => (
						<Stack align="stretch" gap="small">
							<div>
								<Button hierarchy="tertiary" iconStart={<ArrowBackIcon />} onClick={close}>
									{t("models")}
								</Button>
							</div>
							{editor.kind === "model" && inspect !== undefined ? (
								<ModelEditorSheet
									model={editor.model}
									inspect={inspect}
									change={change}
									onRemoved={close}
								/>
							) : change !== undefined ? (
								<AddCustomModelForm change={change} onDone={close} />
							) : null}
						</Stack>
					)}
				</RowSheet>
			)}
		</>
	);
}

function ModelEditorSheet({
	model,
	inspect,
	change,
	onRemoved,
}: {
	readonly model: ModelId;
	readonly inspect: { readonly model: (args: { readonly model: ModelId }, ctx: Context) => Promise<EndpointModelView> };
	readonly change:
		| {
				readonly setOverride: (
					args: { readonly model: ModelId; readonly patch: OverridePatch },
					ctx: Context,
				) => Promise<EndpointConfigView>;
				readonly setCustomModel: (
					args: { readonly model: ModelId; readonly definition: CustomModelSchema | null },
					ctx: Context,
				) => Promise<EndpointConfigView>;
		  }
		| undefined;
	readonly onRemoved: () => void;
}) {
	const { t } = useMessages(messages);
	const reading = useAction(inspect as never);
	const saving = useAction(change as never);
	const [view, setView] = useState<EndpointModelView | undefined>(undefined);
	const { overlap } = reading;

	useEffect(() => {
		let active = true;
		void overlap((ctx) => inspect.model({ model }, ctx)).then((result) => {
			if (active && result.kind === "done") setView(result.value);
		});
		return () => {
			active = false;
		};
	}, [inspect, model, overlap]);

	const [nameDraft, setNameDraft] = useState<string>();
	const [ctxDraft, setCtxDraft] = useState<string>();
	const [maxDraft, setMaxDraft] = useState<string>();

	if (view === undefined) {
		return reading.error === undefined ? <RowNote>{t("loading")}</RowNote> : <ErrorLine text={reading.error} />;
	}

	const applyOverride = (patch: OverridePatch) => {
		if (change === undefined) return;
		void saving.run(async (ctx) => {
			await change.setOverride({ model, patch }, ctx);
			const next = await inspect.model({ model }, ctx);
			setView(next);
		});
	};

	const effective = view.effective;
	const catalog = view.catalog;

	const saveTextField = (field: "name" | "contextWindow" | "maxTokens", raw: string) => {
		if (field === "name") {
			const trimmed = raw.trim();
			if (trimmed === "") return;
			applyOverride({ name: catalog && trimmed === catalog.name ? null : trimmed });
			setNameDraft(undefined);
			return;
		}
		const n = Number(raw);
		if (!Number.isSafeInteger(n) || n <= 0) return;
		applyOverride({ [field]: catalog && n === catalog[field] ? null : n });
		if (field === "contextWindow") setCtxDraft(undefined);
		else setMaxDraft(undefined);
	};

	return (
		<Stack align="stretch" gap="small">
			<RowNote>{view.custom ? t("addedHere") : t("fromCatalog")}</RowNote>
			<RowList>
				<ValueRow label={t("fieldId")} value={effective.id} />
				<InputRow
					label={t("fieldName")}
					value={nameDraft ?? effective.name}
					onChange={setNameDraft}
					onSubmit={() => nameDraft !== undefined && saveTextField("name", nameDraft)}
					description={
						catalog && catalog.name !== effective.name ? t("defaultValue", catalog.name) : undefined
					}
					end={
						change && nameDraft !== undefined && nameDraft.trim() !== "" && nameDraft.trim() !== effective.name ? (
							<Button pending={saving.pending} onClick={() => saveTextField("name", nameDraft)}>
								{t("save")}
							</Button>
						) : undefined
					}
				/>
				<InputRow
					label={t("fieldContextWindow")}
					value={ctxDraft ?? String(effective.contextWindow)}
					onChange={setCtxDraft}
					onSubmit={() => ctxDraft !== undefined && saveTextField("contextWindow", ctxDraft)}
					description={
						catalog && catalog.contextWindow !== effective.contextWindow
							? t("defaultValue", String(catalog.contextWindow))
							: undefined
					}
					end={
						change && ctxDraft !== undefined && Number(ctxDraft) !== effective.contextWindow ? (
							<Button
								pending={saving.pending}
								disabled={!Number.isSafeInteger(Number(ctxDraft)) || Number(ctxDraft) <= 0}
								onClick={() => saveTextField("contextWindow", ctxDraft)}
							>
								{t("save")}
							</Button>
						) : undefined
					}
				/>
				<InputRow
					label={t("fieldMaxTokens")}
					value={maxDraft ?? String(effective.maxTokens)}
					onChange={setMaxDraft}
					onSubmit={() => maxDraft !== undefined && saveTextField("maxTokens", maxDraft)}
					description={
						catalog && catalog.maxTokens !== effective.maxTokens
							? t("defaultValue", String(catalog.maxTokens))
							: undefined
					}
					end={
						change && maxDraft !== undefined && Number(maxDraft) !== effective.maxTokens ? (
							<Button
								pending={saving.pending}
								disabled={!Number.isSafeInteger(Number(maxDraft)) || Number(maxDraft) <= 0}
								onClick={() => saveTextField("maxTokens", maxDraft)}
							>
								{t("save")}
							</Button>
						) : undefined
					}
				/>
				<SwitchRow
					checked={effective.reasoning}
					label={t("fieldReasoning")}
					disabled={saving.pending}
					onChange={
						change === undefined
							? undefined
							: (on) => applyOverride({ reasoning: catalog && on === catalog.reasoning ? null : on })
					}
				/>
				<SwitchRow
					checked={effective.images}
					label={t("fieldImages")}
					disabled={saving.pending}
					onChange={
						change === undefined
							? undefined
							: (on) => applyOverride({ images: catalog && on === catalog.images ? null : on })
					}
				/>
				<SwitchRow
					checked={view.hidden}
					label={t("fieldHidden")}
					disabled={saving.pending}
					onChange={change === undefined ? undefined : (on) => applyOverride({ hidden: on ? true : null })}
				/>
				<ValueRow label={t("api")} value={effective.api} />
			</RowList>
			<ErrorLine text={saving.error} />
			{view.custom && change !== undefined ? (
				<Stack align="end">
					<ConfirmPopover
						title={t("removeModel")}
						act={t("removeModel")}
						text={t("removeModelHint", effective.name)}
						trigger={
							<Button hierarchy="secondary" semantic="negative">
								{t("removeModel")}
							</Button>
						}
						onConfirm={async (ctx) => {
							await change.setCustomModel({ model, definition: null }, ctx);
							if (!ctx.abortSignal?.aborted) onRemoved();
						}}
					/>
				</Stack>
			) : null}
		</Stack>
	);
}

function AddCustomModelForm({
	change,
	onDone,
}: {
	readonly change: {
		readonly setCustomModel: (
			args: { readonly model: ModelId; readonly definition: CustomModelSchema | null },
			ctx: Context,
		) => Promise<EndpointConfigView>;
	};
	readonly onDone: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(change as never);
	const [id, setId] = useState("");
	const [name, setName] = useState("");
	const [api, setApi] = useState("");
	const [ctxWindow, setCtxWindow] = useState("");
	const [maxTokens, setMaxTokens] = useState("");
	const [reasoning, setReasoning] = useState(false);
	const [images, setImages] = useState(false);

	const parseOptInt = (raw: string): number | undefined | null => {
		if (raw.trim() === "") return undefined;
		const n = Number(raw);
		return Number.isSafeInteger(n) && n > 0 ? n : null;
	};
	const parsedCtx = parseOptInt(ctxWindow);
	const parsedMax = parseOptInt(maxTokens);
	const invalidNums = parsedCtx === null || parsedMax === null;

	const submit = async () => {
		const model = id.trim() as ModelId;
		if (action.pending || model === "" || invalidNums) return;
		const definition: CustomModelSchema = {
			id: model,
			...(name.trim() === "" ? {} : { name: name.trim() }),
			...(api === "" ? {} : { api: api as CompatibleApi }),
			...(parsedCtx === undefined ? {} : { contextWindow: parsedCtx }),
			...(parsedMax === undefined ? {} : { maxTokens: parsedMax }),
			reasoning,
			images,
		};
		const done = await action.run((ctx) => change.setCustomModel({ model, definition }, ctx));
		if (done.kind === "done") onDone();
	};

	return (
		<Form aria-label={t("addModel")} onFormSubmit={() => void submit()}>
			<Stack align="stretch" gap="small" inert={action.pending}>
				<RowList>
					<InputRow label={t("fieldId")} onChange={setId} value={id} />
					<InputRow label={t("fieldName")} onChange={setName} value={name} />
					<PickRow
						label={t("api")}
						onPick={setApi}
						presentation="dropdown"
						options={[
							{ value: "", label: t("apiInherited") },
							...COMPATIBLE_APIS.map((value) => ({ value, label: value })),
						]}
						value={api}
					/>
					<InputRow label={t("fieldContextWindow")} onChange={setCtxWindow} value={ctxWindow} />
					<InputRow label={t("fieldMaxTokens")} onChange={setMaxTokens} value={maxTokens} />
					<CheckRow checked={reasoning} label={t("fieldReasoning")} onChange={setReasoning} />
					<CheckRow checked={images} label={t("fieldImages")} onChange={setImages} />
				</RowList>
				<ErrorLine text={invalidNums ? t("positiveInteger") : action.error} />
				<Stack align="end">
					<Button type="submit" disabled={id.trim() === "" || invalidNums} pending={action.pending}>
						{t("addModel")}
					</Button>
				</Stack>
			</Stack>
		</Form>
	);
}

function ConnectionSection({
	config,
	configure,
}: {
	readonly config: EndpointConfigView;
	readonly configure:
		| {
				readonly setConnection: (
					patch: {
						readonly baseUrl?: string;
						readonly api?: CompatibleApi;
						readonly modelsUrl?: string | null;
						readonly authHeader?: boolean;
					},
					ctx: Context,
				) => Promise<EndpointConfigView>;
				readonly setHeader: (
					args: { readonly name: string; readonly value: string | null },
					ctx: Context,
				) => Promise<EndpointConfigView>;
		  }
		| undefined;
}) {
	const { t } = useMessages(messages);
	const action = useAction(configure as never);
	const [expanded, setExpanded] = useState(true);
	const [headersOpen, setHeadersOpen] = useState(false);

	const [address, setAddress] = useState<string>();
	const [api, setApi] = useState<CompatibleApi>();
	const [modelsUrl, setModelsUrl] = useState<string>();
	const shownAddress = address ?? config.baseUrl;
	const shownApi = api ?? config.api;
	const shownModelsUrl = modelsUrl ?? config.modelsUrl;

	const dirty =
		shownAddress.trim() !== config.baseUrl ||
		shownApi !== config.api ||
		shownModelsUrl.trim() !== config.modelsUrl;
	const routeChanged = shownAddress.trim() !== config.baseUrl || shownApi !== config.api;
	const validAddr = isHttpUrl(shownAddress.trim());
	const validModelsUrl = shownModelsUrl.trim() === "" || isHttpUrl(shownModelsUrl.trim());

	const save = async () => {
		if (!configure || !dirty || !validAddr || !validModelsUrl || action.pending) return;
		const done = await action.run((ctx) =>
			configure.setConnection(
				{
					baseUrl: shownAddress.trim(),
					api: shownApi,
					modelsUrl: shownModelsUrl.trim() === "" ? null : shownModelsUrl.trim(),
				},
				ctx,
			),
		);
		if (done.kind === "done") {
			setAddress(undefined);
			setApi(undefined);
			setModelsUrl(undefined);
		}
	};

	return (
		<div className={styles.config}>
			<RowHeading>{t("connection")}</RowHeading>
			<RowList>
				<ValueRow label={t("keyStored")} value={t("keyStoredValue")} />
			</RowList>
			<Collapsible.Root open={expanded} onOpenChange={setExpanded}>
				<Collapsible.Trigger
					render={<Button hierarchy="tertiary" iconEnd={expanded ? <ExpandLessIcon /> : <ExpandMoreIcon />} />}
				>
					{t("advanced")}
				</Collapsible.Trigger>
				<Collapsible.Panel keepMounted>
					<Stack align="stretch" gap="small">
						<Form aria-label={t("connection")} onFormSubmit={() => void save()}>
							<Stack align="stretch" gap="small" inert={action.pending}>
								<RowList>
									<InputRow
										label={t("address")}
										value={shownAddress}
										onChange={configure === undefined ? undefined : setAddress}
									/>
									<PickRow
										label={t("api")}
										presentation="dropdown"
										options={COMPATIBLE_APIS.map((value) => ({ value, label: value }))}
										value={shownApi}
										onPick={configure === undefined ? undefined : setApi}
									/>
									<InputRow
										label={t("modelsUrl")}
										value={shownModelsUrl}
										placeholder="Optional"
										onChange={configure === undefined ? undefined : setModelsUrl}
									/>
								</RowList>
								<RowNote>{t("modelsUrlHint")}</RowNote>
								{routeChanged ? <RowNote>{t("reauthWarning")}</RowNote> : null}
								<ErrorLine
									text={
										!validAddr
											? t("checkAddress")
											: !validModelsUrl
												? t("checkModelsUrl")
												: action.error
									}
								/>
								{configure === undefined ? null : (
									<Stack align="end">
										<Button
											type="submit"
											disabled={!dirty || !validAddr || !validModelsUrl}
											pending={action.pending}
										>
											{t("saveConnection")}
										</Button>
									</Stack>
								)}
							</Stack>
						</Form>
						<RowList>
							<SwitchRow
								checked={config.authHeader}
								description={t("authHeaderHint")}
								disabled={action.pending}
								label={t("authHeader")}
								onChange={
									configure === undefined
										? undefined
										: (on) => void action.run((ctx) => configure.setConnection({ authHeader: on }, ctx))
								}
							/>
							<ValueRow
								label={t("headers")}
								value={String(config.headers.length)}
								onChoose={() => setHeadersOpen(true)}
							/>
						</RowList>
					</Stack>
				</Collapsible.Panel>
			</Collapsible.Root>
			{headersOpen ? (
				<RowSheet Icon={CodeIcon} title={t("headers")} line={null} onClose={() => setHeadersOpen(false)}>
					{() => <HeadersEditor config={config} configure={configure} />}
				</RowSheet>
			) : null}
		</div>
	);
}

function HeadersEditor({
	config,
	configure,
}: {
	readonly config: EndpointConfigView;
	readonly configure:
		| {
				readonly setHeader: (
					args: { readonly name: string; readonly value: string | null },
					ctx: Context,
				) => Promise<EndpointConfigView>;
		  }
		| undefined;
}) {
	const { t } = useMessages(messages);
	const action = useAction(configure as never);
	const [name, setName] = useState("");
	const [value, setValue] = useState("");
	const trimmed = name.trim();
	const existing = config.headers.find((h) => h.name.toLowerCase() === trimmed.toLowerCase());

	const save = async () => {
		if (!configure || trimmed === "" || action.pending) return;
		const done = await action.run((ctx) => configure.setHeader({ name: trimmed, value }, ctx));
		if (done.kind === "done") {
			setName("");
			setValue("");
		}
	};

	return (
		<Stack align="stretch" gap="small">
			{config.headers.length === 0 ? <Text>{t("noHeaders")}</Text> : null}
			<RowList>
				{config.headers.map((h) => (
					<ValueRow
						key={h.name}
						label={h.name}
						value={h.value}
						onChoose={
							configure === undefined
								? undefined
								: () => {
										setName(h.name);
										setValue(h.value);
									}
						}
					/>
				))}
			</RowList>
			{configure === undefined ? null : (
				<Form aria-label={t("headers")} onFormSubmit={() => void save()}>
					<Stack align="stretch" gap="small" inert={action.pending}>
						<RowList>
							<InputRow label={t("headerName")} value={name} onChange={setName} />
							<InputRow label={t("headerValue")} value={value} onChange={setValue} />
						</RowList>
						<ErrorLine text={action.error} />
						<Stack align="end">
							<Stack direction="row" gap="xSmall">
								{existing === undefined ? null : (
									<Button
										hierarchy="secondary"
										semantic="negative"
										disabled={action.pending}
										onClick={() =>
											void action.run((ctx) =>
												configure.setHeader({ name: existing.name, value: null }, ctx),
											)
										}
									>
										{t("removeHeader")}
									</Button>
								)}
								<Button type="submit" disabled={trimmed === ""} pending={action.pending}>
									{t("save")}
								</Button>
							</Stack>
						</Stack>
					</Stack>
				</Form>
			)}
		</Stack>
	);
}

export default defineFacet((_host, self) => {
	thingPage(self, CompatibleModelsKind, {
		title: messages.message("kindTitle"),
		icon: NeurologyIcon,
		views: [],
		configuration: true,
		make: { component: EndpointMake },
		status: { component: EndpointStatus, read: STATUS_READ },
		settings: { component: EndpointSettings, read: SETTINGS_READ },
	});
	self.contribute(Translations, messages.translations);
});
