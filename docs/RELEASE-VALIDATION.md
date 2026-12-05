# Windows release validation

The release is identified by exact source commit, npm version, archive SHA256 and matching build identity. Install the actual published archive, not a newly repacked approximation. Removing private:true or editing publication metadata changes package bytes and requires renewed audit and acceptance.

Required release gates: authenticated repository/package ownership; original-code Apache-2.0 and third-party attribution; allowlisted public source with no private history or materials; pinned dependency/tool sources; a clean Windows run with zero Python skips; exact archive rebuild; actual archive mismatch rejection, isolated reads, install/upgrade/failure/rollback and installed payload agreement. Incomplete reports, false checks, missing required names or mismatched old/new hashes fail closed. No model calls are used for these checks.

The manual Windows workflow uses a fresh project environment, pinned Actions and locked dependencies, builds rg/rga from pinned upstream source and stages its runtime. Only synthetic acceptance reports are uploaded; binaries, credentials and user data are excluded. Downloaded reports must match the immutable source and archive SHA. Earlier failed or cancelled runs remain evidence, not passing runs.

Windows Server CI is not desktop interaction acceptance, a logon test, a non-admin test, live marketplace reload evidence or a retrieval-quality evaluation. Local tests are recorded separately. Actual npm-download installation must follow publication; marketplace submission follows that verification and the market contribution requirements.

The host/backend/browser compare frozen build identities and validate runtime inputs. These are consistency checks, not signatures. A process must restart after its code changes. Mismatches block business requests and retain health/cancellation; never quietly turn off AppContainer isolation.

npm account publishing may require interactive 2FA. Verify the registry's exact version, channel and downloaded archive after publication. Use the alpha dist-tag for prereleases and latest for the verified stable release.

## DEEP regression

The reproduced failure came from a ReAct input over the existing 64 KiB proxy limit, followed by a worker error handler that imported a parent-only module. The worker exited before writing its result. Regressions cover escaped UTF-8 request sizing, preservation of the question and instructions, and a structured result when the parent's rejection reaches the worker. The original failure was replayed with recorded responses in a local AppContainer, without calling a model provider. These checks measure execution and error reporting. Answer quality and general retrieval coverage are outside their scope.
