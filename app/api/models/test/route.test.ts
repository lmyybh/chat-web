import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

vi.mock("../../../lib/api-security", () => ({ validateApiMutationRequest: vi.fn(() => null) }));
vi.mock("../../../lib/providers", () => ({
  getProvider: vi.fn(() => ({ baseURL: "https://provider.example/v1" })),
  getProviderAuthHeader: vi.fn(() => ({ Authorization: "Bearer test-key" })),
}));

afterEach(() => vi.unstubAllGlobals());

function request(thinkingParams?: unknown) {
  return new Request("http://localhost/api/models/test", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ providerId: "test", model: "test-model", thinkingParams }),
  });
}

describe("model availability test", () => {
  it("previews streaming parameters and reports observed usage independently", async () => {
    const stream = [
      { choices: [{ delta: { reasoning_content: "thinking" } }] },
      { choices: [{ delta: { content: "OK" } }] },
      { choices: [], usage: { completion_tokens_details: { reasoning_tokens: 17 } } },
    ].map(data => "data: " + JSON.stringify(data) + "\n\n").join("");
    const fetch = vi.fn().mockResolvedValue(new Response(stream));
    vi.stubGlobal("fetch", fetch);
    expect((await POST(request({ stream: false }))).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
    const result = await POST(request({ reasoning_effort: "high" }));
    expect(await result.json()).toMatchObject({ ok: true, reasoning: true, reasoningTokens: 17, firstTokenMs: expect.any(Number) });
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ stream: true, reasoning_effort: "high" });
  });

  it("sends a real completion request with the saved provider credentials", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: "OK" } }] })));
    vi.stubGlobal("fetch", fetch);
    const response = await POST(request());
    expect(await response.json()).toEqual({ ok: true });
    expect(fetch).toHaveBeenCalledWith("https://provider.example/v1/chat/completions", expect.objectContaining({
      headers: { Authorization: "Bearer test-key", "Content-Type": "application/json" },
      body: JSON.stringify({ model: "test-model", messages: [{ role: "user", content: "Reply with OK only." }], stream: false }),
    }));
  });

  it.each([
    JSON.stringify({ error: { message: "Denied", code: "invalid_key", details: "x".repeat(20000) } }),
    "<html>Proxy error\nFull upstream details</html>",
  ])("preserves the complete upstream error body", async (raw) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(raw, { status: 401, statusText: "Unauthorized" })));
    const response = await POST(request());
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: `HTTP 401 Unauthorized\n\n${raw}` });
  });

  it.each(["not JSON", '{"error":{"message":"failed","code":123}}', '{"choices":[]}', '{"choices":{},"detail":"upstream failure"}'])("rejects invalid successful HTTP responses", async (raw) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(raw)));
    const response = await POST(request());
    expect(response.status).toBe(502);
    expect((await response.json()).error).toContain(raw);
  });

  it("includes the underlying cause of network failures", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("fetch failed", { cause: new Error("ECONNREFUSED") })));
    const response = await POST(request());
    const { error } = await response.json();
    expect(error).toContain("fetch failed");
    expect(error).toContain("ECONNREFUSED");
  });
});
