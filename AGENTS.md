# Snow Phone development instructions

- Write every Snow Phone-generated model instruction in natural English. This includes system and developer prompts, application and state instructions, behavior constraints, tool definitions and parameter descriptions, output schemas, memory operations, autonomous actions, and model-facing error feedback.
- Keep UI language, instruction language, and character response language independent. UI language controls display only. Instruction language is English. Character response language comes from explicit user preferences, the character profile, and conversation context.
- Preserve original user and character personas, messages, user input, worldbook entries, book excerpts, social posts, notes, calendar entries, and memory contents. Wrap them with stable English labels and field names. Size-budget selection may omit context for a single request without rewriting the source.
- Keep system templates in a versioned prompt registry grouped by scene. Preserve existing semantics, reply style, and output contracts when migrating. Use stable English tool and schema identifiers independent of locale.
- Apply these rules to all Fastify language scenes and the internal model client. Use the server-side SQLite global configuration for all language calls. Run synthetic language, preservation, schema, and tool-interface tests. Keep user data and credentials out of fixtures and use mock providers unless a real call has been explicitly authorized.

## Engineering quality

- Work within the approved batch. Preserve the index, unstaged edits and untracked files before editing a dirty worktree. Store checkpoints locally, exclude credential files and user exports, and validate recovery in an independent directory. Do not reset, clean, overwrite, or publish existing work to create a checkpoint.
- Use the exact Node version in `.nvmrc` and npm version declared in `package.json`. Install from both lockfiles with `npm ci` and use the Chromium build selected by the locked Playwright package. Run `npm run test:all` for acceptance.
- For a bug fix, first capture the reproduction and add a focused automated test that fails for the expected reason. If an automated reproduction is technically unavailable, record the reason and reproducible manual steps. Separate environment failures from assertion failures.
- After the smallest in-scope fix, rerun the failing case and then the affected and full regression suites. Record the versions, commands, exit codes, counts, and unresolved failures. Keep assertions, timeouts, and required coverage intact. Report skipped or unavailable checks as unverified.
- Use synthetic fixtures, fresh browser contexts, and local providers for regression. Keep credentials, real user archives, and private logs out of fixtures, reports, and remote repositories. Report workflow configuration, local test results, and observed CI results independently.
