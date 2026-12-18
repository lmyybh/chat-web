import { NextResponse } from "next/server";
import { inspectCompletion } from "../../../lib/provider-stream";
import { validateParams } from "../../../lib/thinking";
import { buildModelTestBody } from "../../../lib/model-call-parameters";
import { inspect } from "node:util";
import { validateApiMutationRequest } from "../../../lib/api-security";
import { getProvider, getProviderAuthHeader } from "../../../lib/providers";

export async function POST(request: Request) {
  const guard = validateApiMutationRequest(request, { requireJson: true });
  if (guard) return guard;

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  if (!body || typeof body.providerId !== "string" || !body.providerId.trim() ||
      typeof body.model !== "string" || !body.model.trim()) {
    return NextResponse.json({ error: "Fields providerId and model are required." }, { status: 400 });
  }

  const diagnostic = body.thinkingParams !== undefined;
  if (diagnostic) {
    try {
      validateParams(body.thinkingParams);
    } catch (error) {
      return NextResponse.json({ error: (error as Error).message }, { status: 400 });
    }
  }
  try {
    const provider = getProvider(body.providerId);
    if (!provider) {
      return NextResponse.json({ error: "Unknown providerId." }, { status: 400 });
    }
    const started = performance.now();
    const response = await fetch(`${provider.baseURL}/chat/completions`, {
      method: "POST",
      headers: { ...getProviderAuthHeader(provider), "Content-Type": "application/json" },
      body: JSON.stringify(buildModelTestBody(body.model, body.thinkingParams)),
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(60_000)]),
    });
    if (diagnostic && response.ok && response.body) {
      const metrics = await inspectCompletion(response.body, started);
      return NextResponse.json({ ok: true, status: response.status, ...metrics });
    }
    const raw = await response.text();
    const status = `HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ""}`;
    if (!response.ok) {
      return NextResponse.json({ error: `${status}\n\n${raw}` }, { status: 502 });
    }
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      return NextResponse.json({ error: `${status}\n响应不是有效的 JSON。\n\n${raw}` }, { status: 502 });
    }
    if (data?.error || !Array.isArray(data?.choices) || !data.choices.some((choice: { message?: { content?: unknown } }) =>
      typeof choice?.message?.content === "string" && choice.message.content.trim())) {
      return NextResponse.json({ error: `${status}\n未收到有效的模型回复。\n\n${raw}` }, { status: 502 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: inspect(error, { depth: null, maxStringLength: null, maxArrayLength: null }) }, { status: 502 });
  }
}
