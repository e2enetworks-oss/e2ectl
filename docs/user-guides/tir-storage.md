# TIR Storage

## What This Command Group Does

Three kinds of TIR storage, each in the current TIR project and location:

- `e2ectl tir dataset`: object storage (`--type eos`, a new bucket) or a disk (`--type disk`), and
  the files in object storage (`tir dataset object`).
- `e2ectl tir sfs`: a shared file system that containers, VMs and training clusters mount.
- `e2ectl tir pfs`: a parallel file system for heavy I/O, offered in Delhi only.

## Before You Start

- Choose the TIR account, project and location once with `e2ectl tir configure`, or pass
  `--account-id`, `--project-id` and `--location` on each command.
- To upload to object storage, install an S3 tool such as
  [MinIO Client](https://min.io/docs/minio/linux/reference/minio-mc.html) (`mc`).

## Which Storage Do I Need?

| Storage                    | Sizes               | Who can mount it                                    | Where                                       |
| -------------------------- | ------------------- | --------------------------------------------------- | ------------------------------------------- |
| Dataset, object storage    | grows as you upload | containers, VMs (after create), training clusters   | Delhi, Chennai, Chennai3                    |
| Dataset, disk (filesystem) | 10 GB and up        | one container at a time                             | Delhi, Chennai, Chennai3                    |
| Dataset, disk (block)      | 10 GB and up        | one VM at a time, as a raw disk                     | Delhi, Chennai, Chennai3 (which has no VMs) |
| SFS                        | 250 GB and up       | containers, VMs and training clusters, many at once | Delhi, Chennai, Chennai3                    |
| PFS                        | 1000 GB and up      | containers, VMs and training clusters               | Delhi only                                  |

A training cluster needs at least one of them. SFS is ready at once; PFS and datasets take a
moment to set up, so their `create` takes `--wait`.

Object storage encryption (`--encryption sse-kms` or `sse-c`) is offered in Delhi only.

## Common Tasks

### Create Object Storage And Upload Data

```bash
e2ectl tir dataset create --name imagenet-sub --type eos --wait
e2ectl tir dataset object upload <dataset-id> --file ./train.csv --folder data/
e2ectl tir dataset object list <dataset-id> --prefix data/
```

For object storage, `--name` is also the bucket name. Bucket names are shared by every E2E Object
Storage customer, so `create` checks the name first and stops if someone already has it. Names
are 3 to 50 lowercase letters, digits and dashes, starting and ending with a letter or digit.

`object upload` sends one file of up to 5 GB, under `--folder` (default: the top of the bucket).
A file with the same name is replaced. Uploaded data is billed at the Object Storage rate.

For bigger files or whole folders, use `mc` or another S3 tool. `dataset credential get` is the
only command that prints the access key and secret key. It also prints the `mc` commands to upload:

```bash
mc alias set dataset-<dataset-id> <endpoint>
mc cp -r ./data dataset-<dataset-id>/<bucket>
```

`mc alias set` asks for the access key and secret key, so they stay out of your shell history.

`dataset list` and `dataset get` never show keys, in a table or in `--json`. Do not paste
`credential get` output into issues or chats.

### Work With Files In Object Storage

```bash
e2ectl tir dataset object list <dataset-id>
e2ectl tir dataset object list <dataset-id> --prefix data/
e2ectl tir dataset object download <dataset-id> --object-name data/train.csv --destination ./train.csv
e2ectl tir dataset object delete <dataset-id> --object-name data/train.csv
e2ectl tir dataset empty <dataset-id>
```

`object list` shows the top of the bucket, or one folder with `--prefix`. A folder's name ends in
`/`. Names are full keys, such as `data/train.csv`; `download` and `delete` take them as
`--object-name`.

`object download` saves the file's latest version under its own name in the current folder, or at
`--destination` (a file, or a folder to save it in). It never replaces a local file unless you pass
`--force`, and it writes to a temporary file first, so a failed download leaves nothing behind.

`object delete` deletes one file; a folder name does not take the files in it. It checks that the
name is in the bucket before and after the delete, so a wrong name fails with `TIR_NOT_FOUND`
instead of reporting success.

`dataset empty` deletes every object and every older version in the bucket; the bucket stays. It
is refused while a container, VM, endpoint or training cluster uses the dataset, and only an `ok`
dataset can be emptied. Emptying runs in the background, so a large bucket takes a while; `object
list` shows what is left. `empty` asks you to type the dataset name, as the console does; any other
answer cancels. `object delete` asks first. Pass `--force` in scripts and with `--json`.

On a terminal, uploads and downloads show progress on stderr. The commands never print the
temporary links they use.

### Create A Disk

```bash
e2ectl tir dataset create --name scratch --type disk --size 100
e2ectl tir dataset create --name vmdisk --type disk --size 100 --volume-mode block
```

Disks are `filesystem` by default, for containers, mounted at `/datasets/<name>`. A `block` disk is
a raw disk for a VM and cannot be encrypted. The mode cannot change later. Disks are not
encrypted unless you pass `--encryption sse-kms` (filesystem disks only).

### Create An SFS Or PFS

```bash
e2ectl tir sfs create --name shared --size 500
e2ectl tir pfs create --name scratch --size 2000 --wait
```

SFS names are up to 30 lowercase letters, digits and dashes, starting with a letter. PFS names
follow the same rule, up to 50 characters. Every `tir pfs` command outside Delhi stops with
`PFS is offered in Delhi only. Use --location Delhi.`

### Grow Storage

```bash
e2ectl tir dataset resize <dataset-id> --size 200
e2ectl tir sfs resize <sfs-id> --size 1000
e2ectl tir pfs resize <pfs-id> --size 3000 --wait
```

Storage only grows, and stays online. Asking for the current size changes nothing and says so.
Only disk datasets can grow. A block disk on a VM shows its new size only after you detach it and
attach it again; unmount it inside the VM first. `pfs resize --wait` also checks that the new size
applied, because the PFS service reports ok even when a resize failed.

### Delete Safely

```bash
e2ectl tir dataset delete <dataset-id>
e2ectl tir sfs delete <sfs-id>
e2ectl tir pfs delete <pfs-id>
```

Each delete asks you to type the dataset, SFS or PFS name, as the console does; any other answer
cancels. Pass `--force` in scripts and with `--json`. Deleting an object storage dataset deletes its
bucket and every object in it. Deleting a disk, SFS or PFS deletes its data. Storage that is still
mounted cannot be deleted: the error names what mounts it. Right after a container that mounted it
is deleted, the first delete can fail; retry after a few seconds. Names of deleted datasets cannot be
reused in the same project.

## Waiting

`dataset create`, `pfs create` and `pfs resize` take `--wait` and `--wait-timeout` (`30s`, `10m`,
`1h30m`). Defaults: 10 minutes for datasets, 30 minutes for PFS. Progress goes to stderr, so
stdout stays one JSON document under `--json`. If time runs out the command exits 1 with
`TIR_WAIT_TIMEOUT`; the storage still exists and is billed.

Once a create or resize has gone through, a failure after it (the wait running out, the storage
ending in `error`, or reads of it failing) never exits 5 and prints nothing on stdout. The command
exits 1, and the error carries the id: `done_ids: [<id>]` under `--json`, `Done: <id>` under
Details otherwise. Check that id with `get` before running `create` again. The same holds for the
read that follows `dataset resize` and `pfs resize`.

## JSON

A dataset item:

```json
{
  "bucket": "imagenet-sub",
  "created_at": "2026-11-02T10:00:00Z",
  "encryption": "none",
  "endpoint": "https://<eos-endpoint>",
  "id": 31,
  "mount_path": "/datasets/imagenet-sub",
  "mounted": false,
  "name": "imagenet-sub",
  "size_gb": null,
  "status": "ok",
  "type": "eos",
  "volume_mode": null
}
```

`mounted` (the `On container` column) is `true` when a container or VM mounts it; training clusters
and endpoints do not count. It is `null` on `get`, where the API does not say. An SFS item has `id`, `name`,
`size_gb`, `location` and `created_at`; a PFS item adds `status` and `progress` (0 to 100).
Statuses are the API's own, lower-cased: `pending`, `ok`, `error`, `done` for datasets and
`pending`, `initializing`, `ok`, `upgrading`, `error` for PFS.

File commands return `{"action": "object-list", "dataset_id": 31, "items": [{"name": "data/",
"is_dir": true, "size": 0, "last_modified": null}, ...]}`, `{"action": "object-upload",
"dataset_id": 31, "object_name": "data/train.csv", "size_bytes": 8}`, `{"action":
"object-download", ..., "path": "/home/me/train.csv", "size_bytes": 8}` and `{"action":
"object-delete", ..., "cancelled": false, "waited": false}`. `empty` returns `{"action": "empty",
"dataset_id": 31, "cancelled": false, "waited": false}`.

Creates return `{"action": "create", "items": [...], "waited": ...}`; resizes return
`{"action": "resize", "<noun>_id": ..., "changed": ..., "waited": ..., "item": {...}}`; deletes
return `{"action": "delete", "<noun>_id": ..., "cancelled": ..., "waited": false}`.

## Errors And What To Do

| Code                                                     | What to do                                                                                                                                                                     |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `TIR_DATASET_NAME_TAKEN`                                 | Choose another `--name`. Bucket names are shared by everyone.                                                                                                                  |
| `TIR_SFS_NAME_TAKEN`, `TIR_PFS_NAME_TAKEN`               | Choose another `--name`.                                                                                                                                                       |
| `TIR_DATASET_IN_USE`, `TIR_SFS_IN_USE`, `TIR_PFS_IN_USE` | Detach or unmount it from what the message names, then delete or empty it.                                                                                                     |
| `TIR_DATASET_BUSY`                                       | A container or VM that mounted it was deleted or detached moments ago; wait a few seconds and retry.                                                                           |
| `TIR_PFS_PENDING`                                        | The PFS is still being created; wait, then delete.                                                                                                                             |
| `TIR_PFS_NOT_READY`                                      | Resize when the PFS status is `ok`.                                                                                                                                            |
| `TIR_PFS_RESIZE_NOT_APPLIED`                             | The PFS kept its old size. Contact support.                                                                                                                                    |
| `TIR_PFS_SERVICE_FAILED`                                 | Check `tir pfs list` before trying again.                                                                                                                                      |
| `TIR_WRITE_UNCERTAIN`                                    | The change may have gone through. Check `list`, `get` or `object list` before retrying.                                                                                        |
| `TIR_INSUFFICIENT_CREDIT`                                | Add credits in the console.                                                                                                                                                    |
| `TIR_NOT_FOUND`                                          | Check the id with `list` in the same project and location. A PFS id given to `tir dataset` also gives this; use `tir pfs`. For a file, check its full name with `object list`. |
| `TIR_DATASET_FAILED`, `TIR_PFS_FAILED`                   | It ended in `error` and still exists. Delete it and try again, or contact support.                                                                                             |
| `TIR_DATASET_NO_KEY`                                     | A disk dataset has no upload key. Copy data in from a container that mounts it.                                                                                                |
| `TIR_DATASET_KEY_UNREADABLE`                             | Check `tir dataset get <id>`: a pending dataset has no key yet. If it is `ok`, contact support.                                                                                |
| `TIR_DATASET_NOT_DISK`                                   | Only disk datasets can be resized.                                                                                                                                             |
| `TIR_DATASET_NOT_EOS`                                    | A disk dataset has no objects. Copy files from a container that mounts it.                                                                                                     |
| `TIR_DATASET_NOT_READY`                                  | Empty the dataset when its status is `ok`.                                                                                                                                     |
| `TIR_FILE_TOO_LARGE`                                     | Upload files over 5 GB with `mc` or another S3 tool, using `dataset credential get`.                                                                                           |
| `TIR_FILE_EXISTS`                                        | The local file exists. Pass `--force` to replace it, or another `--destination`.                                                                                               |
| `TIR_TRANSFER_FAILED`                                    | Object Storage refused the transfer. Run the command again; it gets a fresh link.                                                                                              |
| `TIR_OBJECT_NOT_DELETED`                                 | The object is still listed after the delete. Check with `object list`; if it stays, contact support.                                                                           |
| `TIR_WAIT_TIMEOUT`                                       | The storage still exists and is billed. Check it with `get`.                                                                                                                   |
| `WAIT_CHECK_FAILED`                                      | Reading its status kept failing. It may exist and be billed; check it with `get`.                                                                                              |

## Related Guides

- [TIR](./tir.md)
- [TIR registry](./tir-registry.md)
