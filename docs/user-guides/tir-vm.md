# TIR VMs

## What This Command Group Does

`e2ectl tir vm` runs TIR virtual machines: a full operating system with root SSH access on a
CPU or GPU plan. Use a VM when you need your own kernel, systemd and disk. Use a TIR instance
when a ready-made container is enough.

Every command works in the TIR project and location chosen with `tir configure` (see
[TIR](./tir.md)), or the one given with `--account-id`, `--project-id` and `--location`.

## Before You Start

- Run `e2ectl tir configure`.
- You need an SSH key. TIR keeps its own keys, separate from MyAccount's:
  `e2ectl tir ssh-key create --name laptop --public-key-file ~/.ssh/id_ed25519.pub`. See
  [TIR access](./tir-access.md).
- A VM create needs a security group. When you pass `--ssh-key-id` and do not pass
  `--security-group-id`, the command uses the project's SSH group and prints that on stderr.
  If the project has no SSH group, pass `--security-group-id <id>` from
  `e2ectl tir security-group list`.

## Choose An Image And A Plan

```bash
e2ectl tir vm image list
e2ectl tir vm plan list --image-version-id <version-id>
```

- `vm image list` shows one row per VM image version, with whether it runs on CPU and GPU
  plans. The version id is what `--image-version-id` takes.
- `vm plan list` shows the VM plans with the hourly plan id and price and whether there is
  capacity now (`available`). Committed plan ids and prices are in `--json` under `committed`.
- `vm create` accepts pre-built VM images only. Container images and container plans are
  refused before anything is launched.

## Create A VM

```bash
e2ectl tir vm create --name web-1 --image-version-id 98 --plan-id 1565 \
  --ssh-key-id 701 --wait
```

- `--disk` is the disk size in GB, 30 to 2000. The plan includes 30 GB (CPU and MIG plans) or
  200 GB (whole-GPU plans), which is also the default; only the rest is billed.
- `--vpc-id` joins a TIR VPC at boot. Without it the VM joins the project's private network.
- `--dataset-id` attaches a Block disk dataset at boot. Attach object storage after the VM is
  running with `vm dataset attach`; see below.
- `--startup-script-id` runs a startup script at every start. Repeat it for more.
- `--reserved-ip-id` uses an available reserved IP from the same location.
- `--count 2` launches up to 10 VMs named `<name>-1`, `<name>-2`, and so on. A batch cannot
  take `--reserved-ip-id` or `--dataset-id`.
- A committed plan asks before charging: the question names the amount and the term. Pass
  `--force` in scripts.
- `--wait` returns when the VM is running (status `ready`). It checks every 10 seconds for up
  to 20 minutes; change that with `--wait-timeout 30m`. Progress goes to stderr, so stdout
  holds only the result.

If `--wait` runs out, the VM still exists and is billed. A VM waiting for capacity can take
hours to start. Check it with `e2ectl tir vm get <id>`.

## Connect

`e2ectl tir vm get <id>` shows the SSH command, such as `ssh root@203.0.113.24`, once the VM
is running. It also shows the private IP on the project network. Permission denied means the
key you connect with is not one of the keys on the VM.

## Start, Stop, Restart, Relaunch

```bash
e2ectl tir vm stop <id> --wait
e2ectl tir vm start <id> --wait
e2ectl tir vm restart <id> --wait
```

- Stopping a VM stops compute billing. The disk is kept, and the part above the free size is
  still billed. `vm stop` does not ask.
- Restarting needs a running VM.
- `vm relaunch` retries a launch that failed or is stuck. It works only for a launch that can
  be retried.
- A VM on a committed plan cannot be stopped or started until its term ends.
- Only one start, stop or restart can run at a time.

Already running and already stopped are not errors: the command changes nothing and says so.

## Change The Plan, Billing Or Disk

```bash
e2ectl tir vm stop <id> --wait
e2ectl tir vm upgrade <id> --plan-id <plan-id> --wait
e2ectl tir vm update <id> --billing-type committed --committed-plan-id <id> --wait
e2ectl tir vm update <id> --post-commit-behavior auto-renew|hourly|delete
e2ectl tir vm resize <id> --disk 100
```

- `upgrade` changes the plan of a stopped hourly VM. It always asks first, because billing
  changes and the VM starts on the new plan. A committed VM keeps its plan; use `update` for
  its end-of-term action.
- `update --billing-type committed --committed-plan-id` converts an hourly VM to committed on
  its current plan. A running VM converts in place. A stopped VM is converted and started.
- `update --post-commit-behavior` sets what happens when a committed term ends: renew, move to
  hourly billing, or delete the VM.
- `resize --disk` grows the disk online. Grow the partition inside the guest afterwards.

## SSH Keys And Security Groups

```bash
e2ectl tir vm ssh-key attach <id> --ssh-key-id <id>
e2ectl tir vm ssh-key detach <id> --ssh-key-id <id>
e2ectl tir vm security-group list <id>
e2ectl tir vm security-group attach <id> --security-group-id <id>
e2ectl tir vm security-group detach <id> --security-group-id <id>
```

- SSH keys can change only while the VM is running or stopped, and the VM needs at least one
  security group first.
- Keep at least one security group while SSH is enabled.
- Attach takes up to five security groups per call. Detach asks first.

## Private Networks With VPC

Every VM is on a private network: the project's own, or a TIR VPC you create.

```bash
e2ectl tir vpc list
e2ectl tir vpc create --name backend --cidr 172.16.0.0/24 --wait
e2ectl tir vpc get 12
e2ectl tir vpc update 12 --name backend-2
e2ectl tir vpc delete 12 --force
e2ectl tir vm create --name api-1 ... --vpc-id 12 --wait
e2ectl tir vm vpc attach <id> --vpc-id 12 --wait
e2ectl tir vm vpc detach <id> --vpc-id 12 --wait
```

- `vpc create` accepts a private IPv4 range with a `/16` to `/28` prefix. The range is checked
  before anything is created, and free ranges are shown when it is refused. A VPC is billed
  while it exists.
- `vpc delete` refuses a VPC that still has attached resources. It asks first.
- A VM can join a VPC at boot with `--vpc-id` on any plan. Attaching a VPC to a running VM
  restarts it and asks first. Detaching returns the VM to the project's private network and
  always asks.

## Public IPs

A VM gets a floating public IP unless you use a reserved IP.

```bash
e2ectl tir vm reserved-ip attach <id> --reserved-ip-id <id>
e2ectl tir vm reserved-ip detach <id> --reserved-ip-id <id> --force
e2ectl tir vm public-ip detach <id> --force
e2ectl tir vm delete <id> --reserve-public-ip --force --wait
```

- Attaching a reserved IP does not ask. Detaching one, and releasing the floating IP, ask.
- To keep the address a VM already has, use `e2ectl tir reserved-ip reserve --vm-id <id>`.
  See [TIR access](./tir-access.md).
- `delete --reserve-public-ip` keeps the VM's public IP as a reserved IP.

## Attach Storage And Alerts

```bash
e2ectl tir vm dataset attach <id> --dataset-id 65
e2ectl tir vm dataset detach <id> --dataset-id 65 --force
e2ectl tir vm sfs attach <id> --sfs-id 9:/mnt/sfs
e2ectl tir vm sfs detach <id> --sfs-id 9 --force
e2ectl tir vm pfs attach <id> --pfs-id 5:/mnt/pfs
e2ectl tir vm pfs detach <id> --pfs-id 5 --force
e2ectl tir vm alert attach <id> --alert-id 14
e2ectl tir vm alert detach <id> --alert-id 14 --force
```

- A Block disk dataset attaches as a raw disk without a restart. Find it inside the VM by its
  serial, `tirds-<id>`. Detaching asks, without the restart line.
- An object storage (EOS) dataset mounts at a fixed path. Attaching or detaching one on a
  running VM restarts the VM and asks first.
- SFS and PFS mount paths are absolute. The default is `/mnt/sfs` and `/mnt/pfs`; pass
  `<id>:<path>` to choose another. Mounting or unmounting on a running VM asks and restarts
  it. PFS is offered in Delhi only.
- Alerts attach only to a running VM. Detaching asks.

## Delete

```bash
e2ectl tir vm delete <id> --wait
```

Delete removes the VM and its disk. It asks first, and the disk cannot be recovered. Billing
closes when the delete starts. `--wait` returns when the VM is gone. To keep the public
address, add `--reserve-public-ip`.

## JSON For Scripts

With `--json`, each command prints exactly one JSON document on stdout:

- `{"action":"list","items":[...]}` and `{"action":"get","item":{...}}`
- `{"action":"create","items":[...],"waited":true}` plus `warnings` and `billing` when present
- `{"action":"start","vm_id":4102,"changed":true,"waited":true,"item":{...}}` for start, stop,
  restart, relaunch, upgrade, update and resize
- `{"action":"delete","vm_id":4102,"cancelled":false,"waited":true,"reserved_public_ip":null}`
- `{"action":"vpc-attach","vm_id":4102,"vpc_ids":[12],"done_ids":[12],"private_ip":null,
"status":"attached"}` for attachments

`status` values are the platform's words in lower case with underscores, such as `ready`,
`waiting`, `queuing`, `stopping` and `error`. Deleting is shown as `progress.stage` `deleting`.
`cancelled` is `false` in JSON because JSON never prompts; a command that needs confirmation
exits 2 and asks for `--force`.

## Errors And What To Do

| Message                                                 | What to do                                               |
| ------------------------------------------------------- | -------------------------------------------------------- |
| `A VM needs an SSH key`                                 | Add a key, then pass `--ssh-key-id <id>`.                |
| `Plan <id> is not an hourly VM plan`                    | Pick a plan id from `vm plan list`.                      |
| `Image version <id> is not a VM image`                  | Pick a version from `vm image list`.                     |
| `VM <id> must be stopped to change its plan`            | Run `vm stop <id> --wait`, then upgrade.                 |
| `VM <id> is stopped` on restart                         | Start it first.                                          |
| `A VM on a committed plan cannot be stopped or started` | Wait for the term to end, or set the end-of-term action. |
| `Actions on VM <id> are locked by E2E Networks`         | Contact E2E support.                                     |
| `VM <id> is in recovery mode`                           | Contact support to turn it off.                          |
| `This command needs confirmation`                       | Add `--force`.                                           |
| `VM <id> still exists and is billed` from `--wait`      | Check `vm get <id>`; delete it if you do not need it.    |
| `Your TIR role or policy does not allow this`           | Ask a project Owner or Admin for access.                 |

## Related Guides

- [TIR](./tir.md)
- [TIR instances](./tir-instances.md)
- [TIR access](./tir-access.md): SSH keys, security groups, reserved IPs, startup scripts
- [TIR storage](./tir-storage.md): datasets, SFS and PFS
- [TIR alerts](./tir-alerts.md)
