# TIR Private Clusters

## What This Command Group Does

A private cluster is a set of dedicated GPU nodes that your TIR account rents for itself and shares
out to its projects. `e2ectl tir private-cluster` lists, shows, creates and deletes private
clusters, lists their plans, and allocates their nodes to projects.

A private cluster belongs to the account and a location, not to one project. `list` shows every
private cluster of the account in the location you chose.

## Before You Start

- A TIR context: `e2ectl tir configure` (see the [TIR guide](./tir.md)). Every command takes
  `--account-id`, `--project-id` and `--location` for one run.
- Creating, deleting and allocating nodes needs an Owner or Admin of the TIR account.
- Enough credits for the nodes you ask for.

## Choose A Plan

```bash
e2ectl tir private-cluster plan list
e2ectl tir private-cluster plan list --json
```

- Prices are per node. `available_nodes` in `plan list --json` is the most nodes a new private
  cluster can get right now.
- `--plan-id` takes the Hourly Plan ID; `--committed-plan-id` takes a committed plan id (both are in
  `plan list --json`).

## Create A Private Cluster

Hourly:

```bash
e2ectl tir private-cluster create --name gpu-pool --plan-id <plan-id> --nodes 2
```

Committed, charged up front for the term:

```bash
e2ectl tir private-cluster create --name gpu-pool --billing-type committed --committed-plan-id <committed-plan-id> --post-commit-behavior hourly --nodes 2
```

- Billing starts at once for every node, whether or not anything runs on it, and lasts until you
  delete the private cluster. Nodes cannot be removed from a private cluster later.
- `create` always asks first and says what is billed: the hourly price for all nodes, or the
  committed charge, its term and what happens at the end of it. Add `--force` in scripts and with
  `--json`.
- A plan whose price is unavailable is refused, since the charge cannot be shown.
- `--post-commit-behavior` is what happens at the end of a committed term: `auto-renew` (the
  default) charges for another term, `hourly` moves to hourly billing, `delete` deletes the private
  cluster. Some plans cannot renew automatically (their `variant` in `plan list --json` is not
  `e2e`); left out, they move to hourly billing when a matching hourly plan exists, else they are
  deleted. A committed create prints what happens at the end of the term.
- The name is up to 50 characters and must be unused in the account.
- The private cluster is ready when `create` returns. Its nodes are not in any project yet.

## Allocate Nodes To Projects

```bash
e2ectl tir private-cluster get 31
e2ectl tir private-cluster allocation add 31 --nodes 2 --project-id 501
e2ectl tir private-cluster allocation remove 31 --nodes 1 --project-id 501
```

- The project is `--project-id`, or your configured project.
- `allocation add` gives the project more of the private cluster's unallocated nodes.
- `allocation remove` returns some of the project's nodes to the private cluster. Only free nodes,
  with nothing running on them, can be removed.
- Neither changes billing: every node of the private cluster is billed already.
- `get` shows how many nodes each project holds, how many are in use and how many are free.

```bash
e2ectl tir private-cluster node list 31
```

`node list` shows the nodes the current project holds, with the GPUs, CPU and memory free on each.
When the private cluster has local storage, it also shows each node's storage, its size and whether
it is available.

## Run Containers, VMs And Endpoints On It

Once the current project holds nodes of a private cluster, `container create`, `vm create` and
`endpoint create` can run on them. Give `--private-cluster-id` and the resources in place of
`--plan-id`:

```bash
e2ectl tir container create --name train-2 --image-version-id <image-version-id> --private-cluster-id 31 --cpu 16 --memory 64 --gpu 1
e2ectl tir vm create --name gpu-1 --image-version-id <image-version-id> --private-cluster-id 31 --cpu 26 --memory 250 --gpu 1 --ssh-key-id <ssh-key-id>
e2ectl tir endpoint create --name qwen-private --framework vllm --framework-version-id <framework-version-id> --hugging-face-id Qwen/Qwen3-8B --hf-integration-id <integration-id> --private-cluster-id 31 --cpu 26 --memory 250 --gpu 1
```

- `--private-cluster-id` is the id `list` shows. The current project must hold nodes of it; see
  `get` and `allocation add`.
- `--cpu` (cores) and `--memory` (GB) are required; `--gpu` is the number of the cluster's GPUs and
  defaults to 0. A create asks for no more than one workload can get from the project's free share;
  if you ask for more, the error says what is free.
- What is billed: the private cluster's plan covers the compute, so the container, VM or endpoint
  is not billed per hour. A container's workspace or a VM's disk beyond the free size (200 GB with
  GPUs, else 30 GB) is still billed. There is no committed billing on a private cluster, so
  `--plan-id`, `--billing-type committed`, `--committed-plan-id` and `--post-commit-behavior` are
  refused with `--private-cluster-id`.

## Run A Training Cluster On It

A training cluster takes whole nodes, so give `--nodes` instead of `--cpu`, `--memory` and `--gpu`:

```bash
e2ectl tir training-cluster create --name llm-train-a --private-cluster-id 31 --nodes 2 --image-version-id <image-version-id> --ssh-key-id <ssh-key-id> --sfs-id <sfs-id>:/shared
```

See [TIR training clusters](./tir-training-cluster.md) for its local storage, scaling and billing.

## Delete

```bash
e2ectl tir private-cluster delete 31 --force
```

- Delete every container, VM, endpoint, vector database and training cluster on it first;
  otherwise `delete` names them and stops.
- The nodes go back to E2E and billing stops. A committed charge already paid is not refunded.
- `delete` asks you to type the private cluster's name, as the console does; any other answer
  cancels. Add `--force` in scripts and with `--json`.

## JSON

Every command takes `--json`. `get` returns `item`; `list` and `plan list` return `items`. A `get`
item:

```json
{
  "allocations": [
    {
      "free_nodes": 1,
      "nodes": 3,
      "project_id": 501,
      "project_name": "research",
      "used_nodes": 2
    }
  ],
  "billing": {
    "billing_type": "committed",
    "committed_days": 90,
    "committed_until": "2027-02-18T09:00:00Z",
    "currency": "INR",
    "plan_id": 815,
    "post_commit_behavior": "hourly",
    "unit_price": 450000
  },
  "created_at": "2026-11-20T09:00:00Z",
  "id": 31,
  "location": "Delhi",
  "name": "gpu-pool",
  "nodes": { "allocated": 3, "total": 4, "unallocated": 1 },
  "plan": {
    "gpu": { "count": 8, "memory": "640GB", "type": "H100" },
    "memory": "1800GB",
    "name": "GDC3.8xH100-30.1800",
    "vcpu": 30
  },
  "status": "ready"
}
```

- `node list` returns `items`, each with `name`, `free` (`gpu`, `vcpu`, `memory_gb`) and
  `local_storage` (`id`, `name`, `size_gb`, `available` and `usage`, or `null`).
- `create` returns `items`, `billing` and `cancelled`; `waited` is always `false`.
- `allocation add` and `allocation remove` return the private cluster as `item`, the
  `project_id` and the project's new `allocated_nodes`.
- `delete` returns `private_cluster_id`, `cancelled` and `waited`.
- `--json` never asks: without `--force` it exits 2 `CONFIRMATION_REQUIRED`.

## Errors And What To Do

| Code                                 | Meaning and next step                                                                    |
| ------------------------------------ | ---------------------------------------------------------------------------------------- |
| `TIR_NOT_FOUND`                      | No such private cluster in this account and location. Run `list`, or check `--location`. |
| `TIR_FORBIDDEN`                      | Creating, deleting and allocating needs an account Owner or Admin.                       |
| `TIR_NO_CAPACITY`                    | Not enough free or unallocated nodes. Ask for fewer, another plan, or try later.         |
| `TIR_INSUFFICIENT_CREDIT`            | The account needs more credit for this plan. Add credits in the TIR console.             |
| `TIR_PRIVATE_CLUSTER_NAME_TAKEN`     | The name is used in this account. Choose another `--name`.                               |
| `TIR_PLAN_PRICE_UNAVAILABLE`         | The plan has no price right now. Choose another plan or try later.                       |
| `TIR_PRIVATE_CLUSTER_IN_USE`         | Services still run on it. Delete the ones the message names, then retry.                 |
| `TIR_PRIVATE_CLUSTER_NODES_IN_USE`   | Nodes running services cannot be removed from a project. Remove fewer.                   |
| `TIR_PRIVATE_CLUSTER_NOT_IN_PROJECT` | A create named a private cluster the project holds no nodes of. Allocate nodes first.    |
| `TIR_PRIVATE_CLUSTER_FULL`           | A create asked for more CPU, GPUs, memory or nodes than is free. Ask for less.           |
| `TIR_WRITE_UNCERTAIN`                | The change may have gone through. Check `get` or `list` before you retry.                |
| `CONFIRMATION_REQUIRED`              | The command asks first. Add `--force` in scripts and with `--json`.                      |
| `USAGE`                              | A flag is missing or wrong; the message names it. Nothing was sent.                      |

## Related Guides

- [TIR](./tir.md)
- [TIR containers](./tir-containers.md)
- [TIR inference](./tir-inference.md)
- [TIR training clusters](./tir-training-cluster.md)
- [TIR VMs](./tir-vm.md)
