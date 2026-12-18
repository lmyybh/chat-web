import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { API_SESSION_COOKIE, API_SESSION_HEADER } from "../../lib/api-session";
import { resetDbConnectionForTests } from "../../lib/db";
import { GET as getProviders } from "../providers/route";
import { getWorkspace, updateModel } from "../../lib/repository";
import { thinkingPreset } from "../../lib/thinking";
import { POST } from "./route";

let tempDir = "";

beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "chat-web-chat-test-"));
  vi.stubEnv("CHAT_WEB_DB_PATH", path.join(tempDir, "chat-web.sqlite"));
  resetDbConnectionForTests();
});

afterEach(() => {
  resetDbConnectionForTests();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  fs.rmSync(tempDir, { force: true, recursive: true });
});

describe("/api/chat", () => {
  it("resolves only the saved mode for the requested deployment", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubEnv("OPENAI_COMPATIBLE_PROVIDERS", "");
    const headers = await createSessionJsonHeaders();
    const model = getWorkspace().models[0];
    updateModel(model.id, { ...model, thinking: thinkingPreset("deepseek") });
    const fetch = vi.fn().mockResolvedValue(new Response("data: [DONE]\n\n"));
    vi.stubGlobal("fetch", fetch);
    const messages = [{ role: "user", content: "hello" }];
    const send = (thinkingModeId: string) => POST(new Request("http://localhost/api/chat", {
      method: "POST", headers,
      body: JSON.stringify({
        modelId: model.id, model: model.model, providerId: model.providerId, messages, thinkingModeId,
        thinkingParams: { rogue: true },
      }),
    }));
    expect((await send("missing")).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
    expect((await send("max")).status).toBe(200);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
      model: model.model, messages, stream: true, thinking: { type: "enabled" }, reasoning_effort: "max",
    });
  });

  it("returns a clear error when provider API key is missing", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("OPENAI_COMPATIBLE_PROVIDERS", "");
    const headers = await createSessionJsonHeaders();

    const response = await POST(
      new Request("http://localhost/api/chat", {
        method: "POST",
        headers,
        body: JSON.stringify({
          providerId: "openai",
          model: "gpt-4o-mini",
          messages: [{ role: "user", content: "hello" }],
        }),
      }),
    );

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      error: "Missing OPENAI_API_KEY on the server for provider OpenAI.",
    });
  });

  it("rejects unknown provider ids", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubEnv("OPENAI_COMPATIBLE_PROVIDERS", "");
    const headers = await createSessionJsonHeaders();

    const response = await POST(
      new Request("http://localhost/api/chat", {
        method: "POST",
        headers,
        body: JSON.stringify({
          providerId: "unknown",
          model: "gpt-4o-mini",
          messages: [{ role: "user", content: "hello" }],
        }),
      }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "Unknown providerId." });
  });

  it("validates request body", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubEnv("OPENAI_COMPATIBLE_PROVIDERS", "");
    const headers = await createSessionJsonHeaders();

    const response = await POST(
      new Request("http://localhost/api/chat", {
        method: "POST",
        headers,
        body: JSON.stringify({ providerId: "openai", model: "", messages: [] }),
      }),
    );

    expect(response.status).toBe(400);
  });

  it("streams provider deltas without accepting arbitrary base URLs", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubEnv("OPENAI_COMPATIBLE_PROVIDERS", "");
    const headers = await createSessionJsonHeaders();
    const encoder = new TextEncoder();
    const providerStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'data: {"choices":[{"delta":{"content":"hel"}}]}\n\ndata: {"choices":[{"delta":{"content":"lo"}}]}\n\ndata: [DONE]\n\n',
          ),
        );
        controller.close();
      },
    });
    const fetchMock = vi.fn(async () => new Response(providerStream, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(
      new Request("http://localhost/api/chat", {
        method: "POST",
        headers,
        body: JSON.stringify({
          providerId: "openai",
          model: "gpt-4o-mini",
          baseURL: "http://malicious.invalid/v1",
          messages: [{ role: "user", content: "hello" }],
        }),
      }),
    );

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.openai.com/v1/chat/completions",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer test-key" }),
      }),
    );
    const text = await response.text();
    expect(text).toContain('data: {"delta":"hel","reasoningDelta":""}');
    expect(text).toContain('data: {"delta":"lo","reasoningDelta":""}');
  });

  it("streams provider reasoning deltas separately", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubEnv("OPENAI_COMPATIBLE_PROVIDERS", "");
    const headers = await createSessionJsonHeaders();
    const encoder = new TextEncoder();
    const providerStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'data: {"choices":[{"delta":{"reasoning_content":"think"}}]}\n\ndata: {"choices":[{"delta":{"content":"answer"}}]}\n\ndata: [DONE]\n\n',
          ),
        );
        controller.close();
      },
    });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(providerStream, { status: 200 })));

    const response = await POST(
      new Request("http://localhost/api/chat", {
        method: "POST",
        headers,
        body: JSON.stringify({
          providerId: "openai",
          model: "qwen3",
          messages: [{ role: "user", content: "hello" }],
          enableThinking: true,
        }),
      }),
    );

    const text = await response.text();
    expect(text).toContain('data: {"delta":"","reasoningDelta":"think"}');
    expect(text).toContain('data: {"delta":"answer","reasoningDelta":""}');
  });

  it("streams provider reasoning deltas even when deep thinking is disabled", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubEnv("OPENAI_COMPATIBLE_PROVIDERS", "");
    const headers = await createSessionJsonHeaders();
    const encoder = new TextEncoder();
    const providerStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'data: {"choices":[{"delta":{"reasoning_content":"provider think"}}]}\n\ndata: {"choices":[{"delta":{"content":"answer"}}]}\n\ndata: [DONE]\n\n',
          ),
        );
        controller.close();
      },
    });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(providerStream, { status: 200 })));

    const response = await POST(
      new Request("http://localhost/api/chat", {
        method: "POST",
        headers,
        body: JSON.stringify({
          providerId: "openai",
          model: "DeepSeek/deepseek-v4-pro",
          messages: [{ role: "user", content: "hello" }],
          enableThinking: false,
        }),
      }),
    );

    const text = await response.text();
    expect(text).toContain('data: {"delta":"","reasoningDelta":"provider think"}');
    expect(text).toContain('data: {"delta":"answer","reasoningDelta":""}');
  });

  it("forwards unified thinking parameters when deep thinking is enabled", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubEnv("OPENAI_COMPATIBLE_PROVIDERS", "");
    const headers = await createSessionJsonHeaders();
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(providerDoneStream(), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await POST(
      new Request("http://localhost/api/chat", {
        method: "POST",
        headers,
        body: JSON.stringify({
          providerId: "openai",
          model: "qwen3",
          messages: [{ role: "user", content: "hello" }],
          enableThinking: true,
        }),
      }),
    );

    const providerInit = fetchMock.mock.calls[0][1] as RequestInit;
    expect(JSON.parse(String(providerInit.body))).toMatchObject({
      enable_thinking: true,
      chat_template_kwargs: { enable_thinking: true },
    });
  });

  it("forwards unified thinking parameters when deep thinking is disabled", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubEnv("OPENAI_COMPATIBLE_PROVIDERS", "");
    const headers = await createSessionJsonHeaders();
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(providerDoneStream(), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await POST(
      new Request("http://localhost/api/chat", {
        method: "POST",
        headers,
        body: JSON.stringify({
          providerId: "openai",
          model: "qwen3",
          messages: [{ role: "user", content: "hello" }],
          enableThinking: false,
        }),
      }),
    );

    const providerInit = fetchMock.mock.calls[0][1] as RequestInit;
    const providerBody = JSON.parse(String(providerInit.body));
    expect(providerBody).toMatchObject({
      enable_thinking: false,
      chat_template_kwargs: { enable_thinking: false },
    });
    expect(providerBody).not.toHaveProperty("reasoning_effort");
    expect(providerBody).not.toHaveProperty("thinking");
    expect(providerBody).not.toHaveProperty("separate_reasoning");
    expect(providerBody).not.toHaveProperty("stream_reasoning");
  });

  it("uses the same thinking parameters for deepseek-v4-pro", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubEnv("OPENAI_COMPATIBLE_PROVIDERS", "");
    const headers = await createSessionJsonHeaders();
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(providerDoneStream(), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await POST(
      new Request("http://localhost/api/chat", {
        method: "POST",
        headers,
        body: JSON.stringify({
          providerId: "openai",
          model: "DeepSeek/deepseek-v4-pro",
          messages: [{ role: "user", content: "hello" }],
          enableThinking: false,
        }),
      }),
    );

    const providerInit = fetchMock.mock.calls[0][1] as RequestInit;
    const providerBody = JSON.parse(String(providerInit.body));
    expect(providerBody).toMatchObject({
      model: "DeepSeek/deepseek-v4-pro",
      enable_thinking: false,
      chat_template_kwargs: { enable_thinking: false },
    });
    expect(providerBody).not.toHaveProperty("rid");
    expect(providerBody).not.toHaveProperty("thinking");
    expect(providerBody).not.toHaveProperty("reasoning_effort");
  });

  it("does not forward chat_template_kwargs by default", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubEnv("OPENAI_COMPATIBLE_PROVIDERS", "");
    const headers = await createSessionJsonHeaders();
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(providerDoneStream(), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await POST(
      new Request("http://localhost/api/chat", {
        method: "POST",
        headers,
        body: JSON.stringify({
          providerId: "openai",
          model: "qwen3",
          messages: [{ role: "user", content: "hello" }],
        }),
      }),
    );

    const providerInit = fetchMock.mock.calls[0][1] as RequestInit;
    expect(JSON.parse(String(providerInit.body))).not.toHaveProperty("chat_template_kwargs");
  });

  it("forwards provider stream errors", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubEnv("OPENAI_COMPATIBLE_PROVIDERS", "");
    const headers = await createSessionJsonHeaders();
    const encoder = new TextEncoder();
    const providerStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('event: error\ndata: {"error":"stream failed"}\n\n'));
        controller.close();
      },
    });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(providerStream, { status: 200 })));

    const response = await POST(
      new Request("http://localhost/api/chat", {
        method: "POST",
        headers,
        body: JSON.stringify({
          providerId: "openai",
          model: "gpt-4o-mini",
          messages: [{ role: "user", content: "hello" }],
        }),
      }),
    );

    expect(await response.text()).toContain('event: error\ndata: {"error":"stream failed"}');
  });

  it("rejects requests without a valid API session", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubEnv("OPENAI_COMPATIBLE_PROVIDERS", "");

    const response = await POST(
      new Request("http://localhost/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          providerId: "openai",
          model: "gpt-4o-mini",
          messages: [{ role: "user", content: "hello" }],
        }),
      }),
    );

    expect(response.status).toBe(403);
  });
});

function providerDoneStream() {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      controller.close();
    },
  });
}

async function createSessionJsonHeaders() {
  const response = await getProviders(new Request("http://localhost/api/providers"));
  const cookie = response.headers.get("set-cookie") || "";
  const match = new RegExp(`${API_SESSION_COOKIE}=([^;]+)`).exec(cookie);
  if (!match) {
    throw new Error("Missing API session cookie.");
  }
  const token = match[1];
  return {
    Cookie: `${API_SESSION_COOKIE}=${token}`,
    [API_SESSION_HEADER]: token,
    "Content-Type": "application/json",
  };
}
