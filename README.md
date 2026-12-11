# Agent 桌面版

基于 [Claude Agent SDK](https://github.com/anthropics/claude-agent-sdk-typescript)(MIT)自研的桌面编程 Agent。Electron + React + TypeScript 构建,支持多种国产大模型后端,在本地工作目录里读代码、写文件、执行命令,每次工具调用前向你确认。

## 功能

- **多模型后端**:DeepSeek、硅基流动、通义千问内置预设;支持自定义 Anthropic / OpenAI 兼容端点(中转站),一键拉取中转站模型列表
- **内置协议转换**:OpenAI 兼容端点(如千问)经本地桥接服务实时翻译为 Anthropic 协议,流式输出、工具调用、图片输入全兼容
- **流式对话**:回复逐字输出,工具执行以卡片实时展示(输入/输出可展开、可复制)
- **权限确认**:每次工具调用弹窗确认,可"本次会话始终允许"或全局自动批准
- **多会话**:会话自动保存、恢复,支持重命名、回滚式重新发送、导出 Markdown
- **知识库**:文档切片 + 向量检索(硅基流动 bge-m3 embedding),提问时只注入最相关的片段;未配置 embedding Key 时自动降级为关键词检索
- **MCP 连接器**:stdio / sse / http 三种类型,外部工具直接进入 agent 工具列表
- **图片输入**:拖拽/粘贴图片发给视觉模型
- **其他**:思考深度切换(低/中/高)、深浅主题与 5 种强调色、快捷键(Ctrl+N 新建会话、Ctrl+E 导出)

## 快速开始

要求:Node.js 18+(开发环境 Node 24 验证)。

```bash
npm install
npm run dev
```

国内网络建议给 Electron 二进制配镜像:

```bash
# PowerShell
$env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
npm install
```

打包 Windows 免安装版 / 安装包:

```bash
npm run build:win
```

首次使用:打开应用 → 设置 → 选择模型后端 → 填入 API Key → 保存并测试连接 → 开始对话。

## 配置说明

- 配置与 API Key 仅存本机:`%APPDATA%/agent-desktop/providers.json`(Windows)
- 会话数据:`%APPDATA%/agent-desktop/sessions/`
- DeepSeek 官方 Anthropic 兼容端点不提供模型列表接口,预设名单可直接选用;中转站可用「刷新模型列表」拉取全量在售模型

## 架构

```
src/
├── main/          # Electron 主进程
│   ├── agent.ts       # Claude Agent SDK 会话管理(流式事件、权限回调、历史重放)
│   ├── bridge.ts      # Anthropic ↔ OpenAI 协议转换桥(本地 HTTP)
│   ├── providers.ts   # 多 provider 配置存储与测试
│   ├── knowledge.ts   # 知识库文件收集与容量控制
│   └── sessions.ts    # 会话持久化
├── preload/       # contextBridge IPC
├── renderer/      # React 界面(聊天、会话、抽屉、设置)
└── shared/        # 主进程/渲染层共享类型
```

## 技术要点

- 引擎为 Claude Agent SDK(与 Claude Code 同源),通过 `ANTHROPIC_BASE_URL` / `ANTHROPIC_AUTH_TOKEN` 指向第三方端点
- 会话延续:历史对话(含工具调用与结果)按 Anthropic 重放协议回传,实现"接着聊"
- 权限:`canUseTool` 回调接管所有工具审批,渲染层弹窗裁决
- 协议桥:Anthropic Messages(含 SSE 流式事件)→ OpenAI chat/completions 双向映射,支持 tool_calls / tool_result / 图片 / 用量字段

## 免责声明

本项目仅供学习交流。使用各模型服务商 API 请遵守其服务条款;模型 ID 与价格可能变动,以官方文档为准。
