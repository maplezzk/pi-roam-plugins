import {
	arr,
	bool,
	editor,
	int,
	map,
	method,
	nul,
	obj,
	opt,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { CompatibleApi, ModelId, ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { messages } from "./messages.ts";
import { compatibleModelsPlugin } from "./plugin.ts";

export const HeaderItem = obj({
	name: str({ min: 1, max: 200 }),
	value: str({ max: 8000 }),
});
export type HeaderItem = Static<typeof HeaderItem>;

export const ModelOverrideSchema = obj({
	name: opt(str({ min: 1, max: 200 })),
	contextWindow: opt(int({ min: 1 })),
	maxTokens: opt(int({ min: 1 })),
	reasoning: opt(bool()),
	images: opt(bool()),
	hidden: opt(bool()),
});
export type ModelOverrideSchema = Static<typeof ModelOverrideSchema>;

export const CustomModelSchema = obj({
	id: str({ min: 1, max: 200 }),
	name: opt(str({ min: 1, max: 200 })),
	api: opt(CompatibleApi),
	contextWindow: opt(int({ min: 1 })),
	maxTokens: opt(int({ min: 1 })),
	reasoning: opt(bool()),
	images: opt(bool()),
});
export type CustomModelSchema = Static<typeof CustomModelSchema>;

export const ConnectionInput = obj({
	baseUrl: str({ min: 1, max: 2000 }),
	api: CompatibleApi,
	modelsUrl: opt(str({ max: 2000 })),
	authHeader: opt(bool()),
});
export type ConnectionInput = Static<typeof ConnectionInput>;

export const EndpointConfigView = obj({
	baseUrl: str(),
	api: CompatibleApi,
	modelsUrl: str(),
	authHeader: bool(),
	headers: arr(HeaderItem),
	modelOverrides: map(ModelOverrideSchema),
	customModels: arr(CustomModelSchema),
	hiddenIds: arr(str()),
	catalogIds: arr(str()),
});
export type EndpointConfigView = Static<typeof EndpointConfigView>;

export const ModelFieldsView = obj({
	id: str(),
	name: str(),
	api: CompatibleApi,
	baseUrl: str(),
	reasoning: bool(),
	images: bool(),
	contextWindow: int(),
	maxTokens: int(),
});
export type ModelFieldsView = Static<typeof ModelFieldsView>;

export const EndpointModelView = obj({
	effective: ModelFieldsView,
	catalog: union([ModelFieldsView, nul()]),
	custom: bool(),
	hidden: bool(),
});
export type EndpointModelView = Static<typeof EndpointModelView>;

export const ConnectionPatch = obj({
	baseUrl: opt(str({ min: 1, max: 2000 })),
	api: opt(CompatibleApi),
	modelsUrl: opt(union([str({ max: 2000 }), nul()])),
	authHeader: opt(bool()),
});
export type ConnectionPatch = Static<typeof ConnectionPatch>;

export const OverridePatch = obj({
	name: opt(union([str({ min: 1, max: 200 }), nul()])),
	contextWindow: opt(union([int({ min: 1 }), nul()])),
	maxTokens: opt(union([int({ min: 1 }), nul()])),
	reasoning: opt(union([bool(), nul()])),
	images: opt(union([bool(), nul()])),
	hidden: opt(union([bool(), nul()])),
});
export type OverridePatch = Static<typeof OverridePatch>;

export const CompatibleModelsKind = compatibleModelsPlugin.thing("endpoint", {
	implements: ModelProvider,
	version: 1,
	make: { atLeast: editor, for: "people" },
	input: obj({
		connection: ConnectionInput,
		attempt: AttemptId,
	}),
	state: {
		config: EndpointConfigView,
		lastError: str(),
	},
	methods: {
		model: method(obj({ model: ModelId }), EndpointModelView),
		setConnection: method(ConnectionPatch, EndpointConfigView),
		setHeader: method(obj({ name: str({ min: 1, max: 200 }), value: union([str({ max: 8000 }), nul()]) }), EndpointConfigView),
		setOverride: method(obj({ model: ModelId, patch: OverridePatch }), EndpointConfigView),
		setCustomModel: method(obj({ model: ModelId, definition: union([CustomModelSchema, nul()]) }), EndpointConfigView),
	},
	ticks: {
		configure: {
			label: messages.message("tickConfigure"),
			gives: ["config", "model", "setConnection", "setHeader", "setOverride", "setCustomModel"],
		},
	},
});
