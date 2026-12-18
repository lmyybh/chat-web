import { selectedMode, thinkingPreset } from "./thinking";
import { CompletionMessage } from "./types";

type BuildChatProviderRequestInput = {
  model: string;
  messages: CompletionMessage[];
  stream?: boolean;
  enableThinking?: boolean;
  thinkingParams?: Record<string, unknown>;
};

type ProviderRequestBody = {
  model: string;
  messages: CompletionMessage[];
  stream: boolean;
  [key: string]: unknown;
};

export function buildChatProviderRequestBody(input: BuildChatProviderRequestInput): ProviderRequestBody {
  return {
    ...(input.thinkingParams ?? buildThinkingOptions(input.enableThinking)),
    model: input.model,
    messages: input.messages,
    stream: input.stream ?? true,
  };
}

function buildThinkingOptions(enableThinking: boolean | undefined): Record<string, unknown> {
  if (enableThinking === undefined) {
    return {};
  }

  return selectedMode(thinkingPreset("legacy"), enableThinking ? "on" : "off").params;
}

export function buildModelTestBody(model: string, thinkingParams?: Record<string, unknown>) {
  return buildChatProviderRequestBody({
    model,
    messages: [{ role: "user", content: "Reply with OK only." }],
    thinkingParams,
    stream: thinkingParams !== undefined,
  });
}
