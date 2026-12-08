# e2ectl

[![Verify](https://github.com/e2enetworks-oss/e2ectl/actions/workflows/verify.yml/badge.svg?branch=develop)](https://github.com/e2enetworks-oss/e2ectl/actions/workflows/verify.yml) [![Coverage](https://codecov.io/gh/e2enetworks-oss/e2ectl/branch/main/graph/badge.svg)](https://github.com/e2enetworks-oss/e2ectl/tree/main) [![Release](https://img.shields.io/github/v/release/e2enetworks-oss/e2ectl)](https://github.com/e2enetworks-oss/e2ectl/releases/latest) [![Docs](https://img.shields.io/badge/docs-blue)](./docs/user-guides/index.md) ![Node 24+](https://img.shields.io/badge/node-24%2B-339933?logo=node.js&logoColor=white) ![MIT](https://img.shields.io/badge/license-MIT-blue.svg)

`e2ectl` is the command-line interface for [E2E Networks](https://www.e2enetworks.com/): MyAccount and the TIR AI platform, from the terminal.

MyAccount commands (`e2ectl myaccount ...`) manage compute nodes, databases, load balancers, networking, block and object storage, and access. TIR commands (`e2ectl tir ...`) work in your TIR accounts and projects: instances, virtual machines, VPCs, Kubernetes clusters, Slurm training clusters, storage (datasets, SFS, PFS), container registries, alerts and API tokens. Both use reusable profiles, a saved default context per platform, and deterministic `--json` output for automation.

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

1. Create an API key and token. For MyAccount, use [E2E MyAccount > API & IAM](https://myaccount.e2enetworks.com/services/apiiam).
   For TIR, use the TIR console: open your project, then Platform Services > Personal Access Tokens.
   Either key and token works for both `e2ectl myaccount` and `e2ectl tir`.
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

Where the values come from:

- `--tir-account-id`: the TIR account you work in, your own or one you were added to as Admin or
  IAM user. `e2ectl tir account list` shows each id with your role.
- `--tir-project-id`: a project in that account, from `e2ectl tir project list --account-id <id>`.
- `--myaccount-project-id`: a MyAccount project, from `e2ectl myaccount project list`.
- `--tir-location` and `--myaccount-location`: `Delhi` or `Chennai`.

`e2ectl configure` with no flags asks for each of these in turn.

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
