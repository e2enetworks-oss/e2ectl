# TIR Containers

## What This Command Group Does

`e2ectl container` runs TIR containers: containers on a CPU or GPU plan, started from an image,
with a persistent workspace at `/home/jovyan`. Everything outside the workspace and your mounts
is reset when the container restarts. The console calls them Containers.

`instance` is now `container`; the old form prints a hint naming the new command and exits 2.

Every command works in the TIR project and location chosen with `e2ectl configure` (see
[TIR](./tir.md)), or the one given with `--account-id`, `--project-id` and `--location`.

## Before You Start

- Run `e2ectl configure`.
- Every image, JupyterLab ones included, accepts `--ssh-key-id`.
- To use SSH you need a TIR SSH key; TIR keeps its own keys, separate from MyAccount's:
  `e2ectl ssh-key create --name laptop --public-key-file ~/.ssh/id_ed25519.pub`. See
  [TIR access](./tir-access.md).
- With `--ssh-key-id`, create uses the project's SSH security group (port 22) unless you pass
  `--security-group-id`.

An image that needs SSH (such as a base OS image) refuses a create without a key:

```text
Error: This image needs SSH. Pass --ssh-key-id <id>.

Next step: Add a key first with `e2ectl ssh-key create --name <name> --public-key-file <path>` if `e2ectl ssh-key list` is empty.
```

## Common Tasks

### Choose An Image And A Plan

```bash
e2ectl container image list
e2ectl container plan list --image-version-id <version-id>
```

- `container image list` shows one row per pre-built image version, and whether it runs on CPU
  and GPU plans. The version id is what `--image-version-id` takes.
- `container plan list` shows CPU, GPU and spot plans with the hourly plan id, the hourly price and
  whether there is capacity now (`available`). Committed plan ids and prices are in `--json`
  under `committed`. Registry and public images take no version: run `plan list` without the
  flag.
- Plan ids are per product and location; a `sku_id` is the same everywhere. Take plan ids from this
  location's `container plan list`.

### Create A Container

```bash
e2ectl container create --name train-1 --image-version-id <image-version-id> --plan-id <plan-id> \
  --ssh-key-id 77 --wait
```

- One image source: `--image-version-id`, a private image with `--registry-id <id>
--registry-image <repo:tag|repo@sha256:digest>` (add `--jupyterlab` when it runs JupyterLab; the
  CLI resolves a tag or digest to the image's full `<host>/<namespace>/<repo>@sha256:...`
  reference in that registry), or `--public-image <name>:<tag>`.
- Workspace: 200 GB is included with whole-GPU plans and 30 GB with other plans; that is also the
  default `--disk`. More is billed per GB. Up to 15000 GB, or your account's limit if it is lower.
  `get` shows the workspace as `Size` (what you asked for) and `Free up to` (the size up to which
  the disk is not billed); a `--disk` at or below the free size costs nothing extra.
- The plan is billed while the container runs. Workspace above the free size is billed until you delete the container.
- `--encrypt-disk` and `--add-on gradio|tensorboard` work with pre-built images only.
- `--reserved-ip-id` (an available reserved IP), `--startup-script-id` (repeatable),
  `--dataset-id` (repeatable; mounted at `/datasets/<name>`; not Block datasets),
  `--sfs-id <id>[:<path>]` (default `/mnt/sfs`) and `--pfs-id <id>[:<path>]` (default `/mnt/pfs`,
  Delhi only, `--pfs-read-only`). Mount paths are absolute, like `/mnt/data`, and cannot be
  `/datasets` or below it, `/mnt/local` or `/home/jovyan`.
- `--wait` returns when the container is running (status `ready`); SSH may take another minute.
  It checks every 10 seconds for up to 20 minutes; change that with `--wait-timeout 30m`.
  Progress goes to stderr, so stdout holds only the result.

On a private cluster your project holds nodes of, give the cluster and the resources in place of
a plan; its plan covers the compute, so only workspace beyond the free size is billed (see the
[private cluster guide](./tir-private-cluster.md#run-containers-vms-and-endpoints-on-it)):

```bash
e2ectl container create --name train-2 --image-version-id <image-version-id> \
  --private-cluster-id 31 --cpu 16 --memory 64 --gpu 1
```

If `--wait` runs out, the container still exists and is billed. Check it with
`e2ectl container get <id>`; `e2ectl container event list <id>` says why it is still
waiting (no capacity, a slow image pull, a crash loop).

### Connect

`e2ectl container get <id>` shows the app URL (JupyterLab and others; open it in a browser while you
are signed in to TIR) and the SSH command, such as `ssh root@203.0.113.10`, once the container is
running. "Permission denied (publickey)" means the key you connect with is not one of the keys
the container was given.

### Start, Stop, Restart

```bash
e2ectl container stop 4821 --wait
e2ectl container start 4821 --wait
e2ectl container restart 4821 --wait
```

- `restart --wait` can return a moment before SSH is ready; retry the first SSH connection if it is
  refused.
- The plan is billed while the container runs. Workspace above the free size is billed until you delete the container.
- Containers with local NVMe storage at `/mnt/local` lose its contents on stop; `stop` asks first
  on those containers only.
- Starting a running container, or stopping a stopped one, changes nothing and exits 0.
- Committed containers cannot be stopped or started.
- A spot container can be reclaimed; it then cannot start on a spot plan again. Move it to a CPU
  or GPU plan with `upgrade`.
- The floating public IP can change after a stop.

### Change Things

`update` changes one thing per run:

```bash
e2ectl container update 4821 --name train-2
e2ectl container update 4821 --image-version-id <image-version-id>       # restarts a running container; asks first
e2ectl container update 4821 --add-on gradio --add-on tensorboard
e2ectl container update 4821 --add-on none
e2ectl container resize 4821 --disk 500                   # live; never shrinks
e2ectl container stop 4821 --wait
e2ectl container upgrade 4821 --plan-id <plan-id> --wait       # asks first; it starts on the new plan
```

- A new image must run on the current plan; change the plan first with `upgrade` if not.
- `upgrade` needs a stopped hourly container. Moving from a whole-GPU plan to a CPU plan makes more
  of the workspace billable, and the question says how much.
- Add-ons are not offered on images that need SSH.

### Committed Billing

```bash
e2ectl container plan list --image-version-id <image-version-id> --json       # committed[].plan_id
e2ectl container update 4821 --billing-type committed --committed-plan-id <committed-plan-id>
e2ectl container update 4821 --post-commit-behavior delete
```

- Converting charges the term up front and is not refunded, so the CLI asks first and names the
  amount: `This charges <amount> INR for <days> days now and is not refunded. At the end of the term it renews and charges again. Continue?`. `--force`
  skips the question; without a terminal (or with `--json`) the command stops and asks for
  `--force`.
- A stopped container is started when you convert it.
- `--post-commit-behavior` chooses what happens at the end of the term: `auto-renew` (default),
  `hourly`, or `delete` (the container is deleted at the end of the term). `update` asks before it
  changes to `delete`.
- `create` and `upgrade` take the same `--billing-type committed --committed-plan-id` pair.

### Save And Reuse Your Environment

```bash
e2ectl registry list
e2ectl container saved-image create 4821 --name torch-env --tag v1 --registry-id 301 --wait
e2ectl container saved-image list 4821
e2ectl container saved-image restore 4821 55 --wait
e2ectl container create --name train-2 --registry-id 301 --registry-image torch-env:v1 \
  --jupyterlab --plan-id <plan-id> --ssh-key-id 77 --wait
```

- `saved-image create` saves a running container into a registry of the project; the container
  stays up. The tag defaults to `latest`.
- `restore` works only on the container the image was saved from, and only once the image has
  succeeded; it restarts a running container. To use the image anywhere else, `create` or `update`
  with `--registry-id` and `--registry-image`.
- `container image list` is the catalogue you launch from; `saved-image` is what you save from a
  container (in MyAccount, `e2ectl myaccount node image create` does the same for a node).
- An image keeps system packages, not the workspace.
- Saved images are billed as registry storage and outlive the container; `saved-image delete`
  removes one from the registry too, but only after it has finished saving.

### Attach Keys, Storage, IPs, Scripts And Alerts

```bash
e2ectl container ssh-key attach 4821 --ssh-key-id 77
e2ectl container ssh-key detach 4821 --ssh-key-id 77          # or --all
e2ectl container security-group list 4821
e2ectl container security-group attach 4821 --security-group-id 11442
e2ectl container security-group detach 4821 --security-group-id 11442
e2ectl container reserved-ip attach 4821 --reserved-ip-id 77
e2ectl container reserved-ip detach 4821 --reserved-ip-id 77
e2ectl container public-ip detach 4821                        # the address is lost
e2ectl container vpc-ip attach 4821 --vpc-ip-id 812 --wait
e2ectl container vpc-ip detach 4821 --vpc-ip-id 812
e2ectl container dataset list 4821
e2ectl container dataset attach 4821 --dataset-id 88           # /datasets/<name>
e2ectl container dataset detach 4821 --dataset-id 88
e2ectl container sfs attach 4821 --sfs-id 62:/mnt/data
e2ectl container sfs detach 4821 --sfs-id 62
e2ectl container pfs attach 4821 --pfs-id 5:/mnt/pfs --pfs-read-only   # Delhi only
e2ectl container pfs detach 4821 --pfs-id 5
e2ectl container startup-script attach 4821 --startup-script-id 9
e2ectl container startup-script detach 4821 --startup-script-id 9
e2ectl container alert attach 4821 --alert-id 14               # needs a running container
e2ectl container alert detach 4821 --alert-id 14
```

- Attach and detach take repeatable `--<side>-id` flags, except `reserved-ip` and `vpc-ip`, which
  take one id per call; `list` shows what is mounted or attached.
- `ssh-key attach` and `ssh-key detach` re-read the container's keys after the change. If a key
  that was there before and was not asked to be removed is gone, the command exits 1 with
  `TIR_SSH_KEY_DROPPED`, names the missing key ids, and asks you to ask the key's owner to attach
  it again (the CLI can attach only your own keys). Key text is never printed.
- Every detach asks first; `--force` skips the question. Without a terminal, or with `--json`, the
  command exits 2 and asks for `--force`.
- A mount change (dataset, SFS or PFS) on a running container restarts it, so attach and detach ask
  and return `warnings: ["This restarts the container."]`; a stopped container does not ask on
  attach. Mount paths are absolute, default to `/mnt/sfs` and `/mnt/pfs`, and cannot repeat a path
  already used on the container. `sfs attach` and `pfs attach` return `mounts`, a list of
  `{id, path}`, even for one mount. `container get` does not list mounts; check them with
  `container dataset list <id>`, `container sfs list <id>` and `container pfs list <id>`.
- `reserved-ip attach` needs an available IP from this project and location; `reserved-ip detach`
  needs an IP the container already has. To keep the floating IP the container has now, run
  `e2ectl reserved-ip reserve --container-id 4821`.
- A VPC IP connects the container to one of your MyAccount VPCs; it is offered in Delhi and Chennai
  only. A container takes one; detach it
  before you attach another. Reserve
  it with `e2ectl vpc-ip create` (see [Reserve a VPC IP](./tir-access.md#reserve-a-vpc-ip)); it
  must be in this project and location. `e2ectl vpc-ip list` shows each one's id, address, VPC and what
  holds it; an attach with an unknown id exits 1 with `TIR_NOT_FOUND`.
  `vpc-ip attach` returns once the connection is scheduled, with
  `connection_status` (`connecting`, then `connected`); `--wait` waits until it is `connected` and
  exits 1 with `TIR_CONTAINER_VPC_IP_FAILED` if it fails. Running the same attach again only
  reports or waits. `vpc-ip detach` asks first; the IP stays reserved. `container get` lists the
  attached VPC IP under `vpc_ips`.
- `container get` shows the **egress IP**; allow-list it wherever outbound traffic must be allowed.
- `security-group attach` takes at most five ids in one call. If the call fails partway, the error
  lists `done_ids` (and `Done:` in human output) so you know what landed.
- A startup script attached to a running container runs after its next restart. Alerts need a running
  container, and `alert detach` finds the attachment id from `alert list` for you.

### Logs, Events And Metrics

```bash
e2ectl container log list 4821 --lines 200
e2ectl container event list 4821
e2ectl container metric list 4821 --interval 1h
```

Logs and metrics need a running container. Metric intervals: `5m`, `1h`, `1d`, `7d`, `30d`.

### Delete

```bash
e2ectl container delete 4821 --reserve-public-ip --force
```

Delete is permanent and always asks first: type the container name, as the console does; any other
answer cancels. The workspace cannot be recovered and committed time is not refunded.
`--reserve-public-ip` keeps the public IP as a reserved IP (the container needs one, and it counts
against your reserved-IP limit). That charges one month now and is billed monthly until you release
it. If the delete fails, check `e2ectl reserved-ip list`: the IP can already be reserved. Detach it before you
release it. Saved images,
datasets and file systems are kept.

### Locked Or Blocked Containers

A container locked by E2E refuses every change, stop and delete included, before anything is
sent (`TIR_LOCKED`). One blocked by an abuse flag can only be stopped (`TIR_BLOCKED`). Contact
support for either.

## Statuses

`status` in `--json` is the API's value in lower case with `_` for spaces: `ready`, `waiting`,
`terminating`, `stopped`, `queuing`, `pending`, `error`, `expired`, `saving_image`, and so on.
Tables show the console's words: Running for `ready`, Stopping for `terminating`.

## Examples

```bash
e2ectl --json container list
e2ectl --json container get 4821
e2ectl --json container create --name train-1 --image-version-id <image-version-id> --plan-id <plan-id> --wait
```

`container get --json` returns one container under `item`; `list` puts them under `items`, and
`create` returns `{"action": "create", "cancelled": false, "items": [<container>], "waited": true}`:

```json
{
  "actions_locked": false,
  "add_ons": [],
  "app_url": "https://notebooks.example.com/4821/lab",
  "committed": null,
  "created_at": "2026-12-04T09:35:18Z",
  "disk_free_gb": 200,
  "disk_size_gb": 200,
  "egress_ip": "198.51.100.7",
  "id": 4821,
  "image": {
    "app": "jupyter_labs",
    "name": "PyTorch",
    "registry_id": null,
    "type": "pre-built",
    "url": null,
    "version": "2.8",
    "version_id": 12
  },
  "internet_blocked": false,
  "local_storage_gb": 0,
  "location": "Delhi",
  "name": "train-1",
  "plan": {
    "billing_type": "hourly",
    "gpu": { "count": 1, "memory_gb": 32, "type": "V100" },
    "memory_gb": 120,
    "name": "GDC.V100-8.120GB",
    "plan_id": 1001,
    "series": "GPU",
    "spot": false,
    "vcpu": 8
  },
  "public_ip": "203.0.113.10",
  "reserved_ips": [],
  "ssh": {
    "command": "ssh root@203.0.113.10",
    "enabled": true,
    "host": "203.0.113.10",
    "user": "root"
  },
  "ssh_keys": [{ "id": 77, "label": "laptop" }],
  "startup_scripts": [],
  "status": "ready",
  "updated_at": "2026-12-04T09:37:01Z",
  "vpc_ips": []
}
```

`plan.series` is `CPU`, `GPU` or `SPOT_INSTANCE`, and the ids in this sample are examples.

A container item has the same shape as a VM item, so it also carries the
VM-only keys `launch_flow`, `private_ip`, `progress`, `recovery_mode` and `vpc`; for a
container they are usually `null` or `false`. Ignore these keys on a container.

State commands (`start`, `stop`, `restart`, `update`, `upgrade`, `resize`) return
`{action, container_id, changed, waited, item}`; `changed: false` means nothing needed doing.
Commands that can ask carry `cancelled`. Notes such as `"This restarts the container."` are in
`warnings` (and on stderr in human output).

If a wait or the read after a change fails once the change has gone through, the command exits 1
and the error carries `done_ids: [<container id>]`, so a script knows not to run the change again.

## Errors And What To Do

| Message                                                   | What to do                                                                |
| --------------------------------------------------------- | ------------------------------------------------------------------------- |
| `Container <id> was not found in project <p> (<loc>).`    | Check the id with `e2ectl container list`, and the project or location.   |
| `<id> is a TIR virtual machine, not a container.`         | Use the VM commands.                                                      |
| `Actions on container <id> are locked by E2E Networks.`   | Contact E2E support.                                                      |
| `Container <id> is blocked by an abuse flag.`             | Only stop works. Contact E2E support.                                     |
| `This image needs SSH. Pass --ssh-key-id <id>.`           | Add a TIR SSH key and pass its id.                                        |
| `Plan <id> is not offered for image version <v> here.`    | Pick an hourly plan id from `container plan list --image-version-id <v>`. |
| `A container or VM named <n> already exists ...`          | Pick another `--name`.                                                    |
| `Container <id> must be stopped to change its plan.`      | `container stop <id> --wait`, then run the upgrade again.                 |
| `Container <id> is on a committed plan.`                  | Change the end-of-term action with `update --post-commit-behavior`.       |
| `A committed container cannot be stopped or started ...`  | It runs until its term ends.                                              |
| `This spot container was reclaimed ...`                   | `container upgrade <id> --plan-id <a CPU or GPU plan>`.                   |
| `Container <id> is not running.` / `... must be running.` | `container start <id> --wait` first.                                      |
| `Container <id> is saving an image ...`                   | Wait for `saved-image list <id>` to show it done.                         |
| `Container <id> is stopping.`                             | `container stop <id> --wait`, then start it.                              |
| `Container <id> is queuing for capacity.`                 | Restart it once it is running.                                            |
| `Spot containers cannot be converted ...`                 | Move it to a CPU or GPU plan with `container upgrade` first.              |
| `Container <id> is expired and cannot be converted.`      | Create a new container instead.                                           |
| `Saved image <sid> was not saved from container <id>.`    | Use `create` or `update` with `--registry-id` and `--registry-image`.     |
| `Saved image <sid> is <status>; restore it ...`           | Wait for `saved-image list <id>` to show it succeeded.                    |
| `Saved image <sid> is still being saved ...`              | Delete it once `saved-image list <id>` shows it finished.                 |
| `TIR_NO_CAPACITY`                                         | Try later, or pick a plan with `available: true`.                         |
| `TIR_INSUFFICIENT_CREDIT`                                 | Add credit in the TIR console, then retry.                                |
| `Container <id> still exists and is billed.`              | `--wait` ran out; see "Create A Container".                               |
| `This command needs confirmation ...`                     | Add `--force` in scripts.                                                 |

Under `--json`, a failure's `code` is part of the machine contract. The container commands use
`TIR_NOT_FOUND`, `TIR_IS_VM`, `TIR_IS_CONTAINER`, `TIR_LOCKED`, `TIR_BLOCKED`, `TIR_FREE_LIMIT`,
`TIR_FORBIDDEN`, `TIR_ACCOUNT_STATE`, `TIR_NOT_RUNNING`,
`TIR_CONTAINER_COMMITTED`, `TIR_CONTAINER_SAVING_IMAGE`, `TIR_CONTAINER_STOPPING`,
`TIR_CONTAINER_NAME_TAKEN`, `TIR_CONTAINER_SSH_IMAGE`, `TIR_DISK_RESIZE_FAILED`, `TIR_SSH_KEY_DROPPED`,
`TIR_SSH_KEY_NOT_APPLIED`, `TIR_CONTAINER_NOT_STOPPED`,
`TIR_CONTAINER_SPOT_PREEMPTED`, `TIR_CONTAINER_NOT_CONVERTIBLE`, `TIR_CONTAINER_PLAN_NOT_OFFERED`,
`TIR_CONTAINER_FAILED`, `TIR_CONTAINER_SAVED_IMAGE_NOT_READY`, `TIR_CONTAINER_SAVED_IMAGE_FAILED`,
`TIR_CONTAINER_SAVED_IMAGE_IN_USE`, `TIR_CONTAINER_NO_PUBLIC_IP`, `TIR_CONTAINER_SSH_UPDATE_FAILED`,
`TIR_IMAGE_VERSION_NOT_FOUND`, `TIR_NO_CAPACITY`, `TIR_INSUFFICIENT_CREDIT`, `TIR_WAIT_TIMEOUT`,
`TIR_CONTAINER_VPC_IP_FAILED`, `TIR_RESERVED_IP_NOT_ATTACHED`,
`TIR_WRITE_UNCERTAIN`, `CONFIRMATION_REQUIRED`, `USAGE`, `INVALID_USAGE` and `UNKNOWN_COMMAND`.

## Older Name

`instance` no longer runs; the CLI prints `instance is now "e2ectl container ..."` and exits 2.
Update scripts to `e2ectl container`. The `--json` key is `container_id` (not `instance_id`), error
codes are `TIR_CONTAINER_*`, and alert rules use `--resource-type container`. If you scripted
`reserved-ip reserve --instance-id`, use `--container-id`.

The renamed values a 0.8.0 script may match on:

- `TIR_IS_INSTANCE` is now `TIR_IS_CONTAINER` (`e2ectl vm` emits it too).
- `e2ectl ssh-key get` `used_by[].type` and the `e2ectl security-group get` attachment `type` value
  `instance` is now `container`.
- `e2ectl alert` JSON `resource_type` `instance` is now `container`.

## Related Guides

- [TIR](./tir.md)
- [TIR access](./tir-access.md): SSH keys, security groups, reserved IPs, VPC IPs, startup scripts
- [TIR storage](./tir-storage.md): datasets, SFS and PFS
- [TIR registry](./tir-registry.md): private images
