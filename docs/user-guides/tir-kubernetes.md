# TIR Kubernetes

## What This Command Group Does

`e2ectl tir kubernetes` manages a Kubernetes cluster in your TIR project. E2E runs the control
plane; you choose the Kubernetes version, the control plane size, one worker node pool and the VPC
the cluster joins, then connect with `kubectl`.

## Before You Start

- Set the TIR context once with `e2ectl tir account list`, `e2ectl tir project list` and
  `e2ectl tir configure`, or pass `--account-id`, `--project-id` and `--location` on each command.
- Have an **Active** TIR VPC with a subnet in the same project and location. The cluster uses the
  VPC's first subnet. Create one with `e2ectl tir vpc create --name <name> --cidr 172.16.0.0/16
--wait`; a VPC is billed while it exists. Free ranges differ per location; a rejected CIDR lists
  them.
- If you will expose Services of type LoadBalancer, reserve a public IP first with
  `e2ectl tir reserved-ip create`.
- Install `kubectl` within one minor version of the cluster (Kubernetes' own skew policy);
  `version list` shows the versions offered.

## Create A Cluster

```bash
e2ectl tir kubernetes version list
e2ectl tir kubernetes plan list
e2ectl tir kubernetes create --name prod --version-id 7 --vpc-id 55 \
  --control-plane-plan-id <plan-id> --control-plane-nodes 3 \
  --node-pool-name workers --node-pool-plan-id <plan-id> --node-pool-nodes 3 --wait
```

- `version list` shows the versions offered for new clusters, newest first.
- `plan list` shows the CPU and GPU plans with their hourly and committed plan ids and free node
  counts, plus the storage price per GB per month.
- `--control-plane-nodes` is 1, 3 or 5 on a CPU plan. The control plane takes a CPU plan only.
- `create` adds one worker pool. Add more with `node-pool create` after the cluster is ready.
- `--wait` waits for the cluster and every worker pool to be ready. It takes 10 to 30 minutes in
  total. A pool that failed stops the wait even when the cluster itself says `ready`; `get` and
  `list` show the failed pool too.
- A cluster name stays taken while a cluster is being deleted, or has failed and not been deleted.

Put GPU worker pools in `create` when you can: the platform installs the GPU operator only when a
GPU pool exists at create time. A GPU pool added later bills but cannot run GPU pods until the
operator is present; the command asks before adding one to a cluster without it.

Plan ids are per product and location: take them from this product's `plan list`, never from
another product's. `plan list --json` carries the committed plan ids and prices.

## Connect With kubectl

```bash
e2ectl tir kubernetes kubeconfig update 103
kubectl get nodes
```

`get` shows `API endpoint: -` until the platform records it; `kubeconfig update` works regardless.

`kubeconfig update` fetches the cluster kubeconfig and merges it into your kubeconfig file. It:

- writes `--kubeconfig <path>`, else the first `$KUBECONFIG` entry, else `~/.kube/config`; only
  that first entry is read and written, and the other entries are left alone;
- follows a symlink and writes the real file (a dangling link keeps pointing at the new file);
- names the context and cluster `tir-<cluster-name>-<id>` and the user `tir-<cluster-name>-<id>-admin`
  (`--context <name>` overrides the base name);
- keeps your other contexts and their comments, updates a matching entry when it is the same
  cluster, and asks before replacing an entry from a different cluster (`--force` replaces it);
- switches `current-context` to the new context unless you pass `--no-set-current-context`;
- takes `<file>.lock` before reading and holds it through the merge and the write, so a concurrent
  `kubectl` or `e2ectl` cannot lose an entry; on a crash, remove the stale lock and retry;
- keeps the previous file as `<file>.bak`, which holds the previous credentials and is mode 0600;
- writes a new file with mode 0600 and keeps an existing file's mode. If an existing file is
  readable by group or others, the command warns and leaves the mode as it found it.

The kubeconfig is a full admin credential and cannot be revoked. If it leaks, delete the cluster.
For CI, print it with `kubeconfig get > file`; that command writes nothing to disk itself.

## Permissions

The Kubernetes commands need the project role's Kubernetes permissions. Reads (`version list`,
`plan list`, `list`, `get`, `kubeconfig`, `node-pool list/get`, `reserved-ip list`, `metric list`)
need the **read** permission. `create` and `delete` need their own permissions, but note that
`node-pool create`, `resize`, `update` and `delete` and `reserved-ip attach`/`detach` all use the
Kubernetes **update** permission, not the delete permission. A missing permission fails with
`TIR_FORBIDDEN`.

## Node Pools

```bash
e2ectl tir kubernetes node-pool list 103
e2ectl tir kubernetes node-pool get 103 412
e2ectl tir kubernetes node-pool resize 103 412 --nodes 5 --wait
e2ectl tir kubernetes node-pool resize 103 412 --min-nodes 2 --max-nodes 8 --cpu-target 70
e2ectl tir kubernetes node-pool update 103 413 --label role=system --taint dedicated=system:NoSchedule
e2ectl tir kubernetes node-pool delete 103 413 --force --wait
```

- Pools can change once the cluster is `worker_joined` or `ready`.
- `resize --nodes` sets a fixed size. It asks before shrinking, because pods on the removed nodes
  are evicted. `--wait` waits for the new size.
- `resize --min-nodes/--max-nodes` with `--cpu-target` or `--memory-target` (20 to 90) sets
  autoscaling. Optional `--polling-interval`, `--scale-up-window` and `--scale-down-window` tune its
  speed; unset values use the platform defaults. Autoscaling does not take `--wait`.
- `update --label` and `--taint` replace both lists; give the full set, or use
  `--clear-labels`/`--clear-taints`. Keys may include the `node.e2enetworks.com/` prefix; the CLI
  adds it when printing. Up to 20 labels and 10 taints per pool.
- The last worker pool cannot be deleted; delete the cluster instead. `node-pool delete` asks you
  to type the pool's name; any other answer cancels.
- Control-plane and CPU worker nodes get a 100 GB disk; GPU worker nodes get 500 GB.

## Billing

Every plan flag takes the **hourly** plan id. Committed billing adds the frozen trio:

```bash
# At create, per pool: --control-plane-... or --node-pool-...
e2ectl tir kubernetes create ... \
  --node-pool-billing-type committed --node-pool-committed-plan-id 2699 \
  --node-pool-post-commit-behavior hourly
# Add a committed pool
e2ectl tir kubernetes node-pool create 103 --name system --plan-id <plan-id> \
  --billing-type committed --committed-plan-id <committed-plan-id>
# Move an existing pool, including the control plane, to committed
e2ectl tir kubernetes node-pool update 103 412 --billing-type committed \
  --committed-plan-id <committed-plan-id> --post-commit-behavior hourly
# Change a committed pool's renewal
e2ectl tir kubernetes node-pool update 103 412 --post-commit-behavior auto-renew
```

- `--post-commit-behavior` is `auto-renew` or `hourly`; Kubernetes has no delete-at-end-of-term
  option.
- The CLI asks before any committed charge, which is taken now and is not refunded; `--force`
  skips the question in scripts.
- Committed pools cannot be resized or autoscaled until the commitment ends.
- A failed cluster still bills its control plane until you delete it.
- **Storage**: persistent volumes you create in the cluster are billed per GB-month on their
  provisioned size, at the price `plan list` shows, until the cluster is deleted or fails.

## LoadBalancer Addresses

```bash
e2ectl tir kubernetes reserved-ip list 103
e2ectl tir kubernetes reserved-ip attach 103 --reserved-ip-id 901
e2ectl tir kubernetes reserved-ip detach 103 --reserved-ip-id 901 --reserved-ip-id 902 --force
```

- Attach only public reserved IPs, and only once the cluster is `worker_joining`, `worker_joined`
  or `ready`.
- Detach asks first, takes several ids, and stops at the first failure. Ids removed before the
  failure are reported as `done_ids`; they stay reserved in the project.
- An IP still used by a Service cannot be detached. Delete the Service first.
- A reserved IP joins the cluster's LoadBalancer pool; it is not bound to an individual Service
  until a Service asks for it.

## Monitoring

```bash
e2ectl tir kubernetes metric list 103
e2ectl tir kubernetes metric list 103 --node-name cluster-103-np-412-abc12
e2ectl tir kubernetes metric list 103 --interval 30d
```

`metric list` shows cluster health and one row per node; `--node-name` shows one node and its
series, and its `health` is `null` in `--json` because cluster health is not part of that reply.
Intervals are `5m` (default), `15m`, `1h`, `6h`, `1d`, `7d` and `30d`. Metrics that were not
reported print `-`, not zero. GPU figures appear on GPU nodes.

## Delete A Cluster

```bash
e2ectl tir kubernetes delete 103 --force --wait
```

Deleting removes all pools, nodes and the volumes on the cluster's storage. Reserved IPs return to
the project. `--wait` waits until the cluster is gone.

`delete` first reads the cluster, so a wrong id fails before anything is deleted, then asks you to
type the cluster's name; any other answer cancels. Committed time left on a pool is not refunded.
`--force` skips the question but not the read.

## Statuses

- Cluster: `queued`, `cluster_provisioning`, `worker_joining`, `worker_joined`, `ready`, `failed`,
  `deleting`, `deleted`.
- Pool: `queued`, `joining`, `ready`, `resizing`, `scaling`, `failed`, `deleting`.
- Node: `pending`, `provisioning`, `network_provisioning`, `network_ready`,
  `control_plane_provisioning`, `joining`, `joined`, `ready`, `failed`, `removing`, `removed`.

## Errors And What To Do

Errors carry a `code` that scripts can branch on.

| Code                                          | What it means                                                                         | What to do                                                                  |
| --------------------------------------------- | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `TIR_KUBERNETES_VPC_NOT_READY`                | The VPC was not found or is not Active.                                               | Create an Active VPC with `tir vpc create ... --wait`.                      |
| `USAGE`                                       | A flag is missing or invalid, including a missing `--vpc-id` or a VPC with no subnet. | Read the message; it names the flag to fix.                                 |
| `TIR_KUBERNETES_NAME_TAKEN`                   | The cluster name is already used in the project.                                      | Pick another `--name`.                                                      |
| `TIR_KUBERNETES_VERSION_UNAVAILABLE`          | The version is not offered.                                                           | Run `version list`.                                                         |
| `TIR_KUBERNETES_POOL_NAME_TAKEN`              | The pool name exists on the cluster.                                                  | Pick another `--name`.                                                      |
| `TIR_NOT_FOUND`                               | The cluster, pool, node or IP was not found.                                          | List them again.                                                            |
| `TIR_KUBERNETES_LAST_POOL`                    | The last worker pool cannot be deleted.                                               | Delete the cluster instead.                                                 |
| `TIR_KUBERNETES_NOT_SETTLED`                  | The cluster is not in a state that allows the change.                                 | Wait for `worker_joined` or `ready`.                                        |
| `TIR_KUBERNETES_POOL_BUSY`                    | The pool cannot change in its current state.                                          | Check it with `node-pool get`.                                              |
| `TIR_KUBERNETES_IP_UNUSABLE`                  | The IP is a VPC IP, in use, or already attached elsewhere.                            | Pick an available public reserved IP.                                       |
| `TIR_KUBERNETES_IP_IN_USE`                    | A Service is still using the IP.                                                      | Delete the Service, then detach.                                            |
| `TIR_KUBERNETES_PRECHECK_FAILED`              | Credit or capacity could not be checked.                                              | Retry in a few minutes.                                                     |
| `TIR_INSUFFICIENT_CREDIT` / `TIR_NO_CAPACITY` | No credit, or no free capacity.                                                       | Add credit or pick another plan.                                            |
| `TIR_WAIT_TIMEOUT`                            | `--wait` ran out; the resource still exists and is billed.                            | `get` it, then `delete` it if you do not need it.                           |
| `TIR_KUBERNETES_FAILED`                       | The cluster or a node pool failed; it still exists and is billed.                     | Delete it, or add a replacement pool, then delete the failed one.           |
| `TIR_KUBERNETES_UNAVAILABLE`                  | Kubernetes is not offered in this location.                                           | Try the other TIR location with `--location`.                               |
| `TIR_KUBERNETES_ADDON_UNSUPPORTED`            | An add-on has no version for the chosen Kubernetes version.                           | Pick another version with `version list`.                                   |
| `TIR_KUBERNETES_AUTOSCALE_UNAVAILABLE`        | CPU or memory autoscaling is not offered here or for this plan.                       | Use a fixed size with `--nodes`.                                            |
| `TIR_KUBERNETES_LB_POOL_FAILED`               | The LoadBalancer IP pool could not be updated; nothing was attached.                  | Retry.                                                                      |
| `TIR_KUBERNETES_KUBECONFIG_INVALID`           | The existing kubeconfig is not usable, or the target is a directory.                  | Fix or move the file, then retry; nothing was written.                      |
| `TIR_KUBERNETES_KUBECONFIG_LOCKED`            | Another `kubectl` or `e2ectl` holds the kubeconfig lock.                              | Retry when it finishes; remove a stale `<file>.lock` if nothing is running. |
| `TIR_KUBERNETES_KUBECONFIG_WRITE_FAILED`      | The kubeconfig could not be written.                                                  | Check the path and permissions; nothing was written.                        |
| `TIR_FORBIDDEN`                               | The project role lacks the Kubernetes permission the command needs.                   | Add the permission the hint names; see Permissions.                         |
| `CONFIRMATION_REQUIRED`                       | A question was needed but there is no terminal.                                       | Re-run with `--force` after checking the charge or change.                  |

`--wait-timeout <duration>` changes the wait budget (`30s`, `10m`, `1h30m`); each `--wait` command
shows its default in help.

## Limits

- The version and control plane size are fixed after create; there is no SSH to nodes.
- Pod and service ranges are `172.30.0.0/16` and `172.31.0.0/16`; keep your VPC clear of them.
- At create the CLI adds one worker pool; add more afterwards.

## Related Guides

- [TIR](./tir.md)
- [TIR VMs](./tir-vm.md)
- [TIR access](./tir-access.md): reserved IPs and SSH keys
- [VPC](./vpc.md)
- [Automation cookbook](./automation.md)
