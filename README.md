# e2ectl

[![Verify](https://github.com/e2enetworks-oss/e2ectl/actions/workflows/verify.yml/badge.svg?branch=develop)](https://github.com/e2enetworks-oss/e2ectl/actions/workflows/verify.yml) [![Coverage](https://codecov.io/gh/e2enetworks-oss/e2ectl/branch/main/graph/badge.svg)](https://github.com/e2enetworks-oss/e2ectl/tree/main) [![Release](https://img.shields.io/github/v/release/e2enetworks-oss/e2ectl)](https://github.com/e2enetworks-oss/e2ectl/releases/latest) [![Docs](https://img.shields.io/badge/docs-blue)](./docs/user-guides/index.md) ![Node 24+](https://img.shields.io/badge/node-24%2B-339933?logo=node.js&logoColor=white) ![MIT](https://img.shields.io/badge/license-MIT-blue.svg)

`e2ectl` is the command-line interface for [E2E Networks](https://www.e2enetworks.com/): MyAccount and the TIR AI platform, from the terminal.

MyAccount commands (`e2ectl myaccount ...`) manage compute nodes, databases, load balancers, networking, block and object storage, and access. TIR commands (`e2ectl tir ...`) work in your TIR accounts and projects: instances, virtual machines, VPCs, Kubernetes clusters, Slurm training clusters, storage (datasets, SFS, PFS), container registries, alerts and API tokens. Both use reusable profiles, a saved default context per platform, and deterministic `--json` output for automation.

## Upgrading From 0.7

- TIR: `tir image list` is now `tir instance image list` and `tir plan list` is now
  `tir instance plan list`; their `--json` `action` is `image-list` and `plan-list`. Each TIR
  compute product lists its own images and plans. Typing the old form names the new command.
- `tir instance image list` rows gain `cpu` and `gpu`.
- MyAccount: `lb get --json` no longer returns the raw API `context`; read
  `.item.backend_groups` and `.item.vpcs`. Every documented key is always present (`null` when
  the API leaves it out), and the SSL passphrase is never printed.
- MyAccount: `ssh-key create` refuses a private key (or a PEM block) before anything is sent:
  exit 2 with `PRIVATE_KEY_REJECTED`. Pass the `.pub` file.

## Upgrading From 0.6

- Every MyAccount command now starts with `myaccount`: `e2ectl node list` is now
  `e2ectl myaccount node list`. Typing the old form names the new one.
- The saved default project and location from 0.6 are not read any more. Run
  `e2ectl myaccount configure` once per profile to choose them again.
- `config set-context` is gone; use `e2ectl myaccount configure` or `e2ectl tir configure`.
- `config list --json` shows each profile's context under `myaccount` and `tir`.
- The flag that picks a saved profile is now `--profile <name>` on every command. `E2E_PROFILE`
  picks one when `--profile` is not given; `E2E_API_KEY` and `E2E_AUTH_TOKEN` still win over its
  key and token, as they do over the default profile.
- The MyAccount project and location variables are now `E2E_MYACCOUNT_PROJECT_ID` and
  `E2E_MYACCOUNT_LOCATION`, like the `E2E_TIR_*` ones. The old names are not read.
- `config set-default <profile>` and `config remove <profile>` take the profile as an argument.
- Commands and flags that were renamed (old spelling, then the new one):
  - node: `node catalog os` is `node os list`; `node catalog plans` is `node plan list`;
    `node action power-on|power-off|reboot|protect|unprotect` is `node <verb>`;
    `node action save-image` and `node snapshot save-image` are `node image create` (add
    `--snapshot-id <id>` to save a snapshot); `node action public-ip|volume|vpc|security-group|ssh-key`
    is `node <child> attach|detach`; `node create --saved-image-template-id` is `--saved-image-id`.
  - volume: `volume plans` is `volume plan list`; `volume snapshot save-volume` is
    `volume snapshot restore`.
  - vpc: `vpc plans` is `vpc plan list`.
  - lb: `lb plans` is `lb plan list`; `lb network vpc` is `lb vpc`;
    `lb network reserve-ip reserve <lbId>` is `reserved-ip reserve --lb-id <lbId>`; `--subnet`,
    `--security-group` and `--reserve-ip` are `--subnet-id`, `--security-group-id` and
    `--reserved-ip`; `--committed-plan` is removed (use `--committed-plan-id`).
  - dbaas: `dbaas types` is `dbaas engine list`; `dbaas plans` is `dbaas plan list`;
    `dbaas network vpc|public-ip` is `dbaas vpc|public-ip`; `--committed-renewal` is
    `--post-commit-behavior`, and its `hourly-billing` value is `hourly`.
  - image: `image rename` is `image update`.
  - reserved-ip: `reserve node <nodeId>` is `reserve --node-id <id>` (or `--lb-id <id>`);
    `attach node <ip>` and `detach node <ip>` are `attach <ip> --node-id <id>` and
    `detach <ip> --node-id <id>`.
  - support-ticket: `get-replies` is `reply list`; `reply` is `reply create`; `departments` is
    `department list`; `create --ticket-category` is `--category`; `create --department` is
    `--department-id`.
  - ssh-key: `ssh-key create --label` is `--name`.
  - config: `config import --default-project-id` and `--default-location` are
    `--myaccount-project-id` and `--myaccount-location`.
- `--billing-type` on node, volume, vpc, lb and dbaas now defaults to `hourly`, so
  `--committed-plan-id` needs `--billing-type committed`. `node create` takes
  `--post-commit-behavior auto-renew|hourly` like the other products.
- `--json` changes: every list puts its rows under `items` (`node create` `nodes`,
  `node os list` `entries`, `support-ticket department list` `departments`,
  `support-ticket reply list` `threads`, `lb backend group list` `backends` and `tcp_backends`,
  and `vpc plan list` `committed.items` and `hourly.items`); `config list` names each profile's
  `alias` as `name` and `isDefault` as `is_default`; `config import` reports `imported_aliases` as
  `imported_profiles`; `action` values follow the command paths, for example `os-list`,
  `plan-list` and `image-create` for node, and `attach`, `detach` and `reserve` for reserved IPs.
- Errors that a retry cannot fix (not found, an unexpected API answer) exit 1 instead of 5. See
  [exit codes](./docs/user-guides/automation.md#errors-exit-codes-and-prompts).

## Requirements

- Node.js 24+
- npm

## Install

```bash
npm install -g @e2enetworks-oss/e2ectl
e2ectl --help
```

For prerelease builds:

```bash
npm install -g @e2enetworks-oss/e2ectl@next
```

## Quickstart

1. Create an API key and token in [E2E MyAccount > API & IAM](https://myaccount.e2enetworks.com/services/apiiam).
2. Set up `e2ectl`. It asks for the key and token, then which platforms you use (TIR is
   recommended) and where each should run:

```bash
e2ectl configure
```

Change one platform later with `e2ectl tir configure` or `e2ectl myaccount configure`. In scripts,
put the key and token in `E2E_API_KEY` and `E2E_AUTH_TOKEN` and the values in flags; giving a
platform's flags sets that platform up. One command can set up both:

```bash
e2ectl configure \
  --tir-account-id <account-id> --tir-project-id <project-id> --tir-location Chennai \
  --myaccount-project-id <project-id> --myaccount-location Chennai
```

Steps 3 and 4 use MyAccount, so choose it during setup too.

3. Discover an exact node plan and image:

```bash
e2ectl myaccount node os list

e2ectl myaccount node plan list \
  --display-category "<display-category>" \
  --category "<category>" \
  --os "<os>" \
  --os-version "<os-version>" \
  --billing-type hourly
```

4. Create your first node:

```bash
e2ectl myaccount node create \
  --name <node-name> \
  --plan <plan> \
  --image <image>
```

For a fuller onboarding path, use the [quickstart guide](./docs/user-guides/quickstart.md) and the [first-node workflow](./docs/user-guides/workflows/first-node.md).

## Common Workflows

- Create your first operator-ready node: [First node workflow](./docs/user-guides/workflows/first-node.md)
- Add networking, storage, and access resources to an existing node: [Networking and storage workflow](./docs/user-guides/workflows/networking-and-storage.md)
- Provision a load balancer with backend groups: [Load Balancer guide](./docs/user-guides/load-balancer.md)
- Script repeatable runs with `--json` and `--no-input`: [Automation cookbook](./docs/user-guides/automation.md)

## Documentation Map

Start with:

- [User guides index](./docs/user-guides/index.md)
- [Quickstart](./docs/user-guides/quickstart.md)
- [Troubleshooting](./docs/user-guides/troubleshooting.md)

Command guides:

- [Config](./docs/user-guides/config.md)
- [Project](./docs/user-guides/project.md)
- [DBaaS](./docs/user-guides/dbaas.md)
- [EOS](./docs/user-guides/eos.md)
- [Load Balancer](./docs/user-guides/load-balancer.md)
- [SSL](./docs/user-guides/ssl.md)
- [Node](./docs/user-guides/node.md)
- [Image](./docs/user-guides/image.md)
- [Reserved IP](./docs/user-guides/reserved-ip.md)
- [Volume](./docs/user-guides/volume.md)
- [VPC](./docs/user-guides/vpc.md)
- [Security group](./docs/user-guides/security-group.md)
- [SSH key](./docs/user-guides/ssh-key.md)
- [Support ticket](./docs/user-guides/support-ticket.md)
- [TIR](./docs/user-guides/tir.md)
- [TIR instances](./docs/user-guides/tir-instances.md)
- [TIR VMs](./docs/user-guides/tir-vm.md)
- [TIR Kubernetes](./docs/user-guides/tir-kubernetes.md)
- [TIR storage](./docs/user-guides/tir-storage.md)
- [TIR registry](./docs/user-guides/tir-registry.md)
- [TIR access: SSH keys, security groups, reserved IPs, startup scripts](./docs/user-guides/tir-access.md)
- [TIR training clusters](./docs/user-guides/tir-training-cluster.md)
- [TIR alerts](./docs/user-guides/tir-alerts.md)
- [TIR API tokens](./docs/user-guides/tir-token.md)

## Contributors And Maintainers

- [Contributing](./CONTRIBUTING.md) for local setup, architecture rules, tests, and PR expectations
- [Maintaining e2ectl](./docs/maintainers/maintaining.md) for CI policy, branch flow, and promotion readiness
- [Releasing e2ectl](./docs/maintainers/releasing.md) for publish and release execution
