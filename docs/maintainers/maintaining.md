# Maintaining e2ectl

This document is for maintainers who own branch policy, CI health, promotion readiness, and live verification.

For contributor workflow, use [CONTRIBUTING.md](../../CONTRIBUTING.md). For release execution, use [releasing.md](./releasing.md).

## Branch Policy

- `develop` is the integration and hardening branch.
- `main` is the release branch.
- Land normal feature work in `develop` first.
- Promote only a green `develop` commit to `main`.
- Keep `main` protected behind pull request checks and merge queue policy where configured.

## CI And Promotion Gate

The reference contract is [`.github/workflows/verify.yml`](../../.github/workflows/verify.yml).

Linux is the authoritative promotion gate:

```bash
make lint
npm run docs:check
npm run coverage:unit
npm run coverage:integration
env npm_config_cache=/tmp/e2ectl-npm-cache npm pack --dry-run
```

The CI matrix is:

- Linux: lint, docs check, build, unit coverage upload, package dry run, and the new product generator
- Linux, in its own job because it is the slowest part: integration tests with coverage upload
- Linux on Node 24: unit tests, build, and integration tests on the oldest Node version e2ectl supports
- macOS (optional, in `macos.yml`): unit tests, build, integration tests, and package dry run. Runs after a merge to `develop`, or by hand from the Actions tab
- Windows: package install, help, and `--json` smoke

Notes:

- Public runtime support starts at Node.js 24.
- Every job except the Node 24 one, and the release workflow, uses the Node version in `.nvmrc` (Node 26).
- Linux uploads both `coverage/unit/lcov.info` and `coverage/integration/lcov.info` to Codecov using the `unit` and `integration` flags.
- `release-please.yml` stays smaller than `verify.yml`: release-time verification is Linux-only, while cross-platform confidence happens before promotion.
- `E2ECTL_MYACCOUNT_BASE_URL` is used in CI to point the built CLI at the fake MyAccount API.

## Manual Live Verification

Live lanes are strongly recommended before the first public release and future release candidates, but they are not mandatory CI or branch-protection gates.

Build the CLI first:

```bash
make build
```

Live tests live under `tests/manual/` and are split by risk:

- `npm run test:manual`: read-only API checks
- `npm run test:manual:smoke`: destructive disposable-resource smoke checks
- `npm run test:manual:dbaas`: destructive DBaaS lifecycle checks
- `npm run test:manual:lb`: destructive LB lifecycle checks

### Safe Read-Only Lane

Run only after `make build`.

Command:

```bash
E2ECTL_RUN_MANUAL_E2E=1 \
E2E_API_KEY=... \
E2E_AUTH_TOKEN=... \
E2E_MYACCOUNT_PROJECT_ID=... \
E2E_MYACCOUNT_LOCATION=... \
npm run test:manual
```

Required read-only env vars:

- `E2ECTL_RUN_MANUAL_E2E=1`
- `E2E_API_KEY`
- `E2E_AUTH_TOKEN`
- `E2E_MYACCOUNT_PROJECT_ID`
- `E2E_MYACCOUNT_LOCATION`

The lane now proves both direct env-backed reads and config-backed operator usage:

- it creates a temp `HOME`
- it imports one disposable saved profile from the base env credentials
- it saves the default profile and default project/location context on that profile
- it runs representative built-CLI read commands without `E2E_API_KEY`, `E2E_AUTH_TOKEN`, `E2E_MYACCOUNT_PROJECT_ID`, or `E2E_MYACCOUNT_LOCATION` in the command env
- it still runs the existing list-safe and fixture-based detail/get checks

Always-covered domains:

- node
- project
- reserved-ip
- volume
- vpc
- security-group
- ssh-key
- load-balancer
- ssl

Optional fixture env vars enable resource-specific get checks:

- `E2ECTL_MANUAL_DBAAS_ID`
- `E2ECTL_MANUAL_LB_ID`
- `E2ECTL_MANUAL_NODE_ID`
- `E2ECTL_MANUAL_RESERVED_IP`
- `E2ECTL_MANUAL_VOLUME_ID`
- `E2ECTL_MANUAL_VPC_ID`
- `E2ECTL_MANUAL_SECURITY_GROUP_ID`
- `E2ECTL_MANUAL_SSH_KEY_ID`

### Destructive Smoke Lane

Run only after `make build`.

Command:

```bash
E2E_API_KEY=... \
E2E_AUTH_TOKEN=... \
E2E_MYACCOUNT_PROJECT_ID=... \
E2E_MYACCOUNT_LOCATION=... \
E2ECTL_SMOKE_NODE_PLAN=... \
E2ECTL_SMOKE_NODE_IMAGE=... \
E2ECTL_SMOKE_UPGRADE_PLAN=... \
E2ECTL_SMOKE_UPGRADE_IMAGE=... \
npm run test:manual:smoke
```

Required smoke env vars:

- `E2E_API_KEY`
- `E2E_AUTH_TOKEN`
- `E2E_MYACCOUNT_PROJECT_ID`
- `E2E_MYACCOUNT_LOCATION`
- `E2ECTL_SMOKE_NODE_PLAN`
- `E2ECTL_SMOKE_NODE_IMAGE`
- `E2ECTL_SMOKE_UPGRADE_PLAN`
- `E2ECTL_SMOKE_UPGRADE_IMAGE`

For `E2ECTL_SMOKE_NODE_PLAN` and `E2ECTL_SMOKE_UPGRADE_PLAN`, use the full `items[].plan` value from `e2ectl --json myaccount node plan list ...`, not the shorter `sku` label.

Optional smoke env vars:

- `E2ECTL_SMOKE_PREFIX` (26 characters or fewer, so node names stay within E2E's 50-character limit)
- `E2ECTL_SMOKE_MANIFEST` (each smoke test adds its run prefix to this path, so the two tests never share a manifest)

Validation rules:

- the smoke env parser fails once with one aggregated missing-env error
- the upgrade target must differ from the create target in at least one of plan or image

Expanded destructive proof surface:

- node create/delete
- node security-group attach/detach
- node volume attach/detach
- node vpc attach/detach
- node ssh-key attach
- node power-off
- node power-on
- node image create
- node upgrade
- reserved-ip create/get/attach/detach/delete/reserve
- volume create/get/delete
- vpc create/get/delete
- ssh-key create/get/delete

Cleanup command:

```bash
npm run test:manual:smoke:cleanup -- --manifest <path>
```

By default, destructive-smoke manifests are written under `.manual-smoke/` in the repo root so a routine `make build` does not erase the recovery file before cleanup can replay.

Cleanup order:

1. addon reserved IP detach
2. attached volume detach
3. attached VPC detach
4. node delete
5. reserved IP delete
6. volume delete
7. VPC delete
8. saved image delete
9. SSH key delete
10. security group delete
11. temp rules file cleanup

Cleanup behavior:

- cleanup still tries the built CLI first for supported delete and detach flows
- it falls back to direct clients only when CLI cleanup fails
- saved image cleanup should use `e2ectl myaccount image delete` first and fall back to the cleanup-only direct client path only if CLI cleanup fails
- already-gone cleanup responses are treated as successful so interrupted smoke runs can be replayed safely

### DBaaS Destructive Lane

This lane creates and deletes an actual DBaaS cluster and VPC. Run it only with disposable quota and credentials.

Command:

```bash
read -r -s -p "DBaaS password: " E2ECTL_MANUAL_DBAAS_PASSWORD
printf '\n'
export E2ECTL_MANUAL_DBAAS_PASSWORD

E2ECTL_RUN_MANUAL_E2E=1 \
E2E_API_KEY=... \
E2E_AUTH_TOKEN=... \
E2E_MYACCOUNT_PROJECT_ID=... \
E2E_MYACCOUNT_LOCATION=... \
E2ECTL_MANUAL_DBAAS_TYPE=postgres \
E2ECTL_MANUAL_DBAAS_VERSION=16 \
E2ECTL_MANUAL_DBAAS_PLAN="DBS.16GB" \
E2ECTL_MANUAL_DBAAS_DATABASE_NAME=testdb \
npm run test:manual:dbaas

unset E2ECTL_MANUAL_DBAAS_PASSWORD
```

Required env vars:

- `E2ECTL_RUN_MANUAL_E2E=1`
- `E2E_API_KEY`
- `E2E_AUTH_TOKEN`
- `E2E_MYACCOUNT_PROJECT_ID`
- `E2E_MYACCOUNT_LOCATION`
- `E2ECTL_MANUAL_DBAAS_TYPE`
- `E2ECTL_MANUAL_DBAAS_VERSION`
- `E2ECTL_MANUAL_DBAAS_PLAN`
- `E2ECTL_MANUAL_DBAAS_DATABASE_NAME`
- `E2ECTL_MANUAL_DBAAS_PASSWORD`

Use the full DBaaS plan name from `dbaas plan list`, for example `DBS.16GB`. The password must satisfy the platform policy. The manual test reads the password from `E2ECTL_MANUAL_DBAAS_PASSWORD`, then passes it to the built CLI through stdin with `--password-file -` so it does not appear in the child process argv.

If a DBaaS operation fails because the cluster is not yet running, wait for `dbaas get <id>` to report `Running` before retrying. On failure, check `.manual-dbaas/*-manifest.json` before doing any manual cleanup.

### LB Destructive Lane

This lane creates and deletes an actual load balancer, performing the full lifecycle: create, VPC attach/detach, backend group add/update/remove, backend server add/remove, `reserved-ip reserve --lb-id`, and delete. Run it only with disposable quota and credentials.

Command:

```bash
E2ECTL_RUN_MANUAL_E2E=1 \
E2E_API_KEY=... \
E2E_AUTH_TOKEN=... \
E2E_MYACCOUNT_PROJECT_ID=... \
E2E_MYACCOUNT_LOCATION=... \
E2ECTL_LB_BACKEND_SERVER=srv-1:10.0.0.1:8080 \
npm run test:manual:lb
```

Required env vars:

- `E2ECTL_RUN_MANUAL_E2E=1`
- `E2E_API_KEY`
- `E2E_AUTH_TOKEN`
- `E2E_MYACCOUNT_PROJECT_ID`
- `E2E_MYACCOUNT_LOCATION`
- `E2ECTL_LB_BACKEND_SERVER` — format `name:ip:port` (e.g. `srv-1:10.0.0.1:8080`)

Optional env vars:

- `E2ECTL_LB_PLAN` — default `E2E-LB-2`
- `E2ECTL_LB_BACKEND_GROUP_NAME` — default `web`
- `E2ECTL_LB_VPC_ID` — auto-detected from `vpc list` if not set
- `E2ECTL_LB_PREFIX` — default `manual-lb`

Destructive proof surface:

- `lb list`, `lb plan list`, `ssl list`
- `lb create` (HTTP, hourly, external)
- `lb get` (status polling until RUNNING)
- `lb update` (new name)
- `lb vpc attach` / `lb vpc detach`
- `lb backend group add` / `lb backend group list` / `lb backend group update` / `lb backend group remove`
- `lb backend server add` / `lb backend server remove`
- `reserved-ip reserve --lb-id`
- `lb delete --force`

On failure, the test prints the manifest path (`.manual-lb/*-manifest.json`) and the LB ID for manual cleanup. Cleanup attempts `lb delete --force` in `finally` if the LB was not already deleted.

If an operation fails because the LB is not yet running, the test polls `lb get <id>` every 10 seconds with a 15-minute timeout.

## Promotion Checklist

Before opening a promotion PR from `develop` to `main`, confirm:

- the exact `develop` commit is green in `verify.yml`
- docs are updated for any user, contributor, CI, or release flow changes
- command examples still match the built CLI
- changed `--json` output has been reviewed as a contract
- fake-API coverage still proves the affected flows

## Documentation Ownership

- [README.md](../../README.md): operators and evaluators
- [docs/user-guides/](../user-guides/index.md): operator task guides, command guides, troubleshooting, and automation recipes
- [CONTRIBUTING.md](../../CONTRIBUTING.md): code contributors
- [docs/maintainers/maintaining.md](./maintaining.md): maintainers and CI owners
- [docs/maintainers/releasing.md](./releasing.md): release execution

Release Please owns [CHANGELOG.md](../../CHANGELOG.md) and package version updates. Do not hand-edit them in normal maintenance work.
