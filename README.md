# DSH Knowledge

[English](README_EN.md) · [正式安装包](https://github.com/s1lencewill/dsh-knowledge-public/releases/tag/v0.1.0) · [npm](https://www.npmjs.com/package/@s1lencewill/dsh-knowledge) · [安装指南](docs/QUICKSTART.md)

![DSH Knowledge 的 PDF 与 Markdown 封面](docs/assets/cover.png)

DSH Knowledge 是 **DeepSeek Harness（DSH）的个人知识库插件**。把论文 PDF 和 Markdown 笔记整理到一个文件夹，在 DSH 输入框为会话选库，提问后从回答下方的「来源」回看摘录。PDF 有可核验的页码映射且原件版本一致时，可以在侧栏查看对应原页。

适合手上已有一组资料、想查清实验条件、逐条核对方法步骤，或把回答和出处一起交给同事复核的场景。

## 使用流程

![添加 PDF 和 Markdown 文件夹，在 DSH 提问，然后回看引用原页](docs/assets/workflow.png)

*图中为合成资料流程示意。*

1. **建库。** 在左栏打开「知识库」，添加工作区里的资料文件夹，查看 PDF 抽取结果与文件变更，再确认建库。
2. **提问。** 在消息输入框选择「使用知识库」，给当前会话选库。Sirchmunk 负责检索，DSH Agent 根据当前取得的证据组织回答。
3. **核对出处。** 打开回答下方的「来源」，按编号读摘录、查看行号或 PDF 页码。带原页入口的 PDF 可在侧栏查看曲线、坐标轴和原文。

## 主要功能

- **本地导入 PDF 和 Markdown。** 建库预检列出扫描页、抽取异常及待复核的页。更新目录前可预览新增、删除与变更的文件。
- **按会话选库。** 在输入框明确本轮资料范围，工作区默认库和当前会话选择可以分别设置。
- **证据可回查。** 摘录与文档版本绑定。原件发生变化时，旧引用会提示版本不一致。查看已返回的摘录或原页时，界面在本机读取展示材料。
- **按需增强解析。** 扫描件或复杂版式可选用已配置的 MinerU 通道，或导入已有解析结果。提交云端任务前可以查看文件去向及上传清单。

## 优点与取舍

| 优点 | 使用时要留意 |
| --- | --- |
| 在 DSH 对话里完成选库、提问和核对出处，适合一边问一边查原文。 | 当前安装面向 Windows，需要 Python 3.13 和本机 AppContainer 运行时，首次准备有一定成本。 |
| 默认检索由 Sirchmunk 通过文本检索和普通语言模型完成，无需嵌入模型或向量数据库。 | 需要配置可用的模型。远程模型可能接收授权范围内的相关文本，见[数据与隐私说明](docs/PRIVACY.md)。 |
| 引用保留逐字摘录、位置和文档版本，便于复核数字、单位、图注和上下文。 | 检索可能漏掉必要文献或段落。引用可定位代表位置已经核验，回答的主张是否成立仍需结合原文判断。 |
| 可按页核查 PDF 抽取问题，并为需要的文件使用增强解析。 | 本地默认抽取依赖 PDF 文本层。扫描件、双栏、公式和表格的抽取质量随文件而异，精确数值建议回原页。 |

## 和相似项目的区别

| 项目 | 适合的工作流 |
| --- | --- |
| **DSH Knowledge** | 在 DSH 里围绕一组 PDF 和 Markdown 提问，沿回答中的引用回到摘录、行号和原页。 |
| [DSH Markdown Reader](https://github.com/s1lencewill/dsh-markdown-reader) | 知道要读哪份 Markdown 时，用全屏阅读器看目录、公式、Mermaid 图表和长文档。可以与本插件一起用。 |
| [DSH Knowledge Cockpit](https://github.com/ElonBright-sudo/dsh-knowledge-cockpit) | 从侧栏观察现有 Markdown 知识库的规模、主题、增长和目录结构。 |
| [AnythingLLM](https://github.com/Mintplex-Labs/anything-llm) | 用独立的桌面或 Docker 应用建立文档聊天工作区，按需选择嵌入模型、向量库和模型提供方。 |

[Sirchmunk](https://github.com/modelscope/sirchmunk) 是本插件使用的检索引擎。本项目提供的是 DSH 的选库入口、原文引用面板，以及 Windows 上的安装、授权和隔离服务。

## 安装

环境要求为 **Windows、Node.js 24+、Python 3.13**，以及插件声明范围内的 DSH 宿主（`>=0.2.2-rc.1 <0.3.0-0`）。建议先用独立实例体验。

1. 从 [GitHub Release](https://github.com/s1lencewill/dsh-knowledge-public/releases/tag/v0.1.0) 或 npm 获取 `0.1.0`，用 Release 的 `SHA256SUMS` 校验压缩包。
2. 按[运行时构建指南](docs/RUNTIME-BUILD.md)准备本机 AppContainer 运行时和固定版本的检索工具。
3. 依据[安装指南](docs/QUICKSTART.md)运行 `trial/install.mjs`、`doctor` 和 `start`，再在 DSH 添加工作区与资料文件夹。通过市场或 npm 安装前端插件后，同样需要配置知识库服务。

[Windows 安装验收范围](docs/RELEASE-VALIDATION.md) · [前后端与运行时一致性](docs/BUILD-CONSISTENCY.md) · [已知限制](docs/LIMITATIONS.md)

## 许可证

原创代码采用 [Apache-2.0](LICENSE)。第三方组件及 rga 补丁的许可证见 [THIRD-PARTY-NOTICES](THIRD-PARTY-NOTICES.md)。报告问题时，请使用可公开的合成资料和脱敏日志。
