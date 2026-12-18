# Chat Web

Chat Web 是一个本地优先的 AI 对话工具，支持 OpenAI 兼容接口。对话、分组、模型配置和消息记录保存在本机 SQLite 数据库中。

## 功能

- 管理多个模型提供方和模型，可为不同对话切换模型。
- 使用流式响应，并支持停止生成和模型思考内容展示。
- 创建对话分组，为同一分组下的对话共享系统提示词。
- 编辑历史用户消息并从该位置重新生成回答。
- 渲染 Markdown/GFM、代码高亮，并支持复制消息或代码块。
- 在桌面端和移动端使用同一套响应式界面。

## 配置思考模式

在「设置 → 模型提供方」中选择供应商，新建或编辑模型。即使模型 ID 相同，不同模型记录也可以使用不同参数。

1. 选择与部署匹配的模板。新模型默认不发送思考参数，升级前已有的模型保留顶层和聊天模板双开关。
2. 点击模式左侧的圆点设置新对话的默认模式。点击模式名称可改名、复制、排序、删除或编辑 JSON。删除模式或切换模板后，可在下一次修改前点「撤销」恢复。
3. 在模式内展开「预览测试请求」检查 JSON。展开「测试思考配置」可测试正在编辑的模式，所有模式收起时测试默认模式。测试会向供应商发送真实请求，可能产生费用。测试全部会逐个调用各模式，可以中途停止。保存模型后，聊天输入框会显示对应的开关或模式菜单。

参数是合并到 `/chat/completions` 请求顶层的 JSON 对象。例如 `{"chat_template_kwargs":{"enable_thinking":true}}`。空对象 `{}` 让服务端决定是否思考，显式关闭需要使用后端支持的关闭参数。不能覆盖 `model`、`messages`、`stream`。配置会随工作区返回浏览器，请勿填写密钥。

模板包含常见候选档位，具体支持范围取决于模型、网关和推理引擎版本。预算模板使用示例字段 `thinking_budget`，请按部署修改。测试显示首个非空内容或思考片段的耗时、是否收到 `reasoning_content` 以及服务端返回的推理 token 用量。请求成功不能证明参数生效，未收到思考内容也不能证明思考已关闭。

对话按模型恢复最近发送时的模式。同一模型重新生成时优先使用原模式。历史消息仅保存模式 ID，修改该模式后重新生成会使用最新参数。切换模型、删除模式或历史消息缺少记录时使用当前可用模式。

## 本地开发

建议使用 Node.js 20 或更高版本。

```bash
npm install
cp .env.example .env.local
npm run dev
```

打开 [http://localhost:3000](http://localhost:3000)。首次启动时会自动创建数据库和默认的 OpenAI 提供方、模型及对话分组。

## 环境变量

| 变量 | 说明 |
| --- | --- |
| `OPENAI_API_KEY` | 默认 OpenAI 提供方使用的服务端 API Key。 |
| `OPENAI_BASE_URL` | 默认 OpenAI 兼容接口地址，缺省为 `https://api.openai.com/v1`。 |
| `OPENAI_COMPATIBLE_PROVIDERS` | 新数据库首次初始化时使用的提供方 JSON 数组。 |
| `CHAT_WEB_DB_PATH` | 可选的 SQLite 文件路径，缺省为 `data/chat-web.sqlite`。 |
| `NEXT_PUBLIC_GATEWAY_PREFIX` | 可选。网关以路径前缀转发、并在到达 Next.js 前剥离此前缀时，设置浏览器看到的前缀，例如 `/gateway/application`。修改后需要重新执行 `npm run build` 并重启。 |
| `CHAT_WEB_ALLOWED_ORIGINS` | 可选。网关未传递原始主机信息时，允许 API 写操作的外部 Origin，多个值以逗号分隔。 |

提供方也可以在设置面板中添加、编辑和删除。界面中录入的 API Key 保存在本机 SQLite 中，不会通过提供方查询接口返回浏览器；由环境变量提供的 Key 不会复制进数据库。

本项目没有用户账户和远程访问鉴权，适合在本机或可信网络环境中运行。

## 数据与命令

默认数据库位于 `data/chat-web.sqlite`，对应的 WAL/SHM 文件同样位于 `data/`。这些运行数据已被 Git 忽略。

```bash
npm test
npm run lint
npm run typecheck
npm run build
npm start
```
