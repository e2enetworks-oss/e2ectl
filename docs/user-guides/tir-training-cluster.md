# TIR Training Clusters

## What This Command Group Does

A training cluster is a pool of GPU nodes with a managed Slurm scheduler. You create it with
`e2ectl training-cluster create`, then SSH to its login node as the user `get` prints and submit jobs with
`sbatch`. `sinfo`, `scontrol` and `sstat` show nodes and jobs. There is no command to submit or
cancel a job; do that over SSH.

## Before You Start

- A TIR context: `e2ectl configure` (see the [TIR guide](./tir.md)). Every command takes
  `--account-id`, `--project-id` and `--location` for one run.
- One of your SSH keys: `e2ectl ssh-key list` (see [TIR access](./tir-access.md)).
- A security group with port 22 open. Without `--security-group-id`, `create` uses the project's
  SSH security group and names it. A group that does not open port 22 gets a warning, since SSH
  will not connect until it does.
- At least one SFS. It holds each user's home directory. You can also mount a PFS (Delhi only) and
  object-storage datasets, which are mounted read-only (see [TIR storage](./tir-storage.md)).
- Enough credits. On a free-credit account, a cluster is deleted if your credits go negative.

## Choose A Plan And An Image

```bash
e2ectl training-cluster plan list
e2ectl training-cluster image list
```

- Prices are per node. Free Nodes is the most nodes one cluster can get right now.
- `--plan-id` takes the Hourly Plan ID; `--committed-plan-id` takes a committed plan id (both are
  in `plan list --json`).
- `--image-version-id` takes a Version ID from `image list`.

## Create A Cluster And Wait For It

```bash
e2ectl training-cluster create --name llm-train-a --plan-id <plan-id> --nodes 2 \
  --image-version-id <image-version-id> --ssh-key-id 301 --sfs-id 77:/shared --wait
```

- Names are up to 50 lowercase letters, digits and dashes, starting with a letter and not ending
  with a dash, and unique in the project across every location, including failed and terminated
  clusters.
- Mount flags are `<id>:<path>` and the path is required: `--sfs-id 77:/shared`,
  `--pfs-id 88:/pfs`, `--dataset-id 66:/data`. Repeat a flag for more. Each path must be unique.
  Only object storage (`eos`) datasets can be mounted, not disks.
- Home directories go on the first `--sfs-id`. To use another mounted SFS, pass its id:
  `--home-sfs-id 78`.
- On image versions with an admin user, your `--ssh-key-id` keys log in as that user, who can run
  any command with `sudo`. On the others they log in as `root`.
- `--wait` returns when every worker has joined (status `running`) and prints the SSH command.
  The default wait is 30 minutes; change it with `--wait-timeout 1h`.
- `--lifecycle-script-file setup.sh` runs a script on the nodes as they start.
- `--slurm-config-file slurm.json` sets extra `slurm.conf` lines and prolog and epilog scripts
  (see [Slurm Configuration](#slurm-configuration)). Partitions are added once the cluster runs.
- `--health-check-preset standard` checks the nodes before the cluster is Running (see
  [Health Checks](#health-checks)).

Committed billing charges the full term up front and is not refunded, so `create` asks first
(`--force` skips the question; scripts must pass it):

```bash
e2ectl training-cluster create --name llm-train-b --billing-type committed \
  --committed-plan-id <committed-plan-id> --post-commit-behavior hourly --nodes 4 \
  --image-version-id <image-version-id> --ssh-key-id 301 --pfs-id 88:/pfs --wait --force
```

At the end of the term the cluster renews (`auto-renew`, the default), switches to hourly billing
(`hourly`) or is deleted (`delete`). Some plans cannot renew automatically (their `variant` in
`plan list --json` is not `e2e`); left out, they move to hourly billing when a matching hourly
plan exists, else they are deleted. A committed create prints what happens at the end of the term.

## Create A Cluster On Your Private Cluster

When the current project holds nodes of a [private cluster](./tir-private-cluster.md), a training
cluster can run on them instead of on a plan. Give `--private-cluster-id` in place of `--plan-id`:

```bash
e2ectl private-cluster list
e2ectl private-cluster node list 31
e2ectl training-cluster create --name llm-train-d --private-cluster-id 31 --nodes 2 \
  --image-version-id <image-version-id> --ssh-key-id 301 --sfs-id 77:/shared --wait
```

- The private cluster's plan covers the nodes, so the training cluster is not billed per hour and
  `create` does not ask. `--plan-id`, `--billing-type committed`, `--committed-plan-id` and
  `--post-commit-behavior` are refused with `--private-cluster-id`.
- `--nodes` is checked against the free nodes before anything is sent. The nodes of one training
  cluster must be close together, so the limit can be lower than the number of free nodes.
- `--local-storage-id` uses the local storage of the private cluster's nodes, when it has any
  (`node list` shows it). It is optional: leave it out, or repeat it once per node with storage that
  is available.
- `list` and `get` show the private cluster's name in place of a price. In `--json`,
  `private_cluster_name` is set, `billing.billing_type` is `private-cluster` and the other `billing`
  fields are `null`; `private-cluster get` shows what is billed.
- It can be scaled up and down like an hourly cluster. Added nodes come from the private cluster and
  cost nothing more. It cannot be converted to committed billing.
- `terminate` and `delete` give the nodes back to the private cluster, which is still billed.

## Connect And Run A Job

```bash
e2ectl training-cluster get 501      # prints the SSH command, like ssh root@<ip>
ssh root@203.0.113.10 'sbatch /shared/train.sh'
```

`get` prints the admin user's name instead of `root` on clusters that have one.

Storage is mounted on every node at the path you chose. Files under those paths survive restarts.

## Watch Jobs And Nodes

```bash
e2ectl training-cluster job list 501
e2ectl training-cluster node list 501
```

- `job list` shows the Slurm queue, refreshed every 15 seconds. Rows marked "Platform check" are
  short GPU checks the platform runs; they are counted too.
- `node list` shows each node, its Slurm state and any GPU (XID) errors. Slurm states such as
  `RUNNING`, `IDLE` and `MIXED` are printed as Slurm spells them.

## Monitor GPUs And Jobs

```bash
e2ectl training-cluster metric list 501
e2ectl training-cluster metric list 501 --node-name e2e_node_1001
e2ectl training-cluster metric get 501 --metric gpu_utilization --interval 6h
e2ectl --json training-cluster metric get 501 --metric running_jobs --interval 1d
```

- `metric list` shows the cluster's figures (GPUs, allocated and idle nodes, jobs, CPUs given to
  jobs), then GPU use, memory, temperature and power for each node. GPU figures are averages over
  the last 5 minutes; job and node counts are current. `--node-name` shows only that node, and each
  of its GPUs.
- `metric get` prints the latest value of one metric; add `--json` for the values over time. GPU
  metrics have one series per node, the average of its GPUs. Job metrics have one for the cluster.
- `--metric` is `gpu_utilization`, `gpu_memory_used` (GB), `gpu_temperature` (°C), `gpu_power` (W),
  `running_jobs`, `pending_jobs` or `allocated_cpus` (a number of CPUs).
- `--interval` of `metric get` is `5m` (the default), `15m`, `1h`, `6h` or `1d`.
- Node names come from `node list`. Repeat `--node-name` for several.
- A dash means no value was reported. If Slurm does not answer, `metric list` still shows the GPU
  figures and warns that the job and node counts are missing.

Monitoring is available once the worker nodes are up.

## Change A Running Cluster

These work only while the cluster is Running:

```bash
e2ectl training-cluster scale 501 --nodes 4 --wait
e2ectl training-cluster scale 501 --nodes 3 --remove-node-name e2e_node_1004
e2ectl training-cluster sfs attach 501 --sfs-id 78:/more
e2ectl training-cluster dataset detach 501 --dataset-id 66
e2ectl training-cluster ssh-key attach 501 --ssh-key-id 302
e2ectl training-cluster update 501 --image-version-id <image-version-id>
e2ectl training-cluster update 501 --billing-type committed --committed-plan-id <committed-plan-id>
```

- `scale` takes the new total and asks first. Going up shows what the added nodes cost per hour. Going down needs one `--remove-node-name` per node removed (names
  from `node list`) and restarts the remaining workers. Committed clusters cannot be scaled; a
  cluster on a private cluster can, at no extra charge.
- At least one SSH key and one storage mount must stay.
- `update --image-version-id` restarts every node in turn.
- Converting to committed charges the term now and asks first. The end-of-term choice is set only
  when converting; it cannot be changed on its own later.

## Slurm Configuration

The Slurm configuration is a JSON object: extra `slurm.conf` lines (`Key=Value`, one per line),
four prolog and epilog scripts, the partitions and the default partition.

```bash
e2ectl training-cluster slurm-config get 501
e2ectl training-cluster slurm-config update 501 --slurm-config-file slurm.json
```

A file such as:

```json
{
  "extra_slurm_conf": "PrologFlags=Alloc\nMaxJobCount=20000",
  "worker_prolog_script": "#!/bin/bash\nexport MY_VAR=1"
}
```

- The fields are `extra_slurm_conf`, `worker_prolog_script`, `worker_epilog_script`,
  `controller_prolog_script`, `controller_epilog_script`, `partitions` and `default_partition`.
  Scripts must start with a shebang such as `#!/bin/bash`.
- `update` works only while the cluster is Running and asks first (`--force` skips). Fields the
  file leaves out keep their saved value; a `partitions` list replaces the saved one. Slurm reloads
  `slurm.conf`: running jobs keep running and queued jobs use the new settings. If TIR reports it
  cannot apply it, the previous configuration is restored
  (`TIR_TRAINING_CLUSTER_SLURM_CONFIG_FAILED`). If the reply is lost or times out
  (`TIR_WRITE_UNCERTAIN`), the change may have gone through: check `slurm-config get` before you
  retry.
- Settings the platform manages (cluster name, accounting, node wiring and others) are refused;
  the error names the key.

To start a new cluster with the same settings, save the configuration without its partitions and
pass it to `create`:

```bash
e2ectl training-cluster slurm-config get 501 --json | jq '.item | del(.partitions, .default_partition)' > slurm.json
e2ectl training-cluster create --name llm-train-c --plan-id <plan-id> --nodes 2 \
  --image-version-id <image-version-id> --ssh-key-id 301 --sfs-id 77:/shared --slurm-config-file slurm.json
```

`get 501 --json` shows the rest of the settings to copy (plan, image, nodes, keys).

## Partitions

Partitions exist only while the cluster is Running. Each change rewrites `slurm.conf`; running
jobs keep running.

```bash
e2ectl training-cluster partition list 501
e2ectl training-cluster partition add 501 --name debug --node-name slinky-0 --max-time 01:00:00
e2ectl training-cluster partition add 501 --name long --node-name ALL --default
e2ectl training-cluster partition update 501 --name debug --node-name 'slinky-[0-1]' --state DRAIN
e2ectl training-cluster partition remove 501 --name debug --force
```

- `list` shows Slurm's partitions, including the platform's own (`all` and the node set's), and
  saved partitions Slurm does not show (disabled, or their nodes are gone).
- `--node-name` takes Slurm node names, like `slinky-0`, or ranges as Slurm prints them,
  `slinky-[0-3]` (quote it in the shell). Repeat it for more; `--node-name ALL` is every node. On `update` it replaces the list.
- `--state` is `UP` (the default), `DOWN`, `DRAIN` or `INACTIVE`. `--max-time` defaults to
  `UNLIMITED`; `--default-time` is the limit of a job that sets none.
- `--default` makes the partition the default; `update --no-default` gives it back to the
  platform's `all`. A disabled partition (`--disable`) stays saved but writes no line, and a default
  that is disabled falls back to `all`. `update --enable` turns it back on.
- Up to 20 partitions. The platform's names (`all`, `default`, `slinky`, `cpu-workers`, `llm`,
  `asr`, `vision`, `tts`) are reserved. Rename a partition by removing it and adding it again.
- `remove` asks you to type the partition name, as the console does: queued jobs that name the
  partition will not be scheduled.
- Every partition change rewrites `slurm.conf` like `slurm-config update`. On some clusters it also
  restarts the controller; `add` and `update` then print a warning, and `remove` says so when it
  asks.

## Health Checks

Health checks test the GPUs, the memory and the links of the nodes. They are for GPU clusters.

```bash
e2ectl training-cluster health-check list
e2ectl training-cluster health-check run start 501 --node-name ALL --wait
e2ectl training-cluster health-check node list 501
e2ectl training-cluster health-check node get 501 --node-name slinky-0
```

- `health-check list` shows the checks, how many nodes each needs, the durations it takes and the
  presets: `quick`, `standard` (the default) and `thorough`. To pick checks yourself, repeat
  `--check`: `--check nvlink_p2p --check gpu_burn`. To choose one of the listed durations, add it
  after a colon: `--check gpu_burn:<duration>`.
- `run start` needs a Running cluster and asks first. The checks drive every GPU to its power limit
  and run as low-priority jobs, so leave the nodes alone until the run finishes: a job you submit to
  a node stops the checks on it. Only idle nodes can be checked.
- `--node-name` takes the same names as a partition, such as `slinky-0` or `'slinky-[0-3]'`.
  `ALL` is every node that is not being checked already.
- `--wait` shows the results when the run ends. A failed check is a result, so the command still
  exits 0: in a script, read `item.status`. The default wait is 2 hours.
- `node list` and `node get` show each node's last result. "Couldn't test" and "No verdict" mean the
  check gave no answer; they say nothing about the hardware.
- `run list` shows the runs in progress, and `run stop 501 --run-id 7` cancels one. Results already
  in are kept.

To check the nodes of a new cluster, choose the checks in `create`. They run on the nodes before
the cluster is Running, and a failed check does not stop the cluster from starting. If some workers
are not ready within 15 minutes, checks start on the ready ones:

```bash
e2ectl training-cluster create --name llm-train-d --plan-id <plan-id> --nodes 2 \
  --image-version-id <image-version-id> --ssh-key-id 301 --sfs-id 77:/shared \
  --health-check-preset standard --wait --wait-timeout 1h30m
```

`--health-check <check>` picks them one by one. You can connect while they run. `run stop` ends them
early and makes the cluster Running right away.

A cluster can have one schedule:

```bash
e2ectl training-cluster health-check schedule create 501 --node-name ALL \
  --frequency weekly --day-of-week sunday --hour 2
e2ectl training-cluster health-check schedule update 501 --hour 4
e2ectl training-cluster health-check schedule disable 501
e2ectl training-cluster health-check schedule delete 501
```

- `--frequency` is `daily` (the default), `weekly` or `monthly` (`--day-of-month` 1 to 28). `--hour`
  is a whole hour in IST. Nodes that are busy at that time are skipped.
- `update` keeps what you leave out. `disable` pauses the schedule and `enable` turns it back on.
- `schedule create`, `enable`, `delete` and an `update` of an enabled schedule ask first; add
  `--force` in scripts.

## Logs

```bash
e2ectl training-cluster log list 501
e2ectl training-cluster log list 501 --replica-name worker-0 --lines 200
e2ectl training-cluster log list 501 --seconds 300
```

`log list` prints the log of the login or a worker replica, the first one unless `--replica-name` names
one, and lists the replicas to pick from. Logs are available once the worker nodes are up.

It shows the last 1000 lines. `--lines 200` shows the last 200, `--lines all` the whole log, and
`--seconds 300` the lines from the last 300 seconds. Pass `--lines` or `--seconds`, not both.

## Security Groups And Reserved IPs

These work only while the cluster is Running.

```bash
e2ectl training-cluster security-group list 501
e2ectl training-cluster security-group attach 501 --security-group-id 42
e2ectl training-cluster security-group detach 501 --security-group-id 42 --force
e2ectl training-cluster reserved-ip attach 501 --reserved-ip-id 61
e2ectl training-cluster reserved-ip detach 501 --reserved-ip-id 61 --force
```

- A security group's inbound rules are the cluster's open ports. Attach up to five in one call;
  groups already attached are skipped with a warning. At least one group must stay, and `detach`
  asks first.
- `reserved-ip attach` takes an available IP from `e2ectl reserved-ip list`; SSH works on that
  address too (`get` lists it). `detach` asks first; the IP stays reserved and billed. The cluster
  must keep one public IP.
- To keep the cluster's current address, reserve it with
  `e2ectl reserved-ip reserve --training-cluster-id 501`.

## VPC

A TIR VPC gives the login node a private address, so it can reach your VMs and databases on that
VPC. Attach it once the cluster is Running; `create` has no VPC option. VPC commands are offered in
Delhi and Chennai only.

```bash
e2ectl vpc list
e2ectl training-cluster vpc attach 501 --vpc-id 12
e2ectl training-cluster vpc get 501
e2ectl training-cluster vpc detach 501 --vpc-id 12 --force
```

- A cluster is on one VPC. `attach` with another VPC moves it there.
- `attach` and `detach` ask first: the login node restarts, which disconnects open SSH sessions.
  Workers and running jobs are not affected.
- `get` shows the subnet, the status and the login node's address, which stays the same across
  restarts.
- You cannot detach the VPC when the cluster has no public IP.

A cluster may still have a VPC IP from a MyAccount VPC. See it with
`training-cluster vpc-ip list 501`, and remove it with
`training-cluster vpc-ip detach 501 --vpc-ip-id 812` before you attach a VPC.

## Alerts

Create a rule for training clusters with `e2ectl alert create --resource-type training-cluster`
([TIR alerts](./tir-alerts.md)), then attach it to a Running cluster.

```bash
e2ectl alert list --resource-type training-cluster
e2ectl training-cluster alert attach 501 --alert-id 71
e2ectl training-cluster alert list 501
e2ectl training-cluster alert detach 501 --alert-id 71 --force
```

- Repeat `--alert-id` for several rules; rules already attached are skipped. GPU rules need a GPU
  cluster.
- `detach` asks first. The rule itself is kept.

## Login Users

A new cluster has Login User Management on from the start, with home directories on its home SFS.
Each person logs in with their own name and SSH key. It works in three steps: a user has SSH keys, a
group holds users, and a group gets access to a cluster. On a cluster without it, `login enable`
turns it on.

```bash
e2ectl training-cluster login enable 501 --sfs-id 77 --wait
e2ectl training-cluster login user create 501 --name asha --ssh-key-id 301
e2ectl training-cluster login group create 501 --name trainers --user-id <user-id> --allow-access
ssh asha@<address>
```

`login user create` prints the `<user-id>`.

- `login enable` needs a Running cluster and one of its mounted SFS or PFS volumes, where the home
  directories go. It asks first, because the login service and controller restart. The first time
  in a project takes a few minutes. That volume cannot be detached until you run `login disable`.
- On a cluster that had login users from the start, they cannot be turned off and the home SFS
  cannot be detached.
- The address is the cluster's own, from `get`.
- `login get` shows the state of the login service that all your clusters in the project and
  location share. If you turn login users on for two clusters at the same time, the second can need
  another minute after `login get` shows Enabled.
- Users and groups are shared by every training cluster in the project and location. Only access is
  per cluster, so the commands take a cluster that has login users on.
- `login group attach` and `detach` give a group access to a cluster and take it away.
  `login member attach` and `detach` change who is in a group. `login ssh-key attach` and `detach`
  change a user's keys; `attach` takes only your own keys. Give a user its first key when you
  create it: a user created without one cannot get one later.
- A login name starts with a lowercase letter and has up to 32 lowercase letters, digits, dashes and
  underscores. It can never be used again in that
  project and location, even after you delete the user.
- `login user delete` removes the user from every cluster. Its home directories stay on the
  storage, readable only by root. `login group delete` keeps the users. Both ask you to type the name, as the
  console does.
- `login disable` ends every group's access to that cluster, and keeps the users and groups.
- `login disable` and every login `detach` ask first; add `--force` in scripts.

## Reconfigure

```bash
e2ectl training-cluster reconfigure 501 --force
```

`reconfigure` applies the cluster's saved settings to it again, as Reconfigure Cluster does in the
TIR console. It is offered from Creating until Running and asks first.

## Restart And Reboot

```bash
e2ectl training-cluster restart 501 --scope workers
e2ectl training-cluster node reboot 501 --node-name e2e_node_1002
```

- `--scope cluster` (the default) and `--scope workers` stop running jobs; `--scope login`
  disconnects SSH sessions.
- `node reboot` is offered only for a node that reports GPU (XID) errors and is not already
  rebooting. Run `node list` to see when it is back.
- `restart` and `node reboot` ask first; add `--force` in scripts.

## Terminate Or Delete

```bash
e2ectl training-cluster terminate 501 --wait --force
e2ectl training-cluster delete 501 --force
```

- `terminate` stops billing and keeps the record (status `terminated`). Terminating a cluster that
  is already terminating or terminated changes nothing. It asks you to type the cluster name, as
  the console does.
- `delete` removes the record. Deleting needs the Delete permission in your project. It asks you to
  type the cluster name, as the console does; any other answer cancels.
- Storage is kept either way. A failed cluster keeps its name until you delete it.

To keep the cluster's login address before you delete it:
`e2ectl reserved-ip reserve --training-cluster-id 501`. This asks first because it charges one
month now; `--json` never asks: without `--force` it exits 2 `CONFIRMATION_REQUIRED`.

## JSON

Every command takes `--json`. `get` returns `item`; `list`, `plan list`, `image list`,
`node list`, `job list` and the storage lists return `items`. `list` cannot show the end of a
committed term: `committed_until` and `post_commit_behavior` are always `null` there, so read them
from `get`. A `get` item:

```json
{
  "billing": {
    "billing_type": "hourly",
    "committed_days": null,
    "committed_until": null,
    "currency": "INR",
    "plan_id": 9001,
    "post_commit_behavior": null,
    "unit_price": 1990.5
  },
  "created_at": "2026-12-01T10:15:00Z",
  "id": 501,
  "image": {
    "name": "Ubuntu Slurm",
    "version": "slurm-24.05-ubuntu22.04",
    "version_id": 12
  },
  "name": "llm-train-a",
  "nodes": 2,
  "plan": {
    "gpu": { "count": 8, "memory": "640GB", "type": "H100" },
    "memory": "2000GB",
    "name": "GPU-8xH100",
    "vcpu": 208
  },
  "private_cluster_name": null,
  "ssh": {
    "commands": ["ssh root@203.0.113.10"],
    "public_ip": "203.0.113.10",
    "reserved_ips": [],
    "vpc_ip": null
  },
  "ssh_keys": [{ "id": 301, "label": "laptop" }],
  "status": "running",
  "workers": { "ready": 2, "total": 2 }
}
```

- `status` is lower-case with `_`: `creating`, `initializing_worker_nodes`, `running`, `failed`,
  `terminating`, `terminated`, and `health_check_running` while the checks chosen at create run.
- `create` returns `items`, `waited`, `cancelled`, `billing` and the `security_group_id` it sent,
  with `warnings` when the default group was used, when the group does not open port 22, or when
  the cluster runs on a private cluster.
- `terminate`, `scale`, `restart`, `reconfigure` and `update` return `changed`, `waited`,
  `cancelled` and the cluster as `item` (`null` for `restart` and `reconfigure`). `changed: false`
  means nothing needed doing.
- `slurm-config get` returns the configuration as `item`; `slurm-config update` returns `item`
  (the configuration after the change), `changed` and `cancelled`.
- `partition list` returns `items` with `name`, `state`, `nodes`, `node_count`, `default_time`,
  `max_time`, `enabled`, `default`, `live` (Slurm shows it) and `platform` (managed for you).
  `partition add` and `update` return the partition as `item`, with `default`; `update` adds
  `changed`. Both carry `warnings` when the change restarts the controller. `partition remove`
  returns `name`, `cancelled` and `waited`.
- `health-check list` returns `items` (the checks) and `presets`. `health-check node list` returns
  `items` with each node's `status` and `last_run`, and `node get` adds the `results`.
  `health-check run get`, `start` and `stop` return the run as `item`, with its `nodes`.
  `health-check schedule get` returns `item` (`null` when there is none). A `status` is `passed`,
  `failed`, `could_not_test`, `cancelled`, `running` or `pending`, and for one check also
  `no_verdict`.
- `health-check run list` returns `items` with `checks_finished` and `checks_total`, and `queued`.
  `schedule create` returns `items` and `cancelled`; `update`, `enable` and `disable` return `item`,
  `changed` and `cancelled`; `delete` returns `id` and `cancelled`. `warnings` is there when something
  was left out.
- `log list` returns `replica` (the replica shown, `null` when there is none), `replicas` and `lines`.
- `metric list` returns `interval` (always `5m`) and `items` with `metric`, `label`, `value`, `unit`, `node` and
  `gpu`. `node` is `null` for a figure of the whole cluster; `gpu` is set only on the rows
  `--node-name` adds for each GPU. `warnings` says when Slurm did not answer.
- `metric get` returns `metric`, `interval`, `unit` and `items`, one per node (`node` is `null` for a
  job metric). Each has `points` with `label` (the time in India), `time` (the same in UTC) and `value`.
- `security-group list` returns `items` (`id`, `name`).
- Attach and detach return the ids (`sfs_ids`, `pfs_ids`, `dataset_ids`, `ssh_key_ids`,
  `security_group_ids`, `reserved_ip_ids`, `vpc_ip_ids`, `alert_ids`) and `done_ids`. If a detach of several SFS or PFS fails part way, the error carries `done_ids` with
  the ones already detached; a failed security-group attach carries the ones that landed.
- `vpc-ip list` returns `items` with `id`, `ip_address`, `egress_ip`, `vpc_name` and
  `connection_status` (`connecting`, `connected`, `connection_failed` or `idle`).
- `vpc get` returns `item` (`null` when there is no VPC) with `id`, `name`, `subnet_cidr`, `status`
  and `private_ip`. `vpc attach` and `detach` return `vpc_ids`, `done_ids` and `private_ip`.
- `alert list` returns `items` with `id` (the rule's), `name`, `metric`, `operator`, `threshold`, `unit`
  and `severity`; `metric` is the display name, for example `GPU Temperature`.
- `login get`, `enable` and `disable` return `item` with `enabled`, `status` and `home_directory`.
  `login user` items have `ssh_keys`, `uid`, `gid` and `created_by`; `login group` items have
  `users`, `gid`, `created_by` and `has_access` (to this cluster). The login attach and detach
  commands return `done_ids` and `skipped_ids` (already so).
- If a command fails after its change went through (for example the `--wait` ran out), it exits
  1 and the error carries `done_ids` with the ids that were changed or created.

## Errors And What To Do

| Code                                         | Meaning and next step                                                                                                       |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `TIR_NOT_RUNNING`                            | The cluster is not Running. Check `get`.                                                                                    |
| `TIR_TRAINING_CLUSTER_COMMITTED`             | The cluster is on committed billing, so it cannot be scaled or converted.                                                   |
| `TIR_TRAINING_CLUSTER_NOT_CONVERTIBLE`       | A CPU or private cluster cannot move to committed billing.                                                                  |
| `TIR_TRAINING_CLUSTER_NO_WORKERS`            | The cluster has no workers to scale.                                                                                        |
| `TIR_NOT_FOUND`                              | No such cluster, node, mount, partition, login user, group, alert, reserved IP or VPC here. Run the matching `list`.        |
| `TIR_WAIT_TIMEOUT`                           | `--wait` ran out. The cluster still exists; check `get` (or `login get` after `login enable`).                              |
| `TIR_PRIVATE_CLUSTER_FULL`                   | The private cluster has too few free nodes. Ask for fewer, or free some.                                                    |
| `TIR_PRIVATE_CLUSTER_NOT_IN_PROJECT`         | The project holds no nodes of that private cluster. Allocate nodes first.                                                   |
| `TIR_NO_CAPACITY`                            | Not enough free nodes. Ask for fewer, another plan, or try later.                                                           |
| `TIR_INSUFFICIENT_CREDIT`                    | Add credits in the TIR console, then retry.                                                                                 |
| `TIR_PLAN_PRICE_UNAVAILABLE`                 | The committed plan has no price right now. Choose another plan or try later.                                                |
| `TIR_WRITE_UNCERTAIN`                        | The change may be partly applied. Check `get` and `node list` (`slurm-config get` for a Slurm change) before you retry.     |
| `TIR_TRAINING_CLUSTER_NAME_TAKEN`            | The name is used in this project. Delete that cluster or choose another name.                                               |
| `TIR_TRAINING_CLUSTER_CREATE_FAILED`         | Nodes could not be reserved. Delete the failed record, or use another name.                                                 |
| `TIR_TRAINING_CLUSTER_FAILED`                | The cluster failed to start: nothing is billed; delete it and try again. Or it ended Failed while terminating: check `get`. |
| `TIR_TRAINING_CLUSTER_PLAN_UNAVAILABLE`      | The plan is not offered here. Run `plan list`.                                                                              |
| `TIR_TRAINING_CLUSTER_IMAGE_UNAVAILABLE`     | The image version is not offered. Run `image list`.                                                                         |
| `TIR_TRAINING_CLUSTER_STORAGE_UNUSABLE`      | The storage must be ready and in this project and location.                                                                 |
| `TIR_TRAINING_CLUSTER_HEALTH_NODE_BUSY`      | A node is in use or is being checked. Leave it out, or try again when it is idle.                                           |
| `TIR_TRAINING_CLUSTER_HEALTH_SCHEDULED`      | A cluster can have one schedule. Change it with `health-check schedule update`.                                             |
| `TIR_TRAINING_CLUSTER_HEALTH_UNAVAILABLE`    | The cluster has no GPUs, or a check cannot run on it. Run `health-check list`.                                              |
| `TIR_TRAINING_CLUSTER_LOGIN_HOME_VOLUME`     | Holds login home directories. Turn off Login User Management first; not possible if it was on from the start.               |
| `TIR_TRAINING_CLUSTER_LOGIN_NOT_READY`       | Login users are off, or still being set up. Check `login get`.                                                              |
| `TIR_TRAINING_CLUSTER_LOGIN_UNAVAILABLE`     | Login users could not be set up. Try again later or contact support.                                                        |
| `TIR_TRAINING_CLUSTER_LOGIN_NAME_TAKEN`      | The login name was used before, or a group has that name. Choose another.                                                   |
| `TIR_TRAINING_CLUSTER_LOGIN_USER_LIMIT`      | The project has the most login users it can have. Delete one you do not need.                                               |
| `TIR_TRAINING_CLUSTER_LOGIN_PARTIAL`         | Only part of the change was made. `done_ids` holds what was; check the list.                                                |
| `TIR_TRAINING_CLUSTER_LOGIN_FAILED`          | E2E could not make the change. Check the lists, then try again.                                                             |
| `TIR_TRAINING_CLUSTER_NODE_NOT_REBOOTABLE`   | The node has no GPU errors, or is already rebooting.                                                                        |
| `TIR_TRAINING_CLUSTER_SCHEDULER_UNAVAILABLE` | Slurm did not answer, or shows no nodes to check. Check `get` and `node list`, then retry.                                  |
| `TIR_TRAINING_CLUSTER_RETIRED_VERSION`       | The cluster's Slurm version no longer accepts changes. Terminate it and create anew.                                        |
| `TIR_TRAINING_CLUSTER_SLURM_CONFIG_FAILED`   | The cluster could not apply the Slurm configuration; the previous one was restored. Check the settings.                     |
| `TIR_TRAINING_CLUSTER_LAST_IP`               | It is the only way to reach the login node. Attach another reserved IP first.                                               |
| `TIR_TRAINING_CLUSTER_VPC_IP_ATTACHED`       | The cluster has a VPC IP, which cannot be used with a VPC. Detach it first.                                                 |
| `TIR_TRAINING_CLUSTER_VPC_NOT_ATTACHED`      | The cluster is not on that VPC. Check `vpc get`.                                                                            |
| `TIR_VPC_IP_NOT_ATTACHED`                    | The VPC IP is not on this cluster. Check `vpc-ip list`.                                                                     |
| `TIR_TRAINING_CLUSTER_ALERT_UNUSABLE`        | The alert is not for training clusters, or is a GPU rule on a CPU cluster. Choose another.                                  |
| `TIR_TRAINING_CLUSTER_LOGS_UNAVAILABLE`      | TIR could not read the logs. Retry in a minute.                                                                             |
| `TIR_TRAINING_CLUSTER_METRICS_UNAVAILABLE`   | TIR could not read the GPU metrics. Retry in a minute.                                                                      |
| `TIR_TRAINING_CLUSTER_BUSY`                  | Another network change is in progress. Retry in a minute.                                                                   |
| `TIR_TRAINING_CLUSTER_UNAVAILABLE`           | Training clusters cannot be created or changed here right now. Try later or contact support.                                |
| `TIR_FREE_LIMIT`                             | Free-credit accounts have a limit of running containers and endpoints. Stop one, or verify a payment method.                |
| `TIR_FORBIDDEN`                              | Your role or policy does not allow this in the project. Ask a project Owner or Admin.                                       |
| `CONFIRMATION_REQUIRED`                      | The command asks first. Add `--force` in scripts and with `--json`.                                                         |
| `USAGE`                                      | A flag is missing or wrong; the message names it. Nothing was sent.                                                         |
| `MOUNT_PATH_REQUIRED`                        | A storage flag has no path. Pass `<id>:/path`.                                                                              |
| `INVALID_MOUNT_PATH`                         | The path is not absolute or has an empty segment. Use `/mnt/data`.                                                          |
| `DUPLICATE_MOUNT_PATH`                       | Two mounts use the same path. Give each its own.                                                                            |

## Related Guides

- [TIR](./tir.md)
- [TIR access](./tir-access.md): SSH keys, security groups, reserved IPs, VPC IPs
- [TIR storage](./tir-storage.md): SFS, PFS and datasets
