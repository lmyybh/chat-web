import { parseSseEvent, readDelta, readError } from "../../lib/provider-stream";
import { NextResponse } from "next/server";
import { validateApiMutationRequest } from "../../lib/api-security";
import { buildChatProviderRequestBody } from "../../lib/model-call-parameters";
import { getProvider, getProviderAuthHeader } from "../../lib/providers";
import { CompletionMessage } from "../../lib/types";
import { getThinkingParams } from "../../lib/repository";
import { randomUUID } from "crypto";

type ChatRequest = {
  providerId: string;
  model: string;
  messages: CompletionMessage[];
  enableThinking?: boolean;
  modelId?: string;
  thinkingModeId?: string;
};

type ProviderError = {
  error?: {
    message?: string;
  };
};

export async function POST(request: Request) {
  const guard = validateApiMutationRequest(request, { requireJson: true });
  if (guard) {
    return guard;
  }

  let body: ChatRequest;
  try {
    body = (await request.json()) as ChatRequest;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const validationError = validateBody(body);
  if (validationError) {
    return NextResponse.json({ error: validationError }, { status: 400 });
  }

  let thinkingParams;
  if (body.modelId !== undefined || body.thinkingModeId !== undefined) {
    if (typeof body.modelId !== "string" || typeof body.thinkingModeId !== "string" || body.enableThinking !== undefined) {
      return NextResponse.json({ error: "Invalid thinking mode." }, { status: 400 });
    }
    try {
      thinkingParams = getThinkingParams(body.modelId, body.providerId, body.model, body.thinkingModeId);
    } catch (error) {
      return NextResponse.json({ error: (error as Error).message }, { status: 400 });
    }
  }
  const provider = getProvider(body.providerId);
  if (!provider) {
    return NextResponse.json({ error: "Unknown providerId." }, { status: 400 });
  }

  let authHeader: Record<string, string>;
  try {
    authHeader = getProviderAuthHeader(provider);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Missing provider API key.";
    return NextResponse.json({ error: message }, { status: 500 });
  }

  try {
    const requestId = randomUUID();
    const response = await fetch(`${provider.baseURL}/chat/completions`, {
      method: "POST",
      headers: {
        ...authHeader,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(
        buildChatProviderRequestBody({
          model: body.model,
          messages: body.messages,
          enableThinking: body.enableThinking,
          thinkingParams,
        }),
      ),
      signal: request.signal,
    });

    console.info("[chat] provider response", {
      requestId,
      providerId: provider.id,
      model: body.model,
      status: response.status,
      contentType: response.headers.get("content-type"),
    });

    if (!response.ok || !response.body) {
      const rawBody = await response.text().catch(() => "");
      console.error("[chat] provider HTTP error", {
        requestId,
        providerId: provider.id,
        model: body.model,
        status: response.status,
        body: truncateForLog(rawBody),
      });
      let data: ProviderError = {};
      try {
        data = JSON.parse(rawBody) as ProviderError;
      } catch {
        // Keep the raw response in the diagnostic log when the provider returns HTML or plain text.
      }
      return NextResponse.json(
        { error: data.error?.message || `Model provider returned HTTP ${response.status}.` },
        { status: response.status },
      );
    }

    return new Response(streamProviderDeltas(response.body, {
      requestId,
      providerId: provider.id,
      model: body.model,
    }), {
      headers: {
        "Cache-Control": "no-cache",
        "Content-Type": "text/event-stream; charset=utf-8",
      },
    });
  } catch (error) {
    if (request.signal.aborted) {
      return NextResponse.json({ error: "Request aborted." }, { status: 499 });
    }
    const message = error instanceof Error ? error.message : "Unknown network error.";
    console.error("[chat] provider request failed", { message });
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

function validateBody(body: ChatRequest) {
  if (!body || typeof body !== "object") {
    return "Request body is required.";
  }
  if (!body.providerId || typeof body.providerId !== "string") {
    return "Field providerId is required.";
  }
  if (!body.model || typeof body.model !== "string") {
    return "Field model is required.";
  }
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return "Field messages must be a non-empty array.";
  }
  if (body.enableThinking !== undefined && typeof body.enableThinking !== "boolean") {
    return "Field enableThinking must be a boolean.";
  }
  const invalid = body.messages.some(
    (message) =>
      !message ||
      !["system", "user", "assistant"].includes(message.role) ||
      typeof message.content !== "string",
  );
  if (invalid) {
    return "Messages must include role and content.";
  }
  return null;
}

function streamProviderDeltas(
  body: ReadableStream<Uint8Array>,
  context: { requestId: string; providerId: string; model: string },
) {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const reader = body.getReader();
      let buffer = "";

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            break;
          }
          const chunk = decoder.decode(value, { stream: true });
          console.info("[chat] provider raw chunk", { ...context, chunk: truncateForLog(chunk) });
          buffer += chunk;
          const events = buffer.split(/\r?\n\r?\n/);
          buffer = events.pop() ?? "";

          for (const rawEvent of events) {
            const payload = parseSseEvent(rawEvent);
            if (payload.data.length === 0) {
              continue;
            }
            const data = payload.data.join("\n").trim();
            if (!data || data === "[DONE]") {
              continue;
            }
            console.info("[chat] provider SSE", { ...context, payload: truncateForLog(data) });
            if (payload.event === "error") {
              forwardStreamError(controller, encoder, readError(data) || "Provider stream failed.");
              continue;
            }
            const error = readError(data);
            if (error) {
              console.error("[chat] provider stream error", { ...context, payload: truncateForLog(data) });
              forwardStreamError(controller, encoder, error);
              continue;
            }
            const { delta, reasoningDelta, parseError } = readDelta(data);
            if (parseError) {
              console.error("[chat] invalid provider SSE payload", {
                ...context,
                payload: truncateForLog(data),
                error: parseError,
              });
              forwardStreamError(controller, encoder, "Provider returned invalid JSON stream data.");
              continue;
            }
            if (delta || reasoningDelta) {
              controller.enqueue(encoder.encode(`data: ${JSON.stringify({ delta, reasoningDelta })}\n\n`));
            }
          }
        }
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      } catch (error) {
        const message = error instanceof Error ? error.message : "Streaming failed.";
        console.error("[chat] provider stream failed", { ...context, message });
        controller.enqueue(encoder.encode(`event: error\ndata: ${JSON.stringify({ error: message })}\n\n`));
        controller.close();
      } finally {
        reader.releaseLock();
      }
    },
  });
}

function forwardStreamError(
  controller: ReadableStreamDefaultController<Uint8Array>,
  encoder: TextEncoder,
  error: string,
) {
  controller.enqueue(encoder.encode(`event: error\ndata: ${JSON.stringify({ error })}\n\n`));
}

function truncateForLog(value: string, maxLength = 16_000) {
  return value.length > maxLength ? `${value.slice(0, maxLength)}...[truncated]` : value;
}
