# TIR VMs

## What This Command Group Does

`e2ectl tir vm` runs TIR virtual machines: a full operating system with root SSH access on a
CPU or GPU plan. Use a VM when you need your own kernel, systemd and disk. Use a TIR container
when a ready-made container is enough.

Every command works in the TIR project and location chosen with `tir configure` (see
[TIR](./tir.md)), or the one given with `--account-id`, `--project-id` and `--location`.

## Before You Start

- VMs and their snapshots are offered in Delhi, Chennai and Chennai3.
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
  plans. The version id is what `--image-version-id` takes. `--json` items have the same
  shape as `tir container image list`.
- `vm plan list` shows the VM plans with the hourly plan id and price and whether there is
  capacity now (`available`). Committed plan ids and prices are in `--json` under `committed`.
- Plan ids are per product and location: take them from this product's `plan list`, never
  from another product's.
- `vm create` accepts pre-built VM images only. Container images and container plans are
  refused before anything is launched.

## Create A VM

```bash
e2ectl tir vm create --name web-1 --image-version-id <image-version-id> --plan-id <plan-id> \
  --ssh-key-id 701 --wait
```

- `--disk` is the disk size in GB, 30 to 2000. The plan includes 30 GB (CPU and MIG plans) or
  200 GB (whole-GPU plans), which is also the default; only the rest is billed.
- `--snapshot-id` launches the VM from a ready snapshot instead: its disk is cloned from the
  snapshot, also one whose VM was deleted. The image version comes from the snapshot, so
  `--image-version-id` can be left out, and the disk is at least the snapshot's size. See
  [TIR VM snapshots](./tir-vm-snapshots.md).
- `--vpc-id` joins a TIR VPC at boot. Without it the VM joins the project's private network.
- `--dataset-id` attaches a Block disk dataset at boot. Attach object storage after the VM is
  running with `vm dataset attach`; see below.
- `--startup-script-id` runs a startup script at every start. Repeat it for more.
- `--reserved-ip-id` uses an available reserved IP from the same location.
- `--count 2` launches up to 10 VMs named `<name>-1`, `<name>-2`, and so on. A batch cannot
  take `--reserved-ip-id` or `--dataset-id`. A batch is not atomic: when some VMs launch and
  others fail, the command exits 1 with `TIR_VM_PARTIAL_CREATE`, the error's `done_ids` lists
  every VM that was created, and `details` names each failure. When none launch, the same code
  and exit apply with `done_ids:[]`.
- A committed plan asks before charging: the question names the amount and the term. Pass
  `--force` in scripts.
- `--wait` returns when the VM is running (status `ready`). It checks every 10 seconds for up
  to 20 minutes; change that with `--wait-timeout 30m`. Progress goes to stderr, one line per
  change, and shows the launch stage and percent when the platform reports them (for example
  `VM 4102: waiting (provisioning_disk 40%)`), so stdout holds only the result.

On a private cluster your project holds nodes of, give the cluster and the resources in place of
a plan; its plan covers the compute, so only disk beyond the free size is billed (see the
[private cluster guide](./tir-private-cluster.md#run-containers-vms-and-endpoints-on-it)):

```bash
e2ectl tir vm create --name gpu-1 --image-version-id <image-version-id> \
  --private-cluster-id 31 --cpu 26 --memory 250 --gpu 1 --ssh-key-id 701
```

If a create `--wait` runs out, the VM still exists and is billed, and it can take hours to
start if it is waiting for capacity. Check it with `e2ectl tir vm get <id>`.

## Connect

`e2ectl tir vm get <id>` shows the SSH command, such as `ssh root@203.0.113.24`, once the VM
is running. It also shows the private IP on the project network. Permission denied means the
key you connect with is not one of the keys on the VM. `ready` means the VM booted; sshd can
take a few more seconds, so retry with `-o ConnectTimeout=10`.

## Start, Stop, Restart, Relaunch

```bash
e2ectl tir vm stop <id> --wait
e2ectl tir vm start <id> --wait
e2ectl tir vm restart <id> --wait
```

- Stopping a VM stops compute billing. The disk is kept, and the part above the free size is
  still billed. `vm stop` asks first only on a VM with local NVMe storage at `/mnt/local`, whose
  contents are erased on stop (`vm get` shows it under Disk); pass `--force` to skip the question
  in a script.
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
  hourly billing, or delete the VM. Changing it to `delete` asks first; add `--force` in scripts.
- `resize --disk` grows the disk online; it never shrinks. Storage above the size included with the
  plan is billed per GB. Grow the partition inside the guest afterwards.

## SSH Keys And Security Groups

```bash
e2ectl tir vm ssh-key attach <id> --ssh-key-id <id>
e2ectl tir vm ssh-key detach <id> --ssh-key-id <id>
e2ectl tir vm security-group list <id>
e2ectl tir vm security-group attach <id> --security-group-id <id>
e2ectl tir vm security-group detach <id> --security-group-id <id>
```

- SSH keys can change while the VM is running, stopped or terminating, and the VM needs at
  least one security group first.
- Keep at least one security group while SSH is enabled.
- Attach takes at most five security groups in one call; run it again for more. Detach asks first. A group already on the
  VM is skipped before the call and left out of `done_ids`, so re-attaching it is a no-op.
- After an SSH-key change, the VM's keys are read again. If a key that was there before and
  was not asked to be removed is gone, the command exits 1 with `TIR_SSH_KEY_DROPPED` and
  names the key ids. Key text is never printed.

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
- `vpc delete` refuses a VPC that still has attached resources. It asks you to type the VPC name,
  as the console does; any other answer cancels.
- A VM can join a VPC at boot with `--vpc-id` on any plan. Attaching a VPC to a running VM
  restarts it and asks first. Detaching returns the VM to the project's private network and
  always asks.
- If a VPC attach or detach `--wait` runs out, the VM is still changing its VPC. Check
  `e2ectl tir vm get <id>` for the VPC status.

## Public IPs

A VM gets a floating public IP unless you use a reserved IP.

```bash
e2ectl tir vm reserved-ip attach <id> --reserved-ip-id <id>
e2ectl tir vm reserved-ip detach <id> --reserved-ip-id <id> --force
e2ectl tir vm public-ip detach <id> --force
e2ectl tir vm delete <id> --reserve-public-ip --force --wait
```

- Attaching a reserved IP does not ask. Detaching one, and releasing the floating IP, ask.
- A detached reserved IP stays reserved and billed until you delete it. The only IP of a VM cannot be
  detached while a security group is attached; attach another IP or a VPC first.
- To keep the address a VM already has, use `e2ectl tir reserved-ip reserve --vm-id <id>`.
  See [TIR access](./tir-access.md).
- `delete --reserve-public-ip` keeps the VM's public IP as a reserved IP. That charges one month now
  and is billed monthly until you release it. If the delete fails, check `tir reserved-ip list`: the IP
  can already be reserved. Detach it before you release it.
- `vm get` also shows the Egress IP: the address outbound traffic leaves from, which you can
  allow-list in another service.

## Attach Storage, Alerts And Startup Scripts

```bash
e2ectl tir vm dataset list <id>
e2ectl tir vm dataset attach <id> --dataset-id 65
e2ectl tir vm dataset detach <id> --dataset-id 65 --force
e2ectl tir vm sfs list <id>
e2ectl tir vm sfs attach <id> --sfs-id 9:/mnt/sfs
e2ectl tir vm sfs detach <id> --sfs-id 9 --force
e2ectl tir vm pfs list <id>
e2ectl tir vm pfs attach <id> --pfs-id 5:/mnt/pfs
e2ectl tir vm pfs detach <id> --pfs-id 5 --force
e2ectl tir vm alert list <id>
e2ectl tir vm alert attach <id> --alert-id 14    # a VM alert: tir alert list --resource-type vm
e2ectl tir vm alert detach <id> --alert-id 14 --force
e2ectl tir vm startup-script attach <id> --startup-script-id 61
e2ectl tir vm startup-script detach <id> --startup-script-id 61 --force
```

- Each `list` shows what is attached now, with the ids `detach` takes. A dataset row has a
  `mount_path`, or a `disk_serial` when it is a Block disk.
- A Block disk dataset attaches as a raw disk without a restart. Find it inside the VM by its
  serial, `tirds-<id>`. Attaching and detaching a Block dataset never prints the restart
  warning.
- An object storage (EOS) dataset mounts at a fixed path. Attaching or detaching one on a
  running VM restarts the VM and asks first.
- SFS and PFS mount paths are absolute. The default is `/mnt/sfs` and `/mnt/pfs`; pass
  `<id>:<path>` to choose another. Mounting or unmounting on a running VM asks and restarts
  it. PFS is offered in Delhi only.
- An SFS or PFS attach returns a `mounts` list of `{"id","path"}`; a detach returns no mount
  path, because the path is not needed to unmount.
- Alerts attach only to a running VM. Detaching asks.
- Startup scripts come from `e2ectl tir startup-script list`. A script attached to a running VM
  runs at its next start or restart; `e2ectl tir vm get <id>` lists the attached scripts.
  Detaching asks. Use a script id from `e2ectl tir startup-script list` in this project; an id
  from elsewhere is not attached, and the command says so.

## Delete

```bash
e2ectl tir vm delete <id> --wait
```

Delete removes the VM and its disk. It asks you to type the VM name, as the console does (any
other answer cancels), and the disk cannot be recovered. Billing
closes when the delete starts. The VM's snapshots are kept and still billed; delete them with
`e2ectl tir vm snapshot delete <snapshot-id>`. `--wait` returns when the VM is gone. To keep the public
address, add `--reserve-public-ip`. If the VM is already being deleted, the command notes that
on stderr and exits 0; that second delete does not keep the IP. If `--wait` runs out, the VM is still being deleted; billing stopped
when the delete began. Check `e2ectl tir vm get <id>`.

## JSON For Scripts

With `--json`, each command prints exactly one JSON document on stdout:

- `{"action":"list","items":[...]}` and `{"action":"get","item":{...}}`
- `{"action":"create","items":[...],"waited":true}` plus `warnings` and `billing` when present
- `{"action":"start","vm_id":4102,"changed":true,"waited":true,"item":{...}}` for start, stop,
  restart, relaunch, upgrade, update and resize
- `{"action":"delete","vm_id":4102,"cancelled":false,"waited":true,"reserved_public_ip":null}`
- `{"action":"vpc-attach","vm_id":4102,"vpc_ids":[12],"done_ids":[12],"private_ip":null,
"status":"attached"}` for VPC attachments
- `{"action":"sfs-attach","vm_id":4102,"sfs_ids":[9],"done_ids":[9],"cancelled":false,
"mounts":[{"id":9,"path":"/mnt/sfs"}]}` for SFS and PFS; a detach has no `mounts`
- `{"action":"dataset-attach","vm_id":4102,"dataset_ids":[65],"done_ids":[65],
"cancelled":false}` for datasets, with `warnings` when a restart is implied; alerts use
  `alert_ids`, and an alert attach has no `cancelled`
- `{"action":"startup-script-detach","vm_id":4102,"startup_script_ids":[61],"done_ids":[61],
"cancelled":false}` for startup scripts; an attach has no `cancelled`

A VM item has the same shape as a container item. The keys that matter to scripts are `id`, `name`,
`status`, `ssh.command`, `public_ip`, `private_ip`, `vpc`, `progress`, `plan`, `image`,
`committed`, `reserved_ips`, `vpc_ips`, `ssh_keys`, `startup_scripts`, `actions_locked`,
`internet_blocked`, `recovery_mode`, `launch_flow` and `local_storage_gb`. `ssh.command` is
`null` until the VM is running and has an address; `progress` carries `stage`, `message`,
`percent`, `reason` and `can_relaunch`; `vpc` is `null` when the VM is on none of your VPCs.

`status` values are the platform's words in lower case with underscores, such as `ready`,
`waiting`, `queuing`, `terminating` and `error`. Deleting is shown as `progress.stage`
`deleting`. Wait on `status` (`ready`, `stopped`), never on `progress.percent`;
`progress` describes the last launch or stop stage and may lag. `terminating` means a stop
or a delete is in progress; `progress.stage` is `deleting` for a delete. `waited` is `true`
only when the command ran with `--wait`. `delete` returns the id only; confirm with `list`
or `get`. A batch that launches nothing exits 1 with
`TIR_VM_PARTIAL_CREATE` and `done_ids:[]`; a batch that launches some exits 1 with the ids
that were created in `done_ids`. `cancelled` is `false` in JSON because JSON never prompts; a
command that needs confirmation exits 2 and asks for `--force`.

## Errors And What To Do

| Message                                                     | What to do                                               |
| ----------------------------------------------------------- | -------------------------------------------------------- |
| `A VM needs an SSH key`                                     | Add a key, then pass `--ssh-key-id <id>`.                |
| `Plan <id> is not an hourly VM plan`                        | Pick a plan id from `vm plan list`.                      |
| `Image version <id> is not a VM image`                      | Pick a version from `vm image list`.                     |
| `VM <id> must be stopped to change its plan`                | Run `vm stop <id> --wait`, then upgrade.                 |
| `VM <id> is stopped` on restart                             | Start it first.                                          |
| `A VM on a committed plan cannot be stopped or started`     | Wait for the term to end, or set the end-of-term action. |
| `Actions on VM <id> are locked by E2E Networks`             | Contact E2E support.                                     |
| `VM <id> is in recovery mode`                               | Contact support to turn it off.                          |
| `This command needs confirmation`                           | Add `--force`.                                           |
| `VM <id> still exists and is billed` from a create `--wait` | Check `vm get <id>`; delete it if you do not need it.    |
| `VM <id> is still being deleted` from `--wait`              | Billing stopped at the delete; check `vm get <id>`.      |
| `TIR_VM_PARTIAL_CREATE`                                     | Check `done_ids`; `vm list` shows what launched.         |
| `TIR_RESERVED_IP_NOT_ATTACHED`                              | Check the reserved IPs in `vm get <id>`.                 |
| `TIR_VM_LAST_IP`                                            | Attach another reserved IP or a VPC first.               |
| `TIR_SSH_KEY_DROPPED`                                       | Re-attach the named key ids to restore access.           |
| `Your TIR role or policy does not allow this`               | Ask a project Owner or Admin for access.                 |

## Related Guides

- [TIR](./tir.md)
- [TIR containers](./tir-containers.md)
- [TIR access](./tir-access.md): SSH keys, security groups, reserved IPs, VPC IPs, startup scripts
- [TIR storage](./tir-storage.md): datasets, SFS and PFS
- [TIR alerts](./tir-alerts.md)
- [TIR VM snapshots](./tir-vm-snapshots.md)
