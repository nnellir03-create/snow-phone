# Snow Phone development instructions

## Start with the task

- Check the branch and working changes. Search [the module index](docs/MODULE_INDEX.md) for one matching row. Read the linked entry point and the relevant symbol or test first. Expand only along a dependency, changed contract or failing case. For setup, recovery or release, open the relevant [handoff section](docs/PROJECT_HANDOFF.md). Read archives only for a named historical question.
- Before touching models, tools, prompts, context, user content or language tests, follow [the model rules](docs/MODEL_RULES.md). Keep generated instructions in English and preserve original user and character content.
- For documentation-only changes check links, affected references and the diff. For code changes start with focused checks. Keep the full acceptance gate for implementation and release. Report checks actually run and any gaps.

## Engineering quality

- Work within the approved batch. Preserve the index, unstaged edits and untracked files before editing a dirty worktree. Store checkpoints locally, exclude credential files and user exports, and validate recovery in an independent directory. Do not reset, clean, overwrite, or publish existing work to create a checkpoint.
- Use the exact Node version in `.nvmrc` and npm version declared in `package.json`. Install from both lockfiles with `npm ci` and use the Chromium build selected by the locked Playwright package. Run `npm run test:all` for acceptance.
- For a bug fix, first capture the reproduction and add a focused automated test that fails for the expected reason. If an automated reproduction is technically unavailable, record the reason and reproducible manual steps. Separate environment failures from assertion failures.
- After the smallest in-scope fix, rerun the failing case and then the affected and full regression suites. Record the versions, commands, exit codes, counts, and unresolved failures. Keep assertions, timeouts, and required coverage intact. Report skipped or unavailable checks as unverified.
- Use synthetic fixtures, fresh browser contexts, and local providers for regression. Keep credentials, real user archives, and private logs out of fixtures, reports, and remote repositories. Report workflow configuration, local test results, and observed CI results independently.
