import type { InferenceProvider } from "@shared/inference";
import type { InferenceProviderAdapter, StructuredGenerationRequest } from "./contracts";
import { AppleFoundationModelProvider } from "./providers/apple";

export * from "./contracts";
export {
  AppleFoundationModelProvider,
  findFoundationModelExecutable,
  probeAppleFoundationModel
} from "./providers/apple";

export interface InferenceProviderSelection {
  apiKey?: string;
  baseUrl?: string;
  model: string;
  provider: InferenceProvider;
}

// The OpenAI, Anthropic and MCP SDKs together cost roughly 130ms of blocking
// module resolution. Loading them on the first generation keeps that work off
// the launch path, where the adapter is built but no request is in flight yet.
export function createInferenceProvider(
  options: InferenceProviderSelection
): InferenceProviderAdapter {
  if (options.provider === "apple") return new AppleFoundationModelProvider(options.model);
  if (!options.apiKey) throw new Error(`${options.provider} requires an API key`);
  if (options.provider === "custom" && !options.baseUrl?.trim()) {
    throw new Error("Custom provider requires an endpoint URL");
  }
  return new LazyInferenceProvider(options);
}

class LazyInferenceProvider implements InferenceProviderAdapter {
  readonly provider: InferenceProvider;
  readonly model: string;
  private loaded?: Promise<InferenceProviderAdapter>;

  constructor(private readonly options: InferenceProviderSelection) {
    this.provider = options.provider;
    this.model = options.model;
  }

  async generate<T>(request: StructuredGenerationRequest<T>): Promise<T> {
    const adapter = await this.load();
    return adapter.generate(request);
  }

  private load(): Promise<InferenceProviderAdapter> {
    if (this.loaded) return this.loaded;
    const apiKey = this.options.apiKey ?? "";
    const loaded = (async (): Promise<InferenceProviderAdapter> => {
      switch (this.options.provider) {
        case "anthropic": {
          const { AnthropicProvider } = await import("./providers/anthropic");
          return new AnthropicProvider(apiKey, this.model);
        }
        case "custom": {
          const { CustomProvider } = await import("./providers/custom");
          return new CustomProvider(apiKey, this.model, this.options.baseUrl ?? "");
        }
        case "kimi": {
          const { KimiProvider } = await import("./providers/kimi");
          return new KimiProvider(apiKey, this.model);
        }
        case "openai": {
          const { OpenAIProvider } = await import("./providers/openai");
          return new OpenAIProvider(apiKey, this.model);
        }
        default:
          throw new Error(`${this.options.provider} does not support remote generation`);
      }
    })();
    this.loaded = loaded;
    loaded.catch(() => {
      this.loaded = undefined;
    });
    return loaded;
  }
}
