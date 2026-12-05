# DSH Knowledge for Windows

A personal PDF/Markdown knowledge workspace for DSH. Sirchmunk is the primary retrieval engine; it uses an ordinary LLM without an embedding-model execution branch. Read source windows and navigate answer citations in the sidebar.

Version 0.1.0 requires Node 24+, Python 3.13, DSH >=0.2.2-rc.1 <0.3.0-0, a locally built AppContainer runtime, and your own model configuration. No runtime binaries or shared API key are bundled. Markdown and ordinary PDFs can be added from a local folder. PDF enhancement is optional and requires a separate provider configuration and consent for uploads. Retrieval can miss documents, conditions or one side of a comparison. Check the original passage before relying on an answer.

## Install and verify

1. Download the exact npm archive or the matching GitHub release asset and check SHA256 against the published checksum.
2. Extract it into an independent directory. Prepare Python dependencies and a runtime from the matching public source revision, following [RUNTIME-BUILD](docs/RUNTIME-BUILD.md).
3. Run the instance installer with explicit `--target`, `--python`, `--runtime-from` and matching `--tools-from`. Run `doctor` before `start`; missing/stale runtime is a failure, never a reason to disable isolation.
4. Open the instance's login link and add an existing DSH workspace. In **知识库**, choose **添加知识库**, preview a folder under that workspace, review issues and provider-consent scope, then build. Select the library in the message composer. Workspace defaults are separate.

See [QUICKSTART](docs/QUICKSTART.md) for exact commands, configuration, start/stop, updates and data-preserving uninstall. Source development uses `npm ci --ignore-scripts` and `npm run build`; this does not prepare Python or a runtime. Switching library affects subsequent calls only; source updates require a preview and renewed authorization.

## Upgrades and evidence

Upgrade both frontend and backend from the same audited package. A file replacement does not reload a running process. Compare build identities, restart the matching host/backend, and require runtime staging freshness. Mismatch blocks knowledge dispatch while preserving health/cancellation. Keep a previous app generation and user data for rollback.

The release's CI reports cover a fresh Windows Server runner, cold source/tool/runtime preparation, zero-skip Python checks and actual archive install/read/upgrade/rollback. They do not certify Windows 10/11 desktop interaction, logon triggers, live marketplace updates, ordinary non-admin accounts, or retrieval/answer quality. Never infer those from the installation checks.

Original code is Apache-2.0; third-party terms remain separate, including the AGPL rga source patch. Read [notices](THIRD-PARTY-NOTICES.md), [limitations](docs/LIMITATIONS.md), [privacy](docs/PRIVACY.md), [security](SECURITY.md), and [build consistency](docs/BUILD-CONSISTENCY.md). Do not attach private documents, credentials or raw sessions to public issues.
