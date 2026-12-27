# e2ectl

[![Verify](https://github.com/e2enetworks-oss/e2ectl/actions/workflows/verify.yml/badge.svg?branch=develop)](https://github.com/e2enetworks-oss/e2ectl/actions/workflows/verify.yml) [![Coverage](https://codecov.io/gh/e2enetworks-oss/e2ectl/branch/main/graph/badge.svg)](https://github.com/e2enetworks-oss/e2ectl/tree/main) [![Release](https://img.shields.io/github/v/release/e2enetworks-oss/e2ectl)](https://github.com/e2enetworks-oss/e2ectl/releases/latest) [![Docs](https://img.shields.io/badge/docs-blue)](./docs/user-guides/index.md) ![Node 24+](https://img.shields.io/badge/node-24%2B-339933?logo=node.js&logoColor=white) ![MIT](https://img.shields.io/badge/license-MIT-blue.svg)

`e2ectl` is the command-line interface for [E2E Networks](https://www.e2enetworks.com/): the TIR AI platform and MyAccount, from the terminal.

TIR commands (`e2ectl tir ...`) work in your TIR accounts and projects: projects and their members, containers, virtual machines and their snapshots, private clusters to run them on, Auto Scaling Groups, load balancers, VPCs and their firewalls, Kubernetes clusters, Slurm training clusters, inference (model endpoints, models with file upload and download, the model library and external integrations), Token Factory, vector databases, PostgreSQL databases, storage (datasets with file upload and download, SFS, PFS), container registries, alerts (email or Slack, by webhook or bot token) and API tokens. MyAccount commands (`e2ectl myaccount ...`) manage compute nodes, databases, load balancers, networking, block and object storage, and access. Both use reusable profiles, a saved default context per platform, and deterministic `--json` output for automation.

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

1. Create an API key and token in TIR under Platform Services > Personal Access Tokens, or in
   [E2E MyAccount > API & IAM](https://myaccount.e2enetworks.com/services/apiiam). Either one works for
   both `e2ectl tir` and `e2ectl myaccount`.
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
- `--tir-location`: `Delhi`, `Chennai` or `Chennai3`. `--myaccount-location`: `Delhi` or `Chennai`.

`e2ectl configure` with no flags asks for each of these in turn.

Using Claude Code, Codex, Cursor or another coding agent? `e2ectl setup agent` teaches it to work with E2E.
See [Set up your coding agent](./docs/user-guides/setup-agent.md).

3. Find an image and a plan for your first TIR container:

```bash
e2ectl tir container image list
e2ectl tir container plan list --image-version-id <version-id>
```

4. Add your SSH key and launch the container:

```bash
e2ectl tir ssh-key create --name laptop --public-key-file ~/.ssh/id_ed25519.pub
e2ectl tir container create \
  --name <container-name> \
  --image-version-id <version-id> \
  --plan-id <plan-id> \
  --ssh-key-id <ssh-key-id> \
  --wait
```

`e2ectl tir container get <container-id>` then shows its app URL and SSH command. For more, see the
[TIR guide](./docs/user-guides/tir.md) and the [TIR containers guide](./docs/user-guides/tir-containers.md).

On MyAccount, the same first steps are `e2ectl myaccount node os list`, `e2ectl myaccount node plan list`
and `e2ectl myaccount node create`; see the [quickstart guide](./docs/user-guides/quickstart.md) and
the [first-node workflow](./docs/user-guides/workflows/first-node.md).

## Common Workflows

- Launch a TIR container with storage mounted: [TIR containers](./docs/user-guides/tir-containers.md)
- Run a TIR virtual machine in a VPC: [TIR VMs](./docs/user-guides/tir-vm.md)
- Create a TIR Kubernetes cluster and use it with kubectl: [TIR Kubernetes](./docs/user-guides/tir-kubernetes.md)
- Run Slurm training jobs: [TIR training clusters](./docs/user-guides/tir-training-cluster.md)
- Create your first MyAccount node: [First node workflow](./docs/user-guides/workflows/first-node.md)
- Add networking, storage, and access resources to an existing node: [Networking and storage workflow](./docs/user-guides/workflows/networking-and-storage.md)
- Provision a load balancer with backend groups: [Load Balancer guide](./docs/user-guides/load-balancer.md)
- Script repeatable runs with `--json` and `--no-input`: [Automation cookbook](./docs/user-guides/automation.md)

## Documentation Map

Start with:

- [User guides index](./docs/user-guides/index.md)
- [Quickstart](./docs/user-guides/quickstart.md)
- [Troubleshooting](./docs/user-guides/troubleshooting.md)

TIR guides:

- [TIR](./docs/user-guides/tir.md)
- [TIR containers](./docs/user-guides/tir-containers.md)
- [TIR VMs](./docs/user-guides/tir-vm.md)
- [TIR Kubernetes](./docs/user-guides/tir-kubernetes.md)
- [TIR storage](./docs/user-guides/tir-storage.md)
- [TIR registry](./docs/user-guides/tir-registry.md)
- [TIR access: SSH keys, security groups, reserved IPs, VPC IPs, startup scripts](./docs/user-guides/tir-access.md)
- [TIR training clusters](./docs/user-guides/tir-training-cluster.md)
- [TIR alerts](./docs/user-guides/tir-alerts.md)
- [TIR API tokens](./docs/user-guides/tir-token.md)
- [TIR Token Factory](./docs/user-guides/tir-token-factory.md)
- [TIR vector databases](./docs/user-guides/tir-vector-db.md)
- [TIR databases and parameter groups](./docs/user-guides/tir-database.md)
- [TIR inference: model endpoints, models, model library, external integrations](./docs/user-guides/tir-inference.md)
- [TIR Auto Scaling Groups](./docs/user-guides/tir-autoscale-group.md)
- [TIR VM snapshots](./docs/user-guides/tir-vm-snapshots.md)
- [TIR load balancers](./docs/user-guides/tir-load-balancer.md)
- [TIR firewalls](./docs/user-guides/tir-firewall.md)
- [TIR private clusters](./docs/user-guides/tir-private-cluster.md)
- [TIR command reference](./docs/user-guides/tir-commands.md)
- [Error codes](./docs/user-guides/error-codes.md)

MyAccount and setup guides:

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

## Contributors And Maintainers

- [Contributing](./CONTRIBUTING.md) for local setup, architecture rules, tests, and PR expectations
- [Maintaining e2ectl](./docs/maintainers/maintaining.md) for CI policy, branch flow, and promotion readiness
- [Releasing e2ectl](./docs/maintainers/releasing.md) for publish and release execution
