# e2ectl

[![Verify](https://github.com/e2enetworks-oss/e2ectl/actions/workflows/verify.yml/badge.svg?branch=develop)](https://github.com/e2enetworks-oss/e2ectl/actions/workflows/verify.yml) [![Coverage](https://codecov.io/gh/e2enetworks-oss/e2ectl/branch/main/graph/badge.svg?flag=unit)](https://github.com/e2enetworks-oss/e2ectl/tree/main) [![Release](https://img.shields.io/github/v/release/e2enetworks-oss/e2ectl)](https://github.com/e2enetworks-oss/e2ectl/releases/latest) [![Docs](https://img.shields.io/badge/docs-blue)](./docs/user-guides/index.md) ![Node 24+](https://img.shields.io/badge/node-24%2B-339933?logo=node.js&logoColor=white) ![MIT](https://img.shields.io/badge/license-MIT-blue.svg)

`e2ectl` is the command-line interface for [TIR](https://tir.e2enetworks.com/), the AI platform from
[E2E Networks](https://www.e2enetworks.com/).

Launch GPU containers and virtual machines, run Kubernetes and Slurm training clusters, serve models
on your own endpoints or call them through Token Factory, and manage vector and PostgreSQL
databases, storage, networking, alerts and API tokens, all from your terminal. Every command can
answer in JSON, so the same commands drive your scripts, CI pipelines and AI agents.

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

1. Sign in to [TIR](https://tir.e2enetworks.com/), open **Account settings > Project Management**,
   choose your project, and create an API key and token on the **Personal Access Tokens** tab.

2. Set up `e2ectl`. It asks for the key and token, then your TIR account, project and location:

   ```bash
   e2ectl configure
   ```

   In scripts, put the key and token in `E2E_API_KEY` and `E2E_AUTH_TOKEN` and pass the rest as
   flags:

   ```bash
   e2ectl configure --tir-account-id <account-id> --tir-project-id <project-id> --tir-location Delhi
   ```

   `e2ectl account list` shows your account ids, and `e2ectl project list --account-id <id>` the
   projects in one. Locations are `Delhi`, `Chennai` and `Chennai3`.

3. Find an image and a plan for your first container:

   ```bash
   e2ectl container image list
   e2ectl container plan list --image-version-id <version-id>
   ```

4. Add your SSH key and launch the container:

   ```bash
   e2ectl ssh-key create --name laptop --public-key-file ~/.ssh/id_ed25519.pub
   e2ectl container create \
     --name <container-name> \
     --image-version-id <version-id> \
     --plan-id <plan-id> \
     --ssh-key-id <ssh-key-id> \
     --wait
   ```

   `e2ectl container get <container-id>` then shows its app URL and SSH command.

For more, see the [TIR guide](./docs/user-guides/tir.md).

## Common Workflows

- Launch a TIR container with storage mounted: [TIR containers](./docs/user-guides/tir-containers.md)
- Run a TIR virtual machine in a VPC: [TIR VMs](./docs/user-guides/tir-vm.md)
- Create a TIR Kubernetes cluster and use it with kubectl: [TIR Kubernetes](./docs/user-guides/tir-kubernetes.md)
- Run Slurm training jobs: [TIR training clusters](./docs/user-guides/tir-training-cluster.md)
- Script repeatable runs with `--json` and `--no-input`: [Automation cookbook](./docs/user-guides/automation.md)

## Documentation Map

Start with:

- [User guides index](./docs/user-guides/index.md)
- [Quickstart](./docs/user-guides/quickstart.md)
- [Profiles](./docs/user-guides/profile.md)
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

## Contributors And Maintainers

- [Contributing](./CONTRIBUTING.md) for local setup, architecture rules, tests, and PR expectations
- [Maintaining e2ectl](./docs/maintainers/maintaining.md) for CI policy, branch flow, and promotion readiness
- [Releasing e2ectl](./docs/maintainers/releasing.md) for publish and release execution

## MyAccount

Existing MyAccount customers use the same CLI with `e2ectl myaccount ...`. Set it up with
`e2ectl configure --platform myaccount`; see the [quickstart guide](./docs/user-guides/quickstart.md).

Guides:

- [First node workflow](./docs/user-guides/workflows/first-node.md)
- [Networking and storage workflow](./docs/user-guides/workflows/networking-and-storage.md)
- [Project](./docs/user-guides/myaccount-project.md)
- [DBaaS](./docs/user-guides/myaccount-dbaas.md)
- [EOS](./docs/user-guides/myaccount-eos.md)
- [Load Balancer](./docs/user-guides/myaccount-load-balancer.md)
- [SSL](./docs/user-guides/myaccount-ssl.md)
- [Node](./docs/user-guides/myaccount-node.md)
- [Image](./docs/user-guides/myaccount-image.md)
- [Reserved IP](./docs/user-guides/myaccount-reserved-ip.md)
- [Volume](./docs/user-guides/myaccount-volume.md)
- [VPC](./docs/user-guides/myaccount-vpc.md)
- [Security group](./docs/user-guides/myaccount-security-group.md)
- [SSH key](./docs/user-guides/myaccount-ssh-key.md)
- [Support ticket](./docs/user-guides/myaccount-support-ticket.md)
