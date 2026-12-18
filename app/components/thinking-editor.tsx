"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowUp, ArrowDown, ChevronDown, Copy, Plus, Trash2 } from "lucide-react";
import { buildModelTestBody } from "../lib/model-call-parameters";
import {
  presets,
  ThinkingConfig,
  ThinkingMode,
  thinkingPreset,
  validateParams,
  validateThinking,
} from "../lib/thinking";

function draftOf(config: ThinkingConfig) {
  return {
    ...config,
    modes: config.modes.map(({ id, label, params }) => ({ id, label, json: JSON.stringify(params, null, 2) })),
  };
}

type Draft = ReturnType<typeof draftOf>;
type Mode = Draft["modes"][number];

function inspectMode(mode: Mode, modes: Mode[]) {
  const label = mode.label.trim();
  if (!label) return { error: "请输入模式名称" };
  if (modes.some((m) => m !== mode && m.label.trim() === label)) return { error: "模式名称重复，请修改" };
  try {
    const params = JSON.parse(mode.json);
    validateParams(params);
    return { value: { id: mode.id, label, params } };
  } catch (error) {
    return { error: error instanceof SyntaxError ? "请检查 JSON 格式" : (error as Error).message };
  }
}

function uniqueName(base: string, modes: Mode[]) {
  let label = base;
  for (let i = 2; modes.some((m) => m.label.trim() === label); i++) label = base + " " + i;
  return label;
}

function revealDetails({ currentTarget }: React.SyntheticEvent<HTMLDetailsElement>) {
  if (currentTarget.open) currentTarget.scrollIntoView?.({ block: "nearest" });
}

export type TestMetrics = {
  status: number;
  firstTokenMs: number;
  reasoning: boolean;
  reasoningTokens: number | null;
};

export function ThinkingEditor({
  initial,
  model,
  onTest,
}: {
  initial?: ThinkingConfig;
  model: string;
  onTest: (params: ThinkingMode["params"], signal: AbortSignal) => Promise<TestMetrics>;
}) {
  const [draft, setDraft] = useState(() => draftOf(initial ?? thinkingPreset("none")));
  const [expanded, setExpanded] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ draft: Draft; removed?: Mode } | null>(null);
  const editor = useRef<HTMLElement>(null);
  const activeRow = useRef<HTMLDivElement>(null);
  const removedRow = useRef<HTMLDivElement>(null);
  const activeIndex = draft.modes.findIndex((mode) => mode.id === expanded);
  useLayoutEffect(() => {
    editor.current?.closest("form")?.scrollIntoView?.({ block: "start" });
  }, []);
  const focusName = useRef<string | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (expanded && focusName.current === expanded) {
      nameInput.current?.focus({ preventScroll: true });
      nameInput.current?.select();
      focusName.current = null;
    }
    activeRow.current?.scrollIntoView?.({ block: "nearest" });
  }, [expanded, activeIndex]);
  useLayoutEffect(() => {
    removedRow.current?.scrollIntoView?.({ block: "nearest" });
  }, [undo?.removed]);
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<string[]>([]);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    setResults([]);
    return () => controller.current?.abort();
  }, [draft, model]);

  const checked = draft.modes.map((mode) => inspectMode(mode, draft.modes));
  const error = checked.find((item) => item.error)?.error ?? "";
  const config = error ? undefined : { ...draft, modes: checked.map((item) => item.value!) };
  const testMode = config?.modes.find((mode) => mode.id === (expanded ?? draft.defaultMode));
  const template = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    template.current?.setCustomValidity(error);
  }, [error]);

  function changeModes(modes: Mode[]) {
    setUndo(null);
    setDraft({
      preset: "custom",
      modes,
      defaultMode: modes.some((m) => m.id === draft.defaultMode) ? draft.defaultMode : modes[0].id,
    });
  }

  function updateMode(mode: Mode, patch: Partial<Mode>) {
    changeModes(draft.modes.map((m) => (m === mode ? { ...mode, ...patch } : m)));
  }

  function addMode(source?: Mode) {
    const id = "mode-" + Date.now();
    const label = uniqueName(source ? source.label.trim() + " 副本" : "新模式", draft.modes);
    const modes = [...draft.modes];
    modes.splice(source ? modes.indexOf(source) + 1 : modes.length, 0, { id, label, json: source?.json ?? "{}" });
    focusName.current = id;
    changeModes(modes);
    setExpanded(id);
  }

  function move(index: number, offset: number) {
    const modes = [...draft.modes];
    const [mode] = modes.splice(index, 1);
    modes.splice(index + offset, 0, mode);
    changeModes(modes);
  }

  async function test(modes: ThinkingMode[]) {
    if (running) return;
    const request = new AbortController();
    controller.current = request;
    setRunning(true);
    setResults([]);
    for (const item of modes) {
      if (request.signal.aborted) break;
      let message;
      try {
        const metrics = await onTest(item.params, request.signal);
        message =
          "HTTP " +
          metrics.status +
          " · 首 Token " +
          metrics.firstTokenMs +
          " ms · " +
          (metrics.reasoning ? "收到思考内容" : "未收到思考内容") +
          " · 推理 Token " +
          (metrics.reasoningTokens ?? "未返回");
      } catch (e) {
        message = (e as Error).message;
      }
      if (!request.signal.aborted) setResults((previous) => [...previous, item.label + " · " + message]);
    }
    controller.current = null;
    setRunning(false);
  }

  function restore() {
    if (!undo) return;
    setDraft(undo.draft);
    setExpanded(undo.removed?.id ?? null);
    setUndo(null);
  }

  const rows = undo?.removed ? undo.draft.modes : draft.modes;
  return (
    <section ref={editor} className="thinking-editor" aria-label="思考配置">
      <input type="hidden" name="thinking" value={JSON.stringify(config) ?? ""} />
      <fieldset disabled={running}>
        <label>
          思考参数模板
          <select
            ref={template}
            value={draft.preset}
            onChange={(e) => {
              const preset = e.target.value;
              setUndo({ draft });
              if (preset === "custom" && draft.preset !== "none") return setDraft({ ...draft, preset });
              const next = draftOf(thinkingPreset(preset));
              setDraft(next);
              setExpanded(null);
            }}
          >
            {Object.entries(presets).map(([id, preset]) => (
              <option key={id} value={id}>
                {preset.name}
              </option>
            ))}
          </select>
        </label>
        {undo && !undo.removed && (
          <button type="button" onClick={restore}>
            撤销
          </button>
        )}
      </fieldset>
      {draft.preset !== "none" && (
        <>
          <div className="mode-heading">
            <strong>思考模式</strong>
            <button type="button" disabled={running} onClick={() => addMode()}>
              <Plus size={14} />
              添加模式
            </button>
          </div>
          <div className="mode-list">
            {rows.map((mode) => {
              if (mode === undo?.removed) {
                return (
                  <div key={mode.id} ref={removedRow} className="mode-entry mode-removed">
                    <span>已删除「{mode.label || "未命名"}」</span>
                    <button type="button" disabled={running} onClick={restore}>
                      撤销
                    </button>
                  </div>
                );
              }
              const index = draft.modes.indexOf(mode);
              const open = expanded === mode.id;
              const active = draft.defaultMode === mode.id;
              const item = checked[index];
              const label = mode.label.trim() || "未命名";
              return (
                <div key={mode.id} ref={open ? activeRow : null} className="mode-entry">
                  <fieldset className="mode-row" disabled={running}>
                    <label className="mode-default" title={"将「" + label + "」设为默认"}>
                      <input
                        type="radio"
                        name="defaultMode"
                        aria-label={"默认模式 " + label}
                        checked={active}
                        onChange={() => {
                          setUndo(null);
                          setDraft({ ...draft, defaultMode: mode.id });
                        }}
                      />
                      {active && <span>默认</span>}
                    </label>
                    <button
                      type="button"
                      className="mode-expand"
                      aria-expanded={open}
                      onClick={() => setExpanded(open ? null : mode.id)}
                    >
                      <strong>{label}</strong>
                      {!open && item.error && <span role="alert">{item.error}</span>}
                      <span>{open ? "收起" : "编辑"}</span>
                      <ChevronDown size={14} />
                    </button>
                  </fieldset>
                  {open && (
                    <div className="mode-body">
                      <fieldset disabled={running}>
                        <label>
                          模式名称
                          <input
                            ref={nameInput}
                            value={mode.label}
                            onChange={(e) => updateMode(mode, { label: e.target.value })}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") e.preventDefault();
                            }}
                          />
                        </label>
                      </fieldset>
                      <div className="mode-tools">
                        <button type="button" disabled={running} onClick={() => addMode(mode)}>
                          <Copy size={14} />
                          复制
                        </button>
                        <button type="button" disabled={running || !index} onClick={() => move(index, -1)}>
                          <ArrowUp size={14} />
                          上移
                        </button>
                        <button
                          type="button"
                          disabled={running || index === draft.modes.length - 1}
                          onClick={() => move(index, 1)}
                        >
                          <ArrowDown size={14} />
                          下移
                        </button>
                        <button
                          type="button"
                          disabled={running || draft.modes.length === 1}
                          onClick={() => {
                            changeModes(draft.modes.filter((m) => m !== mode));
                            setUndo({ draft, removed: mode });
                            setExpanded(null);
                          }}
                        >
                          <Trash2 size={14} />
                          删除
                        </button>
                      </div>
                      <label>
                        请求附加参数（JSON）
                        <textarea
                          rows={Math.min(8, Math.max(3, mode.json.split("\n").length))}
                          spellCheck={false}
                          disabled={running}
                          value={mode.json}
                          onChange={(e) => updateMode(mode, { json: e.target.value })}
                        />
                      </label>
                      {item.error && <p role="alert">{item.error}</p>}
                      <p>
                        填 <code>{"{}"}</code> 跟随服务端。请勿填写密钥。
                      </p>
                      {item.value && (
                        <details className="mode-details" onToggle={revealDetails}>
                          <summary>预览测试请求</summary>
                          <pre>{JSON.stringify(buildModelTestBody(model.trim(), item.value.params), null, 2)}</pre>
                        </details>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
      <details className="mode-details" onToggle={revealDetails}>
        <summary>测试思考配置</summary>
        {draft.preset === "none" && <pre>{JSON.stringify(buildModelTestBody(model.trim(), {}), null, 2)}</pre>}
        <p>测试会实际调用模型，可能产生费用。请求成功不代表后端采纳了参数。</p>
        <div className="mode-tabs">
          {running ? (
            <button type="button" onClick={() => controller.current?.abort()}>
              停止测试
            </button>
          ) : (
            config &&
            testMode && (
              <>
                <button type="button" disabled={!model.trim()} onClick={() => test([testMode])}>
                  测试 · {testMode.label}
                </button>
                {config.modes.length > 1 && (
                  <button type="button" disabled={!model.trim()} onClick={() => test(config.modes)}>
                    测试全部（{config.modes.length} 次）
                  </button>
                )}
              </>
            )
          )}
          {error && <span>请先修正模式配置</span>}
        </div>
        <div role="status">
          {results.map((line, i) => (
            <pre key={i}>{line}</pre>
          ))}
        </div>
      </details>
    </section>
  );
}
