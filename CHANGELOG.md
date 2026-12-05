# Changelog

## 0.1.0

- Select the session library before sending the first message. Browse documents from the knowledge library and inspect excerpts and verified PDF pages beside the answer.
- Build a local library from Markdown and PDF. For selected PDFs, preview compatible existing results or opt in to MinerU enhancement. The interface shows the available backend, result provenance and upload scope.
- Preserve fallback retrieval from locally located primary-source passages when the engine's candidate set is incomplete. Retrieval and answer quality still depend on coverage and evidence.
- Fix the reproduced DEEP worker failure in which a large ReAct observation hit the 64 KiB request gate and the error handler failed before writing the result. DEEP now fits whole observation lines within the existing gate. A request that cannot fit retains a structured rejection.
- Keep the staged runtime and plugin build identities checked during install and upgrade. The runtime is prepared separately from the pinned source and tool paths.

## 0.1.0-alpha.4 — preparation (2026-10-10)

Cumulative review snapshot: query lifecycle recovery and cancellation, v4 closing context, source/answer citation contracts, source workspace reliability and layout, manual auto-open preference, library onboarding and per-library catalogues, library selection/defaults and previewed updates. No clean Windows or full retrieval-quality claim. The snapshot derives from an allowlisted working tree, not a previously published alpha.3 package.
