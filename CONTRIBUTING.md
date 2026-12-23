# Contributing

This document is for people changing the `e2ectl` codebase.

If you are using the CLI, start with [README.md](./README.md) and the [user guides](./docs/user-guides/index.md). If you own CI, promotion readiness, or release execution, use [docs/maintainers/maintaining.md](./docs/maintainers/maintaining.md) and [docs/maintainers/releasing.md](./docs/maintainers/releasing.md).

## Requirements

- Node.js 26 for development, the version in `.nvmrc`. With nvm, run `nvm use` in the repo. The published CLI still supports Node.js 24 and later, and CI tests both.
- npm (the version bundled with that Node.js)

## Local Setup

```bash
npm install
make lint
make test
make build
npm run docs:check
npm run test:integration
```

Useful commands:

```bash
make dev
make coverage
npm run coverage:unit
npm run coverage:integration
npm pack --dry-run
node dist/app/index.js --help
```

## Branch Target

- `develop` is the normal target for feature work.
- `main` is the release branch.
- Use a release-only branch or PR target only when maintainers explicitly ask for it.

## Repository Layout

```text
src/
  app/          program, runtime, shared command options
  core/         errors, JSON, guards, waiting
  http/         shared HTTP transport and API failure handling
  config/       profiles, login and token check
  myaccount/    `e2ectl myaccount ...`: api.ts, index.ts and one folder per product
    dbaas/ eos/ image/ load-balancer/ node/ project/ reserved-ip/
    security-group/ snapshot/ ssh-key/ ssl/ support-ticket/ volume/ vpc/
  tir/          TIR commands (`e2ectl ...`): api.ts, index.ts and one folder per product
    account/ alert/ autoscale-group/ container/ database/ dataset/ endpoint/ firewall/
    image/ external-integration/ kubernetes/ load-balancer/ model/ model-library/
    notebook/ parameter-group/ pfs/ plan/ private-cluster/ project/ registry/
    reserved-ip/ security-group/ sfs/ ssh-key/ startup-script/ token/ token-factory/
    training-cluster/ vector-db/ vm/ vm-snapshot/ vpc/
docs/
  user-guides/
  maintainers/
```

## Architecture Rules

- `command.ts` defines CLI flags and delegates immediately.
- `service.ts` owns validation, defaults, prompts, and orchestration.
- `client.ts` owns reusable API paths and response parsing.
- `formatter.ts` owns human-readable output and deterministic `--json` output.
- `types.ts` owns interfaces and type aliases only.
- Shared transport and API failure handling stay in `src/http/`.
- A product is a folder such as `src/myaccount/node/`. Other code uses it only through its `index.ts`; the lint step enforces this.
- Start a new product with `make new-domain <platform>/<product>`, for example `make new-domain myaccount/eos`. It creates the files above with one `list` command and a test, and registers the product.
- Keep changes explicit and local. Avoid speculative abstractions and broad refactors.

For larger command families, prefer these supporting files when the domain needs them:

- `constants.ts`: shared domain constants such as validation patterns, supported option values, and pagination limits. Keep client-only endpoint constants private to `client.ts`.
- `normalizers.ts`: value-level validation and normalization, such as parsing IDs, trimming strings, validating flags, or converting empty API values to `null`.
- `mappers.ts`: structured data mapping, such as API response objects to service command-result objects.
- `errors.ts`: the product's error builders and the explainers that turn API failures into its messages.
- `command-flags.ts`: flag helpers and help texts that more than one command file of the product uses.

No source file may pass 1000 lines of code (blank lines and comments do not count); the lint step enforces this. When `service.ts` or `command.ts` grows past it, split it by job: one file per job, named for it (`create.ts`, `wait.ts`, `billing.ts`), and a `<job>-service.ts` with its `<job>-command.ts` for a group of sub-commands such as `attach` or `snapshot`. The split files stay inside the product folder and other code still reaches them only through `index.ts`.

Keep the service readable as orchestration:

```text
normalize input -> call client -> map response -> return command result
```

Keep a product's interfaces and type aliases in its `types.ts`, so coverage tools can exclude them consistently.

### TIR names

`tests/unit/app/tir-grammar.test.ts` checks most of these.

- `resize` changes a storage size in GB (`--disk` on compute, `--size` on storage). `scale` changes how many members run. `upgrade` changes the plan. `update` changes settings.
- Each product has one word for its members: `worker` on endpoints, `vm` on Auto Scaling Groups, `node` elsewhere. `replica` is only a database read replica, the training cluster log picker and the vector database replication factor.
- A count is the plural noun (`--nodes`, `--vms`, `--workers`, also with `--min-` and `--max-`). One member is `--<noun>-name`, and an id is `--<noun>-id`. `--count` is only for making several copies of a resource.
- Undo a verb with its pair: `create`/`delete` for a resource, `attach`/`detach` for a link to something that exists on its own, `add`/`remove` for an entry inside the parent.
- The same thing has the same flag on every product, for example `--public-image`.

### Shared TIR helpers

Every `tir` product uses these instead of its own copy:

- `toTirStatus()` (`src/tir/api.ts`): every `status` in output and every `--wait` check is the API value lower-cased, spaces and dashes as `_`, never renamed. Slurm `state` values pass through.
- TIR failures arrive already sorted: 403s carry `TIR_FORBIDDEN`, `TIR_FREE_LIMIT`, `TIR_BLOCKED`, `TIR_LOCKED` or `TIR_ACCOUNT_STATE`, and a write with an unknown outcome `TIR_WRITE_UNCERTAIN`. Decide from `httpStatus` and your own pre-read, and read the API's raw `errors` from `AppError.apiErrors`, never from the message text. A multi-id command that fails part way throws `withDoneIds(error, ids)` with the ids from its id flag, never the parent's id.
- `waitForStatus()` and `parseWaitTimeout()` (`src/core/waiter.ts`) for `--wait` and `--wait-timeout`: pass `poll: { intervalMs, timeoutMs: parseWaitTimeout(flag) }`; the timeout is a deadline, not a count of reads, checked between reads (a read in flight finishes). A wait whose reads keep failing throws exit 1 `WAIT_CHECK_FAILED` with the read error as `cause`; add the resource id to `details` if you catch it. `tirWaitTimeoutError()` for the timeout.
- `afterWrite(id, run)` (`src/tir/api.ts`) wraps everything after a create's POST or an update's PUT has succeeded: the `--wait` and the re-read that fills `item`. Every failure from `run` is rethrown as an `AppError` (anything else becomes `UNEXPECTED_ERROR`, with the original as `cause`) whose `doneIds` hold the written id, added to any ids it already had (`done_ids` in `--json`, `Done: <id>` in human output), with exit 5 turned into 1 and the code and message kept. The command prints no success envelope then, so stdout stays empty. Never set `doneIds` by hand for this.
- Exit codes: 2 when the CLI refused the command itself and sent no change, 1 when E2E refused it or the resource is in the wrong state, with a named code. A code always means the same thing. Every code is listed in `docs/user-guides/error-codes.md`; a test fails until a new one is added there.
- `normalizePositiveId()` / `normalizePositiveIds()` (`src/core/normalize.ts`) for ids; `parseMountFlag()` and `assertUniqueMountPaths()` (`src/tir/mount.ts`) for mounts.
- `confirmUnlessForced()` with `formatUpfrontChargeQuestion()` before an upfront committed charge; `withAfterTerm()` or `endOfTermSentence()` (`src/tir/api.ts`) add what happens at the end of the term. `resolveEndOfTerm()` (`src/tir/plan`) picks the end-of-term choice and the plan that follows it for a committed cluster plan, as the console does.
- `tirApiText()` gives the API's `errors` as one string to match domain texts; `rebuildError()` gives a failure a new code, message or next step and keeps its exit code unless told otherwise. `normalizeMinimumInteger()` (`src/core/normalize.ts`) for sizes.
- Storage and registry helpers for compute products, through each product's `index.ts`: `assertPfsLocation()` (`src/tir/pfs`) for every `--pfs-id`; `getTirSfsName()`, `getTirPfsName()`, `getTirDatasetName()` for training mounts; `buildImageRef()` (`src/tir/registry`) for `--registry-image <repo>:<tag>`, pinned by digest.
- `src/tir/locations.ts` is the one place that knows which TIR products a location lacks. Add a command path to its list when the console does not offer the product in Chennai3; use `assertOfferedIn()` for an option with its own locations.
- For compute creates: `resolveSshKeys()` (`src/tir/ssh-key`) turns key ids into the caller's saved key text, `chooseSshSecurityGroup()` (`src/tir/security-group`) picks the given group or the project's SSH group and warns when it does not open port 22, and `assertUsableReservedIp()` (`src/tir/reserved-ip`) checks a `--reserved-ip-id` is free here. Import them through each product's `index.ts`.
- `readTextInput()` (`src/core/text-input.ts`) reads a file flag, or stdin when the value is `-`.
- Containers and VMs share `src/tir/notebook` (through its `index.ts`): the one `/notebooks/` client, `readCompute()` (the guard every command runs first: not found, the other kind, `TIR_LOCKED`, `TIR_BLOCKED` with `allowBlocked` for stop, VM recovery mode), `toTirNotebookItem()` (the container/VM object), `parseNotebookMountFlag()` (the notebook-only mount paths) and `tirNotebookStatusLabel()` for tables.
- Plans and images are libraries, not commands: each compute command lists them with `listTirPlans()` / `renderTirPlanTable()` (`src/tir/plan`) and `toTirImageItems()` / `renderTirImageTable()` (`src/tir/image`).
- Fake-API tests shorten every TIR container poll with `E2ECTL_TEST_TIR_POLL_INTERVAL_MS`; values below 1000 ms are floored to 1000.

## Verification Before Review

Run this local gate before asking for review:

```bash
make lint
make test
make build
npm run docs:check
npm run coverage:unit
npm run test:integration
npm pack --dry-run
```

What each command covers:

- `make lint`: Prettier check, oxlint (`oxlint --type-aware --deny-warnings`, configured in `.oxlintrc.json`), and TypeScript `--noEmit`
- `make test`: default unit test lane
- `make build`: production build of the CLI
- `npm run docs:check`: repo-local Markdown link and anchor verification
- `npm run coverage:unit`: unit coverage gate
- `npm run test:integration`: integration suite against the built CLI
- `npm pack --dry-run`: publishable package preview

## Testing Expectations

- Put unit tests under `tests/unit/<platform>/<product>/`, for example `tests/unit/myaccount/node/`.
- Put integration tests under `tests/integration/<platform>/<product>/`.
- Update tests in the domain you changed.
- Treat `--json` output as a contract.
- Manual live lanes are opt-in only. Do not run destructive live smoke as part of normal feature work.
- For exact live-lane commands and env contracts, use [docs/maintainers/maintaining.md](./docs/maintainers/maintaining.md).

## Documentation Contract

Route updates by audience:

- [README.md](./README.md) is the product-facing front door for operators and evaluators.
- [docs/user-guides/](./docs/user-guides/index.md) is the canonical home for operator task guides, command-family guides, troubleshooting, and automation recipes.
- [CONTRIBUTING.md](./CONTRIBUTING.md) is the canonical home for contributor workflow, architecture, and verification expectations.
- [docs/maintainers/](./docs/maintainers/maintaining.md) is the canonical home for CI policy, promotion readiness, and release runbooks.

Keep one canonical home for each recurring fact. Prefer linking to the source-of-truth page instead of re-explaining the same workflow in multiple places.

### Docs Safety Contract

- Never use real-looking API keys, auth tokens, or config payloads in examples.
- Always use obvious placeholders such as `<api-key>`, `<auth-token>`, `<project-id>`, and `<node-id>`.
- Never tell users to paste raw secrets or full config files into issues, chats, or troubleshooting output.
- Troubleshooting guidance must explain what to redact before sharing command output.
- Automation examples should avoid patterns that leak secrets into shell history, CI logs, or screenshots.

## Commit Messages

This repository uses [Conventional Commits](https://www.conventionalcommits.org/). Release Please parses commit messages on `main` to decide the next version and to generate [CHANGELOG.md](./CHANGELOG.md), so the prefix you choose has real release consequences.

Format:

```text
<type>(<optional scope>): <short summary>

<optional body explaining what and why>

<optional footers>
```

Supported types and how they map to releases and the changelog:

| Type       | Version bump                  | Changelog section |
| ---------- | ----------------------------- | ----------------- |
| `feat`     | minor (`0.x` → `0.(x+1)`)     | Features          |
| `fix`      | patch (`0.0.x` → `0.0.(x+1)`) | Fixes             |
| `perf`     | patch                         | Performance       |
| `refactor` | patch                         | Internal          |
| `docs`     | none                          | hidden            |
| `test`     | none                          | hidden            |
| `chore`    | none                          | hidden            |
| `ci`       | none                          | hidden            |
| `build`    | none                          | hidden            |

Guidance:

- Write the summary in the imperative mood and keep it under ~72 characters.
- Use a scope to point at the affected domain, such as `feat(node):` or `fix(load-balancer):`.
- Mark breaking changes with a `!` after the type/scope (`feat!:`) or a `BREAKING CHANGE:` footer. While the package is `0.x`, a breaking change bumps the minor version.
- Hidden types (`docs`, `chore`, `ci`, etc.) do not appear in the changelog and do not trigger a release on their own.

### Forcing a specific release version

To make Release Please cut an exact version regardless of the inferred bump, add a `Release-As:` footer to a commit on `main`:

```text
chore: release e2ectl 0.6.2

Release-As: 0.6.2
```

Use this sparingly — for example, to align with a coordinated release or to recover after a versioning mistake. Normal feature work should let the conventional-commit types drive the version automatically.

## Pull Requests

- Keep changes small and reviewable.
- Avoid unrelated cleanup in the same PR.
- Include the verification commands you actually ran.
- Call out any user-visible docs updates.
- Use Conventional Commits such as `feat:`, `fix:`, `refactor:`, or `chore:`. See [Commit Messages](#commit-messages) for the full convention.

## Release Automation

- Release Please owns [CHANGELOG.md](./CHANGELOG.md) and package version updates on `main`.
- Do not hand-edit `package.json` versions or changelog entries in normal feature work.
- If release automation changes, update [docs/maintainers/releasing.md](./docs/maintainers/releasing.md) in the same PR.
