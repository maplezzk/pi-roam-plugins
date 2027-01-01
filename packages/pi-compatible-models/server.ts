import {
	type Api,
	arr,
	BACKGROUND_CONTEXT,
	type Caller,
	type Context,
	type Ctx,
	defineFacet,
	eq,
	epochOf,
	type FacetHost,
	invalid,
	type JsonValue,
	json,
	method,
	type Model,
	num,
	obj,
	type PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	reportError,
	str,
	ThingId,
	type Tx,
	unknown,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { type AttemptId, flowOf } from "@earendil-works/pi-roam/v1/auth";
import {
	COMPATIBLE_APIS,
	CompatibleApi,
	DEFAULT_PROMPT_CACHE,
	type ModelCatalog,
	ModelId,
	type ModelInfo,
	type ModelProviderInfo,
	type ModelsRefreshedAt,
	PromptCache,
	type ProviderTypeId,
} from "@earendil-works/pi-roam/v1/providers";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { type CredentialFlow, CredentialFlows, saveSignInCredential } from "@earendil-works/pi-roam/v1/server/auth";
import {
	CheckSchedule,
	ModelDefinitions,
	ModelRows,
	modelInfo,
	modelRows,
	setPromptCache,
} from "@earendil-works/pi-roam/v1/server/providers";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import {
	buildRequestHeaders,
	type ConnectionConfig,
	composeEffectiveModels,
	type CustomModelEntry,
	fetchModelsFromEndpoint,
	isHttpUrl,
	type ModelOverride,
	redactSecret,
	type StoredModelDef,
	toModelDefinitionJson,
} from "./catalog-fetch.ts";
import {
	CompatibleModelsKind,
	type ConnectionPatch,
	CustomModelSchema,
	type EndpointConfigView,
	type EndpointModelView,
	HeaderItem,
	ModelOverrideSchema,
	type OverridePatch,
} from "./contract.ts";
import { messages } from "./messages.ts";
import { compatibleModelsPlugin } from "./plugin.ts";

const PROVIDER_TYPE = "compatible-models" as ProviderTypeId;
const PROVIDER_NAME = "Compatible endpoint (/models)";
const REFRESH_INTERVAL_MS = 4 * 60 * 60 * 1000;
const RETRY_INTERVAL_MS = 15 * 60 * 1000;
const API_KEY_METHOD = "api_key";

const ConfigData = obj({
	baseUrl: str(),
	api: CompatibleApi,
	modelsUrl: str(),
	authHeader: str(), // "true" | "false"
	headers: arr(HeaderItem),
	modelOverrides: unknown(),
	customModels: arr(CustomModelSchema),
});

const CredData = obj({
	token: str(),
	status: str(), // "signedIn" | "signInAgain"
	signedBaseUrl: str(),
	signedApi: CompatibleApi,
});

const CatalogData = obj({
	models: arr(unknown()),
	checkedAt: num(),
	lastError: str(),
});

const Configs = compatibleModelsPlugin.table("configs", {
	version: 1,
	columns: { thing: ThingId, data: json(ConfigData, { version: 1 }) },
	key: ["thing"],
});

const Credentials = compatibleModelsPlugin.table("credentials", {
	version: 1,
	columns: { thing: ThingId, data: json(CredData, { version: 1 }) },
	key: ["thing"],
});

const Catalogs = compatibleModelsPlugin.table("catalogs", {
	version: 1,
	columns: { thing: ThingId, data: json(CatalogData, { version: 1 }) },
	key: ["thing"],
});

type ConfigRecord = {
	readonly baseUrl: string;
	readonly api: CompatibleApi;
	readonly modelsUrl: string;
	readonly authHeader: boolean;
	readonly headers: readonly { readonly name: string; readonly value: string }[];
	readonly modelOverrides: Readonly<Record<string, ModelOverride>>;
	readonly customModels: readonly CustomModelEntry[];
};

type CredRecord = {
	readonly token: string;
	readonly status: "signedIn" | "signInAgain";
	readonly signedBaseUrl: string;
	readonly signedApi: CompatibleApi;
};

type CatalogRecord = {
	readonly models: readonly StoredModelDef[];
	readonly checkedAt: number;
	readonly lastError: string;
};

const EMPTY_CATALOG: CatalogRecord = { models: [], checkedAt: 0, lastError: "" };

const PromptCacheValue = compatibleModelsPlugin.thingValue(CompatibleModelsKind, "prompt-cache", {
	version: 1,
	schema: PromptCache,
	empty: DEFAULT_PROMPT_CACHE,
});

function toConfigRecord(raw: {
	readonly baseUrl: string;
	readonly api: CompatibleApi;
	readonly modelsUrl: string;
	readonly authHeader: string;
	readonly headers: readonly { readonly name: string; readonly value: string }[];
	readonly modelOverrides: unknown;
	readonly customModels: readonly CustomModelEntry[];
}): ConfigRecord {
	const overrides =
		raw.modelOverrides !== null && typeof raw.modelOverrides === "object" && !Array.isArray(raw.modelOverrides)
			? (raw.modelOverrides as Record<string, ModelOverride>)
			: {};
	return {
		baseUrl: raw.baseUrl,
		api: raw.api,
		modelsUrl: raw.modelsUrl,
		authHeader: raw.authHeader === "true",
		headers: raw.headers,
		modelOverrides: overrides,
		customModels: raw.customModels,
	};
}

function toDbConfig(record: ConfigRecord) {
	return {
		baseUrl: record.baseUrl,
		api: record.api,
		modelsUrl: record.modelsUrl,
		authHeader: record.authHeader ? "true" : "false",
		headers: [...record.headers],
		modelOverrides: record.modelOverrides as JsonValue,
		customModels: [...record.customModels],
	};
}

function toCredRecord(raw: {
	readonly token: string;
	readonly status: string;
	readonly signedBaseUrl: string;
	readonly signedApi: CompatibleApi;
}): CredRecord {
	return {
		token: raw.token,
		status: raw.status === "signedIn" ? "signedIn" : "signInAgain",
		signedBaseUrl: raw.signedBaseUrl,
		signedApi: raw.signedApi,
	};
}

function toCatalogRecord(raw: {
	readonly models: readonly unknown[];
	readonly checkedAt: number;
	readonly lastError: string;
}): CatalogRecord {
	return {
		models: raw.models as readonly StoredModelDef[],
		checkedAt: raw.checkedAt,
		lastError: raw.lastError,
	};
}

function sameRoute(config: ConfigRecord, cred: CredRecord): boolean {
	return (
		config.baseUrl.trim().replace(/\/+$/, "") === cred.signedBaseUrl.trim().replace(/\/+$/, "") &&
		config.api === cred.signedApi
	);
}

function toConnection(config: ConfigRecord): ConnectionConfig {
	return {
		baseUrl: config.baseUrl,
		api: config.api,
		...(config.modelsUrl.trim() === "" ? {} : { modelsUrl: config.modelsUrl.trim() }),
		authHeader: config.authHeader,
	};
}

function extractApiKey(credential: unknown): string {
	if (credential !== null && typeof credential === "object" && !Array.isArray(credential)) {
		const record = credential as Record<string, unknown>;
		if (typeof record.key === "string") return record.key;
	}
	return "";
}

function parseStoredApiKey(bytes: Uint8Array): string {
	try {
		const parsed = JSON.parse(Buffer.from(bytes).toString("utf8")) as unknown;
		return extractApiKey(parsed);
	} catch {
		return "";
	}
}

function buildConfigView(config: ConfigRecord, catalog: CatalogRecord): EndpointConfigView {
	const hiddenIds = Object.entries(config.modelOverrides)
		.filter(([, override]) => override?.hidden === true)
		.map(([id]) => id)
		.sort();
	return {
		baseUrl: config.baseUrl,
		api: config.api,
		modelsUrl: config.modelsUrl,
		authHeader: config.authHeader,
		headers: [...config.headers],
		modelOverrides: config.modelOverrides as Record<string, ModelOverrideSchema>,
		customModels: [...config.customModels],
		hiddenIds,
		catalogIds: catalog.models.map((m) => m.id),
	};
}

function toModelFieldsView(model: StoredModelDef) {
	return {
		id: model.id,
		name: model.name,
		api: model.api,
		baseUrl: model.baseUrl,
		reasoning: model.reasoning,
		images: model.input.includes("image"),
		contextWindow: model.contextWindow,
		maxTokens: model.maxTokens,
	};
}

const DEFAULT_CONFIG: ConfigRecord = {
	baseUrl: "",
	api: COMPATIBLE_APIS[0],
	modelsUrl: "",
	authHeader: false,
	headers: [],
	modelOverrides: {},
	customModels: [],
};

const ConfigRow = obj({ thing: ThingId, data: ConfigData });
const CredRow = obj({ thing: ThingId, data: CredData });
const CatalogRow = obj({ thing: ThingId, data: CatalogData });
const OneThing = obj({ thing: ThingId });

const EndpointStore = compatibleModelsPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		configs: queries(ConfigRow, { one: OneThing }),
		creds: queries(CredRow, { one: OneThing }),
		catalogs: queries(CatalogRow, { one: OneThing }),
		create: method(
			obj({
				thing: ThingId,
				baseUrl: str(),
				api: CompatibleApi,
				modelsUrl: str(),
				authHeader: str(),
				token: str(),
			}),
		),
		replaceCred: method(obj({ thing: ThingId, token: str() })),
		setConfig: method(obj({ thing: ThingId, data: ConfigData, clearCred: str() })),
		saveCatalog: method(obj({ thing: ThingId, data: CatalogData })),
		remove: method(obj({ thing: ThingId })),
		readConfig: method(obj({ thing: ThingId }), unknown()),
		readCred: method(obj({ thing: ThingId }), unknown()),
	},
});

const EndpointCatalog = compatibleModelsPlugin.local("catalog", {
	version: 1,
	params: { thing: ThingId },
	members: {
		rows: ModelRows,
		info: obj({
			providerType: str(),
			providerName: str(),
			method: str(),
			status: str(),
			catalog: unknown(),
		}),
		refreshedAt: unknown(),
		config: unknown(),
		lastError: str(),
		definition: method(obj({ model: ModelId }), unknown()),
		inspectModel: method(obj({ model: ModelId }), unknown()),
		refresh: method(obj({})),
		setConnection: method(obj({ patch: unknown() }), unknown()),
		setHeader: method(obj({ name: str(), value: unknown() }), unknown()),
		setOverride: method(obj({ model: ModelId, patch: unknown() }), unknown()),
		setCustomModel: method(obj({ model: ModelId, definition: unknown() }), unknown()),
	},
});

function compatibleModelsFlow(): CredentialFlow {
	return {
		flow: flowOf(CompatibleModelsKind),
		methods: [{ method: API_KEY_METHOD, label: messages.message("methodApiKey") }],
		failures: "own",
		run: async (interaction) => {
			const key = await interaction.prompt({
				type: "secret",
				message: "API key (a local server takes any key)",
			});
			const credential: JsonValue = { type: "api_key", key };
			return credential;
		},
	};
}

function serveEndpointStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(EndpointStore, (_params, self) => {
		const configs = self.table(Configs);
		const creds = self.table(Credentials);
		const catalogs = self.table(Catalogs);
		const secrets = self.get(Secrets, {});

		const readConfigTx = async (tx: Tx, thing: ThingId): Promise<ConfigRecord | undefined> => {
			const row = await tx.get(configs, { thing });
			return row === undefined ? undefined : toConfigRecord(row.data);
		};
		const readCredTx = async (tx: Tx, thing: ThingId): Promise<CredRecord | undefined> => {
			const row = await tx.get(creds, { thing });
			return row === undefined ? undefined : toCredRecord(row.data);
		};
		return {
			configs: self.queries(
				configs,
				{ map: (row) => ({ thing: row.thing, data: row.data }) },
				{ one: ({ thing }) => query(Configs).where((row) => eq(row.thing, thing)) },
			),
			creds: self.queries(
				creds,
				{ map: (row) => ({ thing: row.thing, data: row.data }) },
				{ one: ({ thing }) => query(Credentials).where((row) => eq(row.thing, thing)) },
			),
			catalogs: self.queries(
				catalogs,
				{ map: (row) => ({ thing: row.thing, data: row.data }) },
				{ one: ({ thing }) => query(Catalogs).where((row) => eq(row.thing, thing)) },
			),
			create: async ({ thing, baseUrl, api, modelsUrl, authHeader, token }, ctx) => {
				const cleanBase = baseUrl.trim().replace(/\/+$/, "");
				await self.tx(async (tx) => {
					tx.put(configs, {
						thing,
						data: {
							baseUrl: cleanBase,
							api,
							modelsUrl: modelsUrl.trim(),
							authHeader,
							headers: [],
							modelOverrides: {},
							customModels: [],
						},
					});
					tx.put(creds, {
						thing,
						data: {
							token,
							status: "signedIn",
							signedBaseUrl: cleanBase,
							signedApi: api,
						},
					});
					tx.put(catalogs, {
						thing,
						data: { models: [], checkedAt: 0, lastError: "" },
					});
				}, ctx);
				return null;
			},
			replaceCred: async ({ thing, token }, ctx) => {
				let oldToken = "";
				await self.tx(async (tx) => {
					const config = await readConfigTx(tx, thing);
					if (config === undefined) throw invalid("args", `compatible-models: unknown endpoint ${thing}`);
					const existing = await readCredTx(tx, thing);
					if (existing?.token) oldToken = existing.token;
					tx.put(creds, {
						thing,
						data: {
							token,
							status: "signedIn",
							signedBaseUrl: config.baseUrl,
							signedApi: config.api,
						},
					});
				}, ctx);
				if (oldToken !== "" && oldToken !== token) {
					await secrets.remove({ thing, token: oldToken }, ctx).catch(() => {});
				}
				return null;
			},
			setConfig: async ({ thing, data, clearCred }, ctx) => {
				let oldToken = "";
				await self.tx(async (tx) => {
					tx.put(configs, { thing, data });
					if (clearCred === "true") {
						const existing = await readCredTx(tx, thing);
						if (existing?.token) oldToken = existing.token;
						tx.put(creds, {
							thing,
							data: {
								token: "",
								status: "signInAgain",
								signedBaseUrl: "",
								signedApi: data.api,
							},
						});
					}
				}, ctx);
				if (oldToken !== "") {
					await secrets.remove({ thing, token: oldToken }, ctx).catch(() => {});
				}
				return null;
			},
			saveCatalog: async ({ thing, data }, ctx) => {
				await self.tx(async (tx) => {
					tx.put(catalogs, { thing, data });
				}, ctx);
				return null;
			},
			remove: async ({ thing }, ctx) => {
				let oldToken = "";
				await self.tx(async (tx) => {
					const existing = await readCredTx(tx, thing);
					if (existing?.token) oldToken = existing.token;
					tx.delete(configs, { thing });
					tx.delete(creds, { thing });
					tx.delete(catalogs, { thing });
				}, ctx);
				if (oldToken !== "") {
					await secrets.remove({ thing, token: oldToken }, ctx).catch(() => {});
				}
				return null;
			},
			readConfig: async ({ thing }, ctx) =>
				self.tx(async (tx) => (await readConfigTx(tx, thing)) ?? null, ctx),
			readCred: async ({ thing }, ctx) =>
				self.tx(async (tx) => (await readCredTx(tx, thing)) ?? null, ctx),
		};
	});
}

function serveEndpointCatalog(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(EndpointCatalog, ({ thing }, self) => {
		const store = self.get(EndpointStore, {});
		const secrets = self.get(Secrets, {});
		const configQuery = self.liveQuery(store.configs.one, { thing }, { first: 1 });
		const credQuery = self.liveQuery(store.creds.one, { thing }, { first: 1 });
		const catalogQuery = self.liveQuery(store.catalogs.one, { thing }, { first: 1 });

		const configNow = self.derive([configQuery], ([{ rows }]) =>
			rows[0] === undefined ? DEFAULT_CONFIG : toConfigRecord(rows[0].data),
		);
		const credNow = self.derive([credQuery], ([{ rows }]) =>
			rows[0] === undefined ? null : toCredRecord(rows[0].data),
		);
		const catalogNow = self.derive([catalogQuery], ([{ rows }]) =>
			rows[0] === undefined ? EMPTY_CATALOG : toCatalogRecord(rows[0].data),
		);

		const isSignedIn = self.derive([configNow, credNow], ([config, cred]) => {
			if (cred === null || config.baseUrl === "") return false;
			return cred.status === "signedIn" && cred.token !== "" && sameRoute(config, cred);
		});

		const composed = self.derive([configNow, catalogNow], ([config, catalog]) =>
			composeEffectiveModels(catalog.models, config.modelOverrides, config.customModels, toConnection(config)),
		);

		const modelInfos = self.derive([composed], ([result]): ModelInfo[] =>
			result.effective.map((m) => modelInfo(toModelDefinitionJson(thing, m) as unknown as Model<Api>)),
		);

		const refreshedAt = self.derive([isSignedIn, catalogNow], ([signedIn, catalog]): ModelsRefreshedAt => {
			if (!signedIn) return { kind: "none" };
			if (catalog.checkedAt <= 0) return { kind: "never" };
			return { kind: "refreshed", at: epochOf(catalog.checkedAt) };
		});

		const info = self.derive([isSignedIn, catalogNow], ([signedIn, catalog]): ModelProviderInfo => {
			const cat: ModelCatalog =
				catalog.lastError !== "" && catalog.models.length === 0
					? {
							kind: "failed",
							message: messages.message("refreshFailed"),
							details: catalog.lastError,
						}
					: { kind: "listed" };
			return {
				providerType: PROVIDER_TYPE,
				providerName: PROVIDER_NAME,
				method: API_KEY_METHOD,
				status: signedIn ? "signedIn" : "signInAgain",
				catalog: cat,
			};
		});

		const schedule = new CheckSchedule();
		let running: Promise<void> | undefined;
		let ended: AbortSignal | undefined;
		let lastRetryAt = 0;

		const updateSchedule = () => {
			const signedIn = isSignedIn.value;
			const catalog = catalogNow.value;
			if (!signedIn) {
				schedule.pause();
				return;
			}
			schedule.resume();
			if (lastRetryAt > Date.now()) {
				schedule.dueAt(lastRetryAt);
				return;
			}
			if (catalog.checkedAt <= 0) {
				schedule.dueAt(0);
				return;
			}
			schedule.dueAt(catalog.checkedAt + REFRESH_INTERVAL_MS);
		};

		let lastCredToken = "";
		self.on(isSignedIn, updateSchedule);
		self.on(catalogNow, updateSchedule);
		self.on(credNow, () => {
			const token = credNow.value?.token ?? "";
			if (token !== lastCredToken) {
				lastCredToken = token;
				lastRetryAt = 0;
				if (token !== "" && isSignedIn.value) {
					schedule.resume();
					schedule.dueAt(0);
					return;
				}
			}
			updateSchedule();
		});

		const runFetchOnce = async (ctx: Context, throwOnError: boolean): Promise<void> => {
			const config = configNow.value;
			const cred = credNow.value;
			if (cred === null || !isSignedIn.value || config.baseUrl === "") {
				if (throwOnError) {
					throw invalid("args", "compatible-models: sign in before refreshing models", {
						message: messages.message("signInNeeded"),
					});
				}
				return;
			}
			const signal =
				ended === undefined
					? ctx.abortSignal
					: ctx.abortSignal === undefined
						? ended
						: AbortSignal.any([ended, ctx.abortSignal]);
			const life = signal === undefined ? ctx : withAbortSignal(signal, BACKGROUND_CONTEXT);
			let apiKey = "";
			try {
				const fetched = await withSecret(
					secrets,
					{ thing, token: cred.token },
					async (bytes) => {
						apiKey = parseStoredApiKey(bytes);
						return fetchModelsFromEndpoint(toConnection(config), apiKey, config.headers, life.abortSignal);
					},
					life,
				);
				if (ended?.aborted) return;
				lastRetryAt = 0;
				await store.saveCatalog(
					{
						thing,
						data: {
							models: fetched as unknown as JsonValue[],
							checkedAt: Date.now(),
							lastError: "",
						},
					},
					life,
				);
				updateSchedule();
			} catch (error) {
				if (ended?.aborted) return;
				const reason = redactSecret(
					error instanceof Error ? error.message : String(error),
					apiKey,
				);
				lastRetryAt = Date.now() + RETRY_INTERVAL_MS;
				const prev = catalogNow.value;
				await store
					.saveCatalog(
						{
							thing,
							data: {
								models: prev.models as unknown as JsonValue[],
								checkedAt: prev.checkedAt > 0 ? prev.checkedAt : Date.now(),
								lastError: reason,
							},
						},
						life,
					)
					.catch(() => {});
				updateSchedule();
				if (throwOnError) {
					throw invalid("args", reason, {
						message: messages.message("refreshFailed"),
					});
				}
				reportError(`compatible-models: failed to refresh models for ${thing}`, reason, ctx);
			}
		};

		const refresh = async (ctx: Context, throwOnError: boolean): Promise<void> => {
			while (running !== undefined) {
				await running.catch(() => {});
			}
			const p = runFetchOnce(ctx, throwOnError);
			running = p;
			try {
				await p;
			} finally {
				if (running === p) running = undefined;
			}
		};

		self.open(
			async (ctx) => {
				ended = ctx.abortSignal;
				lastCredToken = credNow.value?.token ?? "";
				updateSchedule();
			},
			() => {},
		);

		self.onLive((ctx) =>
			schedule.run(async (runCtx) => {
				await refresh(runCtx, false);
			}, ctx),
		);

		const commitConfig = async (
			next: ConfigRecord,
			clearCred: boolean,
			ctx: Ctx<PiRoamPrincipal>,
		): Promise<EndpointConfigView> => {
			await store.setConfig(
				{ thing, data: toDbConfig(next), clearCred: clearCred ? "true" : "false" },
				ctx,
			);
			return buildConfigView(next, catalogNow.value);
		};

		return {
			rows: modelRows(self, modelInfos),
			info,
			refreshedAt,
			config: self.derive([configNow, catalogNow], ([config, catalog]) =>
				buildConfigView(config, catalog),
			),
			lastError: self.derive([catalogNow], ([catalog]) => catalog.lastError),
			definition: async ({ model }) => {
				const found = composed.value.allById.get(model);
				if (found === undefined || found.hidden) return null;
				return toModelDefinitionJson(thing, found.effective);
			},
			inspectModel: async ({ model }) => {
				const found = composed.value.allById.get(model);
				if (found === undefined) return null;
				const view: EndpointModelView = {
					effective: toModelFieldsView(found.effective),
					catalog: found.catalog === null ? null : toModelFieldsView(found.catalog),
					custom: found.custom,
					hidden: found.hidden,
				};
				return view;
			},
			refresh: async (_args, ctx) => {
				const life = ended === undefined ? ctx : withAbortSignal(ended, BACKGROUND_CONTEXT);
				await refresh(life, true);
				return null;
			},
			setConnection: async ({ patch: rawPatch }, ctx) => {
				const patch = rawPatch as ConnectionPatch;
				const current = configNow.value;
				const nextBase = patch.baseUrl === undefined ? current.baseUrl : patch.baseUrl.trim().replace(/\/+$/, "");
				const nextApi = patch.api ?? current.api;
				const nextModelsUrl =
					patch.modelsUrl === undefined
						? current.modelsUrl
						: patch.modelsUrl === null
							? ""
							: patch.modelsUrl.trim();
				const nextAuthHeader = patch.authHeader ?? current.authHeader;

				if (!isHttpUrl(nextBase)) {
					throw invalid("args", "compatible-models: address must be an http:// or https:// URL", {
						message: messages.message("checkAddress"),
					});
				}
				if (nextModelsUrl !== "" && !isHttpUrl(nextModelsUrl)) {
					throw invalid("args", "compatible-models: modelsUrl must be an http:// or https:// URL", {
						message: messages.message("checkModelsUrl"),
					});
				}

				const routeChanged = nextBase !== current.baseUrl || nextApi !== current.api;
				const next: ConfigRecord = {
					...current,
					baseUrl: nextBase,
					api: nextApi,
					modelsUrl: nextModelsUrl,
					authHeader: nextAuthHeader,
				};
				const view = await commitConfig(next, routeChanged, ctx);
				if (!routeChanged && (nextModelsUrl !== current.modelsUrl || nextAuthHeader !== current.authHeader)) {
					lastRetryAt = 0;
					schedule.dueAt(0);
				}
				return view;
			},
			setHeader: async ({ name, value }, ctx) => {
				const trimmed = name.trim();
				if (trimmed === "") throw invalid("args", "compatible-models: header name cannot be empty");
				const current = configNow.value;
				const rest = current.headers.filter((h) => h.name.toLowerCase() !== trimmed.toLowerCase());
				const nextHeaders =
					value === null ? rest : [...rest, { name: trimmed, value: String(value) }];
				const view = await commitConfig({ ...current, headers: nextHeaders }, false, ctx);
				lastRetryAt = 0;
				schedule.dueAt(0);
				return view;
			},
			setOverride: async ({ model, patch: rawPatch }, ctx) => {
				const patch = rawPatch as OverridePatch;
				const current = configNow.value;
				const prev = current.modelOverrides[model] ?? {};
				const merged: Record<string, unknown> = { ...prev };
				for (const [key, val] of Object.entries(patch)) {
					if (val === null || val === undefined) delete merged[key];
					else merged[key] = val;
				}
				const nextOverrides = { ...current.modelOverrides };
				if (Object.keys(merged).length === 0) delete nextOverrides[model];
				else nextOverrides[model] = merged as ModelOverride;
				return commitConfig({ ...current, modelOverrides: nextOverrides }, false, ctx);
			},
			setCustomModel: async ({ model, definition }, ctx) => {
				const current = configNow.value;
				const rest = current.customModels.filter((m) => m.id !== model);
				if (definition === null) {
					return commitConfig({ ...current, customModels: rest }, false, ctx);
				}
				const def = definition as CustomModelSchema;
				const entry: CustomModelEntry = {
					id: model,
					...(def.name ? { name: def.name.trim() } : {}),
					...(def.api ? { api: def.api } : {}),
					...(def.contextWindow ? { contextWindow: def.contextWindow } : {}),
					...(def.maxTokens ? { maxTokens: def.maxTokens } : {}),
					...(def.reasoning === undefined ? {} : { reasoning: def.reasoning }),
					...(def.images === undefined ? {} : { images: def.images }),
				};
				return commitConfig({ ...current, customModels: [...rest, entry] }, false, ctx);
			},
		};
	});
}

function personOf(by: Caller | { readonly kind: string; readonly person?: PersonId }): PersonId {
	if (by.kind !== "person" || by.person === undefined) {
		throw invalid("args", "compatible-models: a person must supply the API key", {
			message: messages.message("noAttempt"),
		});
	}
	return by.person;
}

export default defineFacet((host, self) => {
	serveEndpointStore(host);
	serveEndpointCatalog(host);
	self.contribute(CredentialFlows, [compatibleModelsFlow()]);
	self.contribute(ModelDefinitions, [
		{
			kind: CompatibleModelsKind.name,
			definition: async (thing, model, ctx) => {
				const catalog = await ctx.get(EndpointCatalog, { thing });
				return ((await catalog.definition({ model }, ctx)) ?? undefined) as JsonValue | undefined;
			},
		},
	]);

	thingServer(host, CompatibleModelsKind, {
		policy: { restrict: {} },
		values: [PromptCacheValue],
		implement: ({ thing, caller, self: object }) => {
			const catalog = object.get(EndpointCatalog, { thing });
			const store = object.get(EndpointStore, {});
			const secrets = object.get(Secrets, {});
			const promptCache = PromptCacheValue.at(object, thing);
			return {
				info: object.derive([catalog.info], ([val]) => val as ModelProviderInfo),
				models: object.list("models", catalog.rows).value,
				modelsRefreshedAt: object.derive([catalog.refreshedAt], ([val]) => val as ModelsRefreshedAt),
				config: () => object.derive([catalog.config], ([val]) => val as EndpointConfigView),
				lastError: object.derive([catalog.lastError], ([val]) => val),
				promptCache: promptCache.value,
				setPromptCache: (change, ctx) => setPromptCache(promptCache, change, ctx),
				authorize: async (_args, ctx) => {
					const rawConfig = (await store.readConfig({ thing }, ctx)) as ConfigRecord | null;
					const rawCred = (await store.readCred({ thing }, ctx)) as CredRecord | null;
					if (rawConfig === null || rawCred === null || rawCred.status !== "signedIn" || rawCred.token === "") {
						throw invalid("args", "compatible-models: sign in again", {
							message: messages.message("signInNeeded"),
						});
					}
					if (!sameRoute(rawConfig, rawCred)) {
						throw invalid("args", "compatible-models: route changed, sign in again", {
							message: messages.message("routeChanged"),
						});
					}
					return withSecret(
						secrets,
						{ thing, token: rawCred.token },
						async (bytes) => {
							const apiKey = parseStoredApiKey(bytes);
							const headers = buildRequestHeaders(toConnection(rawConfig), apiKey, rawConfig.headers);
							return {
								auth: {
									apiKey,
									baseUrl: rawConfig.baseUrl,
									...(headers === undefined ? {} : { headers }),
								},
								source: API_KEY_METHOD,
							};
						},
						ctx,
					);
				},
				signInAgain: async ({ attempt }: { readonly attempt: AttemptId }, ctx) => {
					const person = personOf(caller);
					const { token } = await saveSignInCredential(
						{
							person,
							attempt,
							flow: flowOf(CompatibleModelsKind),
							thing,
							binding: "unbound",
						},
						(credential) => ({ value: credential, metadata: null }),
						ctx,
					);
					await store.replaceCred({ thing, token }, ctx);
					return null;
				},
				refreshModels: (_args, ctx) => catalog.refresh({}, ctx),
				model: async ({ model }, ctx) => {
					const found = (await catalog.inspectModel({ model }, ctx)) as EndpointModelView | null;
					if (found === null) throw invalid("args", `compatible-models: model ${model} not found`);
					return found;
				},
				setConnection: (patch, ctx) =>
					catalog.setConnection({ patch }, ctx) as Promise<EndpointConfigView>,
				setHeader: ({ name, value }, ctx) =>
					catalog.setHeader({ name, value }, ctx) as Promise<EndpointConfigView>,
				setOverride: ({ model, patch }, ctx) =>
					catalog.setOverride({ model, patch }, ctx) as Promise<EndpointConfigView>,
				setCustomModel: ({ model, definition }, ctx) =>
					catalog.setCustomModel({ model, definition }, ctx) as Promise<EndpointConfigView>,
			};
		},
		making: async ({ thing, input, by }, ctx) => {
			const person = personOf(by);
			const baseUrl = input.connection.baseUrl.trim().replace(/\/+$/, "");
			const modelsUrl = input.connection.modelsUrl?.trim() ?? "";
			if (!isHttpUrl(baseUrl)) {
				throw invalid("args", "compatible-models: address must be an http:// or https:// URL", {
					message: messages.message("checkAddress"),
				});
			}
			if (modelsUrl !== "" && !isHttpUrl(modelsUrl)) {
				throw invalid("args", "compatible-models: modelsUrl must be an http:// or https:// URL", {
					message: messages.message("checkModelsUrl"),
				});
			}
			const { token } = await saveSignInCredential(
				{
					person,
					attempt: input.attempt,
					flow: flowOf(CompatibleModelsKind),
					thing,
					binding: "unbound",
				},
				(credential) => ({ value: credential, metadata: null }),
				ctx,
			);
			const store = await ctx.get(EndpointStore, {});
			await store.create(
				{
					thing,
					baseUrl,
					api: input.connection.api,
					modelsUrl,
					authHeader: input.connection.authHeader === true ? "true" : "false",
					token,
				},
				ctx,
			);
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(EndpointStore, {})).remove({ thing }, ctx);
		},
	});
});
