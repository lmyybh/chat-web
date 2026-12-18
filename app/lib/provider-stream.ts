type StreamEvent = {
  event: string;
  data: string[];
};

export function parseSseEvent(rawEvent: string): StreamEvent {
  const event: StreamEvent = { event: "message", data: [] };
  for (const line of rawEvent.split(/\r?\n/)) {
    if (line.startsWith("event:")) {
      event.event = line.slice(6).trim() || "message";
    }
    if (line.startsWith("data:")) {
      event.data.push(line.slice(5).trim());
    }
  }
  return event;
}

export function readDelta(payload: string) {
  try {
    const data = JSON.parse(payload) as {
      usage?: { completion_tokens_details?: { reasoning_tokens?: number } };
      choices?: Array<{
        delta?: { content?: string; reasoning_content?: string };
        message?: { content?: string; reasoning_content?: string };
      }>;
    };
    const choice = data.choices?.[0];
    return {
      reasoningTokens: data.usage?.completion_tokens_details?.reasoning_tokens,
      delta: choice?.delta?.content ?? choice?.message?.content ?? "",
      reasoningDelta: choice?.delta?.reasoning_content ?? choice?.message?.reasoning_content ?? "",
    };
  } catch {
    return { delta: "", reasoningDelta: "", parseError: "Invalid JSON" };
  }
}

export function readError(payload: string) {
  try {
    const data = JSON.parse(payload) as {
      error?: string | { message?: string };
    };
    if (typeof data.error === "string") {
      return data.error;
    }
    return data.error?.message ?? "";
  } catch {
    return "";
  }
}

export async function inspectCompletion(stream: ReadableStream<Uint8Array>, started: number) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let firstTokenMs: number | null = null;
  let reasoning = false;
  let reasoningTokens: number | null = null;
  let answered = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += done ? "\n\n" : decoder.decode(value, { stream: true });
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop() ?? "";
      for (const event of events) {
        const payload = parseSseEvent(event);
        const data = payload.data.join("\n").trim();
        if (!data || data === "[DONE]") continue;
        const error = readError(data);
        if (error || payload.event === "error") throw new Error(error || data);
        const { delta, reasoningDelta, parseError, reasoningTokens: tokens } = readDelta(data);
        if (parseError) throw new Error("无效的流式响应");
        if (delta || reasoningDelta) firstTokenMs ??= Math.round(performance.now() - started);
        if (reasoningDelta) reasoning = true;
        if (delta.trim()) answered = true;
        if (typeof tokens === "number") reasoningTokens = tokens;
      }
      if (done) break;
    }
  } finally {
    await reader.cancel();
  }
  if (!answered) throw new Error("未收到有效的流式回复");
  return { reasoning, reasoningTokens, firstTokenMs };
}
