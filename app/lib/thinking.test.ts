import { describe, expect, it } from "vitest";
import { selectedMode, thinkingPreset, validateThinking, validateParams, presets } from "./thinking";

describe("thinking modes", () => {
  it.each(Object.keys(presets))("has a valid default for %s", (key) => {
    const config = validateThinking(thinkingPreset(key));
    expect(selectedMode(config, "deleted").id).toBe(config.defaultMode);
  });

  it.each(["messages", "stream", "model", "__proto__"])("protects %s", (key) => {
    expect(() => validateParams({ [key]: true })).toThrow();
  });

  it("rejects ambiguous or invalid configurations", () => {
    const config = thinkingPreset("deepseek");
    expect(() => validateThinking({ ...config, defaultMode: "unknown" })).toThrow();
    expect(() => validateThinking({ ...config, modes: [...config.modes, config.modes[0]] })).toThrow();
    expect(() => validateParams([])).toThrow();
    expect(() => validateParams(null)).toThrow();
  });
});
