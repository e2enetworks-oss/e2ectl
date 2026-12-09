# TIR VM Snapshots

## What This Command Group Does

`e2ectl tir vm snapshot` manages snapshots of TIR VMs. A snapshot is a copy of one VM's disk at one
moment. It does not include datasets or shared file systems mounted on the VM. Take one before a
risky change, roll the VM back to it, or launch a new VM from it.

A snapshot outlives its VM: after the VM is deleted, its snapshots are still listed, can still be
deleted, and can still launch a new VM.

Taking a snapshot charges nothing up front. A ready snapshot is billed for the storage it keeps, at
the same block-storage rate as the VM disk, until you delete it, also after its VM is deleted.

## Before You Start

- Set the TIR context once with `e2ectl tir account list`, `e2ectl tir project list` and
  `e2ectl tir configure`, or pass `--account-id`, `--project-id` and `--location` on each command.
- Find the VM with `e2ectl tir vm list`. A snapshot can be taken of a VM that is running or stopped,
  on a plan that supports snapshots (CPU and GPU VM plans).

## Take A Snapshot

```bash
e2ectl tir vm snapshot create <vm-id> --name pre-upgrade --wait
```

- `--name` is optional: letters, digits, `-` and `_`, up to 128, and not already used by another
  snapshot of the VM. Without it the snapshot is named after the date and time.
- `create` does not ask first.
- `--wait` waits until the snapshot is ready and prints each stage on stderr. Most snapshots are
  ready within seconds to a couple of minutes; the default `--wait-timeout` is 15m.

The status is `pending` (shown as In progress), `ready` or `failed`. A failed snapshot is not
billed; delete it with `e2ectl tir vm snapshot delete <snapshot-id>` and take it again.

## Find Snapshots

```bash
e2ectl tir vm snapshot list
e2ectl tir vm snapshot list --vm-id <vm-id> --status ready --type manual,scheduled
e2ectl tir vm snapshot list --name upgrade
```

- The list is the whole project, newest first. `--vm-id` keeps one VM's snapshots; `--name` keeps
  names containing the text, in any case.
- `--status` (`pending`, `ready`, `failed`) and `--type` (`manual`, `scheduled`) take a
  comma-separated list or a repeated flag.
- A snapshot of a deleted VM still shows its VM name, marked deleted.
- The Image column shows the image and its version id, such as `Ubuntu 22.04 (v98)`.
- Stored is what the snapshot really keeps and what it is billed for; `—` means not measured yet.

There is no `get`: use `list --json` with the filters.

## Restore A VM

```bash
e2ectl tir vm snapshot restore <snapshot-id>
e2ectl tir vm snapshot restore <snapshot-id> --force --wait
```

A restore replaces the VM's disk with the snapshot. Changes made since the snapshot was taken are
lost for good, and the VM is offline until the restore finishes. Then the VM runs again: restoring a
VM that was stopped starts it, so it is billed as running until you stop it again.

- The command always asks first; pass `--force` in scripts.
- The snapshot must be ready, its VM must still exist, and no other restore may be running on the
  VM.
- `--wait` follows the restore and prints its stages on stderr (default `--wait-timeout` 20m). The
  VM's own status goes through stopping, stopped and starting; it never reads restoring.
- A restore needs free capacity in the region, like a launch. If it fails, the VM may be offline:
  check it with `e2ectl tir vm get <vm-id>` and try again when the region has capacity.
- If the snapshot's data is only left as an object-storage copy, the restore runs from that copy and
  needs the VM stopped first: `e2ectl tir vm stop <vm-id> --wait`.

## Rename And Delete

```bash
e2ectl tir vm snapshot update <snapshot-id> --name before-db-migration
e2ectl tir vm snapshot delete <snapshot-id>
```

- `update` changes the name only: letters, digits, `-` and `_`, up to 255. Names are labels; two
  snapshots can end up with the same name. A snapshot of a deleted VM cannot be renamed.
- `delete` always asks first (`--force` skips it) and cannot be undone. Snapshots share data with
  the VM's disk, so deleting one may free less space than its size suggests. Deleting stops its
  storage billing, and works after the VM is deleted.
- If an Auto Scaling Group was created from the snapshot, `delete` says so: the group cannot be
  relaunched without it. Under `--json` the same sentence is in `warnings`. The snapshot is still
  deleted.

## Schedule Automatic Snapshots

```bash
e2ectl tir vm snapshot schedule get <vm-id>
e2ectl tir vm snapshot schedule update <vm-id> --cron '0 2 * * *' --retention 7
e2ectl tir vm snapshot schedule update <vm-id> --retention 14   # once the schedule is on
e2ectl tir vm snapshot schedule update <vm-id> --disable
```

- `--cron` is five fields (minute, hour, day, month, weekday) read in IST, India time:
  `0 2 * * *` is daily at 02:00 IST, `0 */6 * * *` every 6 hours, `0 2 * * 0` Sundays at 02:00.
  The JSON says `"timezone": "IST"`; `last_run_at` and `next_run_at` are UTC.
- `--retention` is how many scheduled snapshots to keep, 1 to 60. Each run deletes the oldest
  scheduled snapshots beyond it; manual snapshots are never deleted by the schedule.
- A flag you leave out keeps its current value: `--cron` alone keeps the current retention, and
  `--retention` alone keeps the current cron. Turning the schedule on needs `--cron`.
- Lowering the retention below the number of scheduled snapshots kept asks first, because the next
  run deletes the oldest ones; `--force` skips it.
- `--disable` turns the schedule off and keeps every snapshot already taken.
- A schedule is best effort: a run is skipped while the VM is in recovery mode.

## Launch A VM From A Snapshot

```bash
e2ectl tir vm create --name web-2 --snapshot-id <snapshot-id> --plan-id <plan-id> \
  --ssh-key-id <ssh-key-id> --wait
```

The new VM's disk is cloned from the snapshot. The image version comes from the snapshot, so
`--image-version-id` is optional; if you give it, it must match. `--disk` defaults to the plan's
disk or the snapshot's size, whichever is larger, and cannot be smaller than the snapshot. The
source VM may be deleted. Give `--ssh-key-id` to log in; keys are not copied from the source VM.
The new VM is billed like any VM. To see the plans that fit, read the image version id from the
Image column of `list` and run `e2ectl tir vm plan list --image-version-id <image-version-id>`.

## Snapshots After The VM Is Gone

`e2ectl tir vm delete` keeps the VM's snapshots, and they are still billed. They stay in
`e2ectl tir vm snapshot list` with `vm_deleted: true`; delete them when you no longer need them.
Unlike `e2ectl myaccount node snapshot list <node-id>`, a TIR snapshot is listed and deleted by its
own id, because it outlives its VM.

## JSON For Scripts

- `--json` prints one document on stdout; progress and notes go to stderr.
- `list` gives `items`, plus `vm_id` with `--vm-id`. `create` gives `items` and `waited`. `update`
  gives `item` and `changed`. `delete` gives `message`, `cancelled` and `waited`, and `warnings`
  when an Auto Scaling Group was created from the snapshot. `restore` gives `restore_id` and, with
  `--wait`, the final restore as `item` (`null` without it). `schedule get` and `schedule update`
  give the schedule as `item`.
- A snapshot carries `status` and `ready` (both must say ready to restore or launch), `vm_id`,
  `vm_name`, `vm_deleted`, `snapshot_type`, `disk_size_gb`, `size_bytes`, `stored_bytes` (`null`
  until measured), `image` with its `version_id`, `launched_vms` (the VMs launched from it, in
  `list`) and `progress`.
- A write that went through before a later step failed exits 1 with `done_ids` and prints no result.

## Errors And What To Do

- `TIR_VM_SNAPSHOT_PLAN_UNSUPPORTED`: the VM's plan does not support snapshots.
- `TIR_VM_SNAPSHOT_VM_STATE`: the VM is not running or stopped. Wait, then try again.
- `TIR_VM_RECOVERY_MODE`: the VM is in recovery mode. Contact support to turn it off.
- `TIR_VM_SNAPSHOT_NAME_TAKEN`: another snapshot of the VM has that name.
- `TIR_VM_SNAPSHOT_NOT_READY`: the snapshot is not ready yet. Wait, or choose a ready one.
- `TIR_VM_SNAPSHOT_VM_GONE`: the snapshot's VM was deleted. Launch a VM from it or delete it.
- `TIR_VM_SNAPSHOT_RESTORE_IN_PROGRESS`: a restore is already running on the VM.
- `TIR_VM_SNAPSHOT_VM_NOT_STOPPED`: the restore runs from the object-storage copy; stop the VM
  first.
- `TIR_VM_SNAPSHOT_BUSY`: a copy of the snapshot is still being written to object storage. Wait,
  then try again.
- `TIR_VM_SNAPSHOT_RESTORE_FAILED`: the restore failed. The VM may be offline; check it with
  `e2ectl tir vm get <vm-id>`.
- `TIR_VM_SNAPSHOT_FAILED`: the snapshot failed. Delete it and take it again.
- `TIR_VM_SNAPSHOT_UNAVAILABLE`: snapshots are not available for this VM's storage. Contact E2E
  support.
- `TIR_VM_SNAPSHOT_SCHEDULE_UNAVAILABLE`: the schedule could not be saved and nothing changed. Try
  again in a moment.
- `TIR_VM_SNAPSHOT_NO_IMAGE`: the snapshot's image is no longer available, so it cannot launch a VM.
- `TIR_WAIT_TIMEOUT`: `--wait` ran out. The snapshot or restore may still finish; check `list` or
  `e2ectl tir vm get <vm-id>`.
- `TIR_WRITE_UNCERTAIN`: the change may have gone through. Check `list` before running it again.

## Related Guides

- [TIR](./tir.md)
- [TIR VMs](./tir-vm.md)
- [TIR Auto Scaling Groups](./tir-autoscale-group.md)
