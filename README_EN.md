# DSH Knowledge

[简体中文](README.md) · [Release](https://github.com/s1lencewill/dsh-knowledge-public/releases/tag/v0.1.0) · [npm](https://www.npmjs.com/package/@s1lencewill/dsh-knowledge) · [Quickstart](docs/QUICKSTART.md)

![DSH Knowledge cover with PDF and Markdown pages](docs/assets/cover.png)

DSH Knowledge is a **personal knowledge base plugin for DeepSeek Harness (DSH)**. Add a folder of PDFs and Markdown notes, select the library in the DSH composer, and ask a question. Use **Sources** below the answer to inspect the quoted passages. For PDFs with a verified page map and a matching original, the sidebar can show the cited page.

Use it when you already have a set of references and want to check a reported condition, work through a method, or share an answer with passages a colleague can verify.

## Workflow

![Add a PDF and Markdown folder, ask in DSH, and check the cited page](docs/assets/workflow.png)

*Workflow illustration with synthetic data.*

1. **Create a library.** In **Knowledge**, select a folder in your workspace, review the extraction and file changes, and confirm.
2. **Ask in DSH.** Select a library in the composer for this conversation. Sirchmunk retrieves passages and the DSH agent drafts the answer from the evidence available to it.
3. **Check the source.** Open **Sources** below the answer. Read the numbered excerpt and its line or page location. When page preview is available, inspect the PDF page alongside the answer.

## Features

- **Local PDF and Markdown intake.** Review extraction issues, pages with little extractable text, and a file-by-file preview before refreshing a library.
- **Conversation-scoped selection.** Choose the library for the conversation and manage the workspace default separately.
- **Traceable excerpts.** Quotes are tied to a document version. Changed originals are reported when viewing old references. Opening an existing excerpt or page preview reads the display material locally.
- **Optional PDF enhancement.** Use a configured MinerU route or import an existing result for scanned and complex documents. Review the upload destination and file list before submitting a cloud task.

## Strengths and trade-offs

| Strength | Trade-off |
| --- | --- |
| Library selection, questions, and source inspection fit inside a DSH conversation. | Installation currently targets Windows and requires a local Python 3.13 service and AppContainer runtime. |
| Sirchmunk uses text retrieval and a regular language model, with no embedding model or vector database required by this plugin. | The retrieval and answer models need configuration. A remote provider may receive authorized excerpts. See [Privacy](docs/PRIVACY.md). |
| Verbatim excerpts, locations, and document versions help readers verify values, units, and captions. | Retrieval can miss relevant passages or papers. Location verification identifies the excerpt. Whether it supports a claim requires reading the source. |
| Page-level extraction reports help users decide which documents could benefit from enhanced parsing. | Default local extraction relies on the PDF text layer. Scans, columns, equations, and tables vary in quality. Check the original page for exact values. |

## How it fits alongside similar projects

| Project | Best fit |
| --- | --- |
| **DSH Knowledge** | Ask across a PDF and Markdown library in DSH and follow answer references back to excerpts, line ranges, and source pages. |
| [DSH Markdown Reader](https://github.com/s1lencewill/dsh-markdown-reader) | Read a known Markdown file full-screen with an outline, math, Mermaid, and rich document controls. The two plugins can be used together. |
| [DSH Knowledge Cockpit](https://github.com/ElonBright-sudo/dsh-knowledge-cockpit) | Survey the structure, growth, topics, and recent changes of a local Markdown library in a sidebar dashboard. |
| [AnythingLLM](https://github.com/Mintplex-Labs/anything-llm) | Set up a standalone desktop or Docker document chat application with configurable embedders, vector stores, and model providers. |

[Sirchmunk](https://github.com/modelscope/sirchmunk) is the retrieval engine used by this plugin. DSH Knowledge adds library selection, the citation workbench, and a Windows service for installation, authorization, and isolation.

## Install

Bring **Windows, Node.js 24+, Python 3.13**, and a DSH runtime in the declared range (`>=0.2.2-rc.1 <0.3.0-0`). An independent instance is a good starting point.

1. Download `0.1.0` from [GitHub Releases](https://github.com/s1lencewill/dsh-knowledge-public/releases/tag/v0.1.0) or npm. Match its SHA256 to the checksum on the release.
2. Prepare the AppContainer runtime and pinned search tools with the [runtime build guide](docs/RUNTIME-BUILD.md).
3. Run `trial/install.mjs`, `doctor`, and `start` as described in the [quickstart](docs/QUICKSTART.md). Add a DSH workspace and select a document folder. Installing the DSH bundle through npm or a plugin catalogue still requires the knowledge service to be configured.

[Windows release checks](docs/RELEASE-VALIDATION.md) · [Build consistency](docs/BUILD-CONSISTENCY.md) · [Known limitations](docs/LIMITATIONS.md)

## License

Original code is licensed under [Apache-2.0](LICENSE). See the [third-party notices](THIRD-PARTY-NOTICES.md) for component and rga patch terms. Use public synthetic fixtures and sanitized logs in issue reports.
