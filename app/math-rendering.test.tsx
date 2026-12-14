// @vitest-environment jsdom
import React from "react";
import { render, cleanup } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MessageMarkdown } from "./message-markdown";

afterEach(cleanup);
it("renders inline and display math in assistant messages while preserving code", () => {
  vi.stubGlobal("React", React);
  const { container } = render(<MessageMarkdown>{String.raw`LayerNorm 向量 $\mathbf{x} \in \mathbb{R}^d$。

$$
\text{LN}(\mathbf{x}) = \frac{\mathbf{x} - \mu}{\sqrt{\sigma^2 + \epsilon}} \odot \boldsymbol{\gamma} + \boldsymbol{\beta}
$$

代码：\`$x$\``.replaceAll('\\`', '`')}</MessageMarkdown>);
  expect(container.querySelectorAll('.katex')).toHaveLength(2);
  expect(container.querySelectorAll('.katex-display')).toHaveLength(1);
  expect(container.querySelector('code')?.textContent).toBe('$x$');
});
