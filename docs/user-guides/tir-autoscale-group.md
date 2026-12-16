# TIR Auto Scaling Groups

## What This Command Group Does

`e2ectl tir autoscale-group` manages Auto Scaling Groups: a group of identical CPU VMs, cloned from one
snapshot or running VM, that adds and removes VMs on its own. A group scales on CPU, memory, CPU and
memory together, or network use, or on UTC schedules. It keeps a minimum number of VMs and never runs
more than its maximum. The group owns every VM and its disk; you manage the group, not single VMs.

Every running VM is billed by the hour at the plan price. The first 30 GB of each VM's disk is free;
every GB above it is billed. Scaling out adds billed VMs.

## Before You Start

- Set the TIR context once with `e2ectl tir account list`, `e2ectl tir project list` and
  `e2ectl tir configure`, or pass `--account-id`, `--project-id` and `--location` on each command.
  Auto Scaling Groups are offered in Delhi and Chennai.
- Save an SSH key with `e2ectl tir ssh-key create`; `create` needs at least one.
- Have a security group that lets port 22 in. When you pass no `--security-group-id`, the project's
  SSH group is used and the command says so.
- Pick a plan from `e2ectl tir autoscale-group plan list`. Groups take hourly CPU plans only.
- A VPC is optional. Without `--vpc-id` the group uses the project's default network.

## Choose The Source

- `--snapshot-id <snapshot-id>`: a ready whole-VM snapshot in the project, from
  `e2ectl tir vm snapshot list --status ready`.
- `--vm-id <vm-id>`: a running CPU VM from `e2ectl tir vm list`. This takes a snapshot of the VM
  first. That snapshot stays in the project after the group is deleted and is billed as snapshot
  storage until you delete it with `e2ectl tir vm snapshot delete <snapshot-id>`. Relaunch and clone
  need it. For a stopped VM, take a snapshot of it with `e2ectl tir vm snapshot create <vm-id>` and
  use `--snapshot-id`.

GPU sources and GPU plans are refused.

## Create A Group

```bash
e2ectl tir autoscale-group plan list
e2ectl tir autoscale-group create --vm-id 4102 --name web-pool --plan-id <plan-id> --disk 50 \
  --min-replicas 2 --max-replicas 5 --metric cpu --threshold 60 --ssh-key-id 701 --wait
```

- `--name` uses letters, digits, `-` and `_`, up to 128, and is unique in the project.
- `--disk` is the disk of every VM in GB, from the source disk size up to 500. It defaults to the
  source disk.
- The group starts with `--min-replicas` VMs (default 2) and grows to `--max-replicas` (default 5,
  at most 60).
- `--metric` is `cpu`, `memory`, `cpu-memory` or `network`. `--threshold` is a percent from 10 to 99,
  or MB/s for `network` (default 60). With `cpu-memory`, `--threshold` is the CPU percent and
  `--memory-threshold` the memory percent (default 70).
- `--scale-out-stabilization` (default 150 seconds) is how long load must stay high before VMs are
  added; `--scale-in-stabilization` (default 600, at least 120) is how long it must stay low before
  VMs are removed.
- `--health-check-protocol` is `vm` (the VM is up, the default), `http`, `https` or `tcp`. The probes
  take `--health-check-port` (default 80); `http` and `https` also take `--health-check-path`
  (default `/`). `--health-check-interval`, `--health-check-timeout`, `--unhealthy-threshold`,
  `--healthy-threshold` and `--startup-grace` tune it. An unhealthy VM is replaced.
- `--ssh-key-id` takes saved key ids, comma-separated or repeated.
- `--vpc-id` needs an Active VPC with a free IP for every VM the group can grow to.

`--wait` waits until the group is running and prints each launch stage on stderr. A launch from a
snapshot usually takes 4 to 12 minutes; from a VM, 10 to 30, because the snapshot comes first. The
default `--wait-timeout` is 30m. A launch that fails stops the wait at once and names the reason.

`create` does not ask first: nothing is charged up front. It prints the hourly price per VM and an
estimate of the hourly cost across the band; the invoice is final.

A scheduled group gives its rules at create:

```bash
e2ectl tir autoscale-group create --snapshot-id 8801 --name batch-pool --plan-id <plan-id> \
  --min-replicas 1 --max-replicas 6 --scaling scheduled \
  --schedule "0 9 * * 1-5|3|8h" --schedule "0 20 * * 1-5|1|permanent" --ssh-key-id 701 --wait
```

## Watch It

```bash
e2ectl tir autoscale-group list --status running,failed --name web
e2ectl tir autoscale-group get 501
e2ectl tir autoscale-group node list 501
e2ectl tir autoscale-group node list 501 --terminated
e2ectl tir autoscale-group node metric list 501 --node-name web-pool-7f3a9c-0 --interval 6h
e2ectl tir autoscale-group metric list 501 --interval 1d
e2ectl tir autoscale-group activity list 501 --limit 20
e2ectl tir autoscale-group load-balancer list 501
```

- `get` shows the live band and the standing band, any schedule window or manual hold, the scaling
  settings, the health check, the cost estimate and the VMs. `list` and `get` readings can be up to
  a minute old; `node list` shows when each reading was taken.
- `metric list` and `node metric list` print current or last values; the full series is in `--json`.
  `--interval` is `1h`, `6h`, `1d`, `7d` or `30d`.
- `activity list` shows scale events and setting changes, newest first: 50 rows by default, up to 200,
  `--limit 0` for all.
- `load-balancer list` shows the load balancers that send traffic to the group. Put a running group
  behind a load balancer with
  `e2ectl tir load-balancer backend-group create <loadBalancerId> --name web --autoscale-group-id 501`;
  traffic follows its scaling. See [TIR load balancers](./tir-load-balancer.md).

## Change The Size

```bash
e2ectl tir autoscale-group resize 501 --nodes 4
e2ectl tir autoscale-group update 501 --min-replicas 4
```

`resize` and a higher `--min-replicas` ask first when they add VMs, and show the cost per hour
(`--force` skips the question).

`resize` holds a running group at a VM count inside its band for a few minutes; then the group
scales on its own again. To keep the size, raise `--min-replicas` with `update`. Lowering
`--max-replicas` below the running VMs asks first, then removes VMs and their disks.

## Change How It Scales

```bash
e2ectl tir autoscale-group update 501 --metric cpu-memory --threshold 60 --memory-threshold 70 \
  --scale-out-stabilization 150 --scale-in-stabilization 600
e2ectl tir autoscale-group update 501 --health-check-protocol http --health-check-path /healthz
```

`update` changes the standing band, the scaling metric and speed, and the health check. A setting
you leave out keeps its current value. The plan, disk and source are fixed at create. A group must be
running, stopped or failed to change. Raising the band can add billed VMs.

## Schedules

```bash
e2ectl tir autoscale-group schedule list 501
e2ectl tir autoscale-group schedule create 501 --cron "0 9 * * 1-5" --count 3 --hold 8h
e2ectl tir autoscale-group schedule update 501 91 --count 4
e2ectl tir autoscale-group schedule delete 501 91 --force
```

- Times are UTC. A rule's `--count` is the number of VMs it sets, below the group maximum.
- `--hold` is how long that count holds: `1h`, `8h`, `1d` and so on, from 1 minute to 30 days, or
  `permanent`. It defaults to 8h.
- A scheduled group keeps at least one rule. VMs a schedule adds are billed.
- A usage-based group takes no schedule. Switch it with
  `e2ectl tir autoscale-group update 501 --scaling scheduled --schedule "0 9 * * 1-5|3|8h"`; switching
  back with `--scaling usage-based` removes every rule and asks first.

## Start, Stop, Retry

```bash
e2ectl tir autoscale-group stop 501 --wait
e2ectl tir autoscale-group start 501 --wait
e2ectl tir autoscale-group relaunch 501 --wait
```

`stop` stops compute billing; the disks stay and every GB above the free 30 GB keeps billing. `start`
brings the group back to its minimum. `relaunch` retries a failed launch of a group that never ran.
Starting a running group or stopping a stopped one changes nothing.

## Network And Security

```bash
e2ectl tir autoscale-group ssh-key attach 501 --ssh-key-id 702
e2ectl tir autoscale-group ssh-key detach 501 --ssh-key-id 701 --force
e2ectl tir autoscale-group security-group attach 501 --security-group-id 3302
e2ectl tir autoscale-group security-group detach 501 --security-group-id 3302 --force
e2ectl tir autoscale-group vpc attach 501 --vpc-id 12 --wait
e2ectl tir autoscale-group vpc get 501
e2ectl tir autoscale-group vpc detach 501 --vpc-id 12 --force --wait
```

- SSH keys change on a running or stopped group, and the group needs a security group first.
- A group with SSH keys keeps at least one security group. Up to 5 security groups per command.
- Moving the group to or off a VPC restarts every VM. It asks first when the group is running.
  `--wait` (default 20m) waits until the group is on the new network and running again.

## Alerts

```bash
e2ectl tir alert list --resource-type autoscale-group
e2ectl tir autoscale-group alert attach 501 --alert-id 61
e2ectl tir autoscale-group alert list 501
e2ectl tir autoscale-group alert detach 501 --alert-id 61 --force
```

Create the rule with `e2ectl tir alert create --resource-type autoscale-group`. Alerts attach to a
running group.

## Delete

```bash
e2ectl tir autoscale-group delete 501 --wait
```

`delete` asks you to type the group name, as the console does (any other answer cancels), then
removes the group with every VM and disk in it. `--wait` (default 10m)
waits until the group is gone. A source snapshot is kept, and billed until you delete it with
`e2ectl tir vm snapshot delete <snapshot-id>`. If the delete does not start, run it again.

## JSON For Scripts

- `--json` prints one document on stdout; progress and notes go to stderr.
- `status` is lower case: `creating`, `running`, `stopping`, `stopped`, `starting`, `failed`,
  `deleting`.
- A group carries `pool_name` (the name a load balancer uses for the group), `capacity` (`min`/`max`
  live, `base_min`/`base_max` standing, `desired`, `current`, `ready`), `policy`, `health`,
  `pricing` and `cost` (an estimate at list prices), `schedules`, `failure` and `progress`.
- Writes carry `warnings` when there is something to say, such as the billing line.
- A command that changed something before it failed exits 1 with `done_ids`, and prints no result.

## Errors And What To Do

- `TIR_FORBIDDEN`: your role cannot do this in the project. VPC changes and the load balancer list
  need their own permissions.
- `TIR_LOCKED`: actions on the source VM are locked. Contact E2E support.
- `TIR_FREE_LIMIT`: a free-credit account is at its resource limit. Stop or delete one, or add a
  payment method.
- `TIR_AUTOSCALE_GROUP_STATE`: the group or source is not in a state that allows this. Check `get`.
- `TIR_AUTOSCALE_GROUP_VPC`: the VPC has no room for every VM the group can grow to. Lower the
  maximum or choose another VPC.
- `TIR_AUTOSCALE_GROUP_FAILED`: the launch failed. The message names why: no credit, not enough
  capacity for the plan, or settings the platform refused. Fix it and `relaunch`, or delete.
- `TIR_AUTOSCALE_GROUP_SCHEDULE_FAILED`: the group was saved but a schedule was not. Check
  `schedule list` and add it again.
- `TIR_WRITE_UNCERTAIN`: the change may have gone through. Check with `get` before running it again.
