export type ThinkingMode = { id: string; label: string; params: Record<string, unknown> };
export type ThinkingConfig = { preset: string; defaultMode: string; modes: ThinkingMode[] };

const server = { id: "default", label: "跟随服务端", params: {} };
const effortLabels = { minimal: "极低", low: "低", medium: "中", high: "高", xhigh: "极高", max: "最大" };
function toggle(params: (enabled: boolean) => ThinkingMode["params"]) {
  return [
    { id: "off", label: "关闭", params: params(false) },
    { id: "on", label: "开启", params: params(true) },
  ];
}

export const presets: Record<string, { name: string; modes: ThinkingMode[] }> = {
  none: { name: "不配置思考", modes: [server] },
  openai: {
    name: "OpenAI · reasoning_effort",
    modes: [
      server,
      { id: "off", label: "关闭", params: { reasoning_effort: "none" } },
      ...(["minimal", "low", "medium", "high", "xhigh"] as const).map((id) => ({
        id,
        label: effortLabels[id],
        params: { reasoning_effort: id },
      })),
    ],
  },
  deepseek: {
    name: "DeepSeek · thinking + effort",
    modes: [
      server,
      { id: "off", label: "关闭", params: { thinking: { type: "disabled" } } },
      ...(["low", "high", "max"] as const).map((id) => ({
        id,
        label: effortLabels[id],
        params: { thinking: { type: "enabled" }, reasoning_effort: id },
      })),
    ],
  },
  template: {
    name: "聊天模板 · chat_template_kwargs",
    modes: toggle((enable_thinking) => ({ chat_template_kwargs: { enable_thinking } })),
  },
  boolean: { name: "顶层开关 · enable_thinking", modes: toggle((enable_thinking) => ({ enable_thinking })) },
  budget: {
    name: "预算示例 · thinking_budget",
    modes: [
      server,
      ...[1024, 8192, 32768].map((n) => ({
        id: String(n),
        label: n / 1024 + "K",
        params: { enable_thinking: true, thinking_budget: n },
      })),
    ],
  },
  legacy: {
    name: "旧版兼容 · 双开关",
    modes: toggle((enable_thinking) => ({ enable_thinking, chat_template_kwargs: { enable_thinking } })),
  },
  custom: { name: "自定义", modes: [server] },
};

export function thinkingPreset(preset: string): ThinkingConfig {
  const modes = presets[preset].modes;
  return { preset, defaultMode: modes[0].id, modes };
}

export function validateParams(params: unknown): asserts params is ThinkingMode["params"] {
  if (!params || typeof params !== "object" || Array.isArray(params)) throw new Error("参数必须是 JSON 对象");
  for (const key of Object.keys(params)) {
    if (["model", "messages", "stream", "__proto__", "constructor", "prototype"].includes(key)) {
      throw new Error("不能覆盖字段 " + key);
    }
  }
}

export function validateThinking(config: ThinkingConfig) {
  if (
    !config ||
    typeof config.preset !== "string" ||
    !Object.hasOwn(presets, config.preset) ||
    !Array.isArray(config.modes)
  ) {
    throw new Error("无效的思考配置");
  }
  const ids = new Set<string>();
  for (const mode of config.modes) {
    if (
      !mode ||
      typeof mode.id !== "string" ||
      !mode.id.trim() ||
      ids.has(mode.id) ||
      typeof mode.label !== "string" ||
      !mode.label.trim()
    )
      throw new Error("模式名称不能为空，编号必须唯一");
    validateParams(mode.params);
    ids.add(mode.id);
  }
  if (!ids.has(config.defaultMode)) throw new Error("请选择默认思考模式");
  return config;
}

export function selectedMode(config: ThinkingConfig, id?: string | null) {
  return (
    config.modes.find((mode) => mode.id === id) ?? config.modes.find((mode) => mode.id === config.defaultMode)!
  );
}
