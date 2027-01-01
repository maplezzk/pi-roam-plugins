import { type Api, defineFacet, PluginError, type Provider } from "@earendil-works/pi-roam/v1";
import { COMPATIBLE_APIS, type CompatibleApi } from "@earendil-works/pi-roam/v1/providers";
import {
	anthropicMessagesApi,
	googleGenerativeAIApi,
	mistralConversationsApi,
	openAICompletionsApi,
	openAIResponsesApi,
	type ProviderStreams,
} from "@earendil-works/pi-roam/v1/worker";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { CompatibleModelsKind } from "./contract.ts";
import { compatibleModelsPlugin } from "./plugin.ts";

const FACTORIES: Record<CompatibleApi, () => ProviderStreams> = {
	"openai-completions": openAICompletionsApi,
	"openai-responses": openAIResponsesApi,
	"anthropic-messages": anthropicMessagesApi,
	"google-generative-ai": googleGenerativeAIApi,
	"mistral-conversations": mistralConversationsApi,
};

function isCompatibleApi(api: Api): api is CompatibleApi {
	return (COMPATIBLE_APIS as readonly string[]).includes(api);
}

class CompatibleStreams {
	readonly #made = new Map<CompatibleApi, ProviderStreams>();

	of(api: Api): ProviderStreams {
		if (!isCompatibleApi(api)) {
			throw new PluginError(
				compatibleModelsPlugin.id("no-code"),
				`compatible-models: no request code for API ${api}`,
			);
		}
		let made = this.#made.get(api);
		if (made === undefined) {
			made = FACTORIES[api]();
			this.#made.set(api, made);
		}
		return made;
	}
}

function compatibleModelsProvider(streams: CompatibleStreams): Provider {
	return {
		id: "compatible-models",
		name: "Compatible endpoint (/models)",
		auth: { apiKey: { name: "API key", resolve: async () => undefined } },
		chatApis: COMPATIBLE_APIS,
		getModels: () => [],
		stream: (model, context, options) => streams.of(model.api).stream(model, context, options),
		streamSimple: (model, context, options) => streams.of(model.api).streamSimple(model, context, options),
	};
}

export default defineFacet((_host, self) => {
	thingHarness(self, CompatibleModelsKind);
	self.contribute(ModelProviderCode, [
		{
			kind: CompatibleModelsKind.name,
			load: async () => compatibleModelsProvider(new CompatibleStreams()),
		},
	]);
});
