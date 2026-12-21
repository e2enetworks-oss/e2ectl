# TIR databases (managed PostgreSQL)

`e2ectl tir database` manages managed PostgreSQL databases on TIR: one primary, optional read
replicas, snapshots, a private VPC address and an IP allowlist for the public endpoint. Parameter
groups are a separate, project-level product, `e2ectl tir parameter-group`.

The commands work in a TIR project in Delhi or Chennai. You need DBaaS permission in that project;
read, create, update and delete are separate permissions.

## Choose an engine, version and plan

```bash
e2ectl tir database engine list
e2ectl tir database plan list
```

The plan list shows the hourly plan id and the price per node per hour, cheapest first. Storage is
priced per GB per month and is not part of the plan.

## Create a database

```bash
e2ectl tir database create --name orders --db-version <db-version> --plan-id <plan-id> --disk 100 \
  --cidr 203.0.113.42 --admin-username admin --admin-password-file - --wait
```

- The name is 3-50 characters: lowercase letters, digits and hyphens, starting with a letter and ending with a letter or digit.
- The disk is 30-2000 GB and only grows later.
- At least one `--cidr` is required; it is the address or range allowed to reach the public
  endpoint. Only exactly `0.0.0.0/0` allows anyone.
- `--admin-username` defaults to `admin`. The password is read from `--admin-password-file` (or `-`
  for stdin), or asked with hidden input on a terminal; never put it on the command line.
- `--extension` is the full selection of optional extensions; leave it out for the defaults, or pass
  `--no-default-extensions` for none.
- `--parameter-group-id` and `--vpc-id` are optional. The database goes on the VPC's default subnet;
  to move it to another subnet once it is running, use `vpc attach` with `--subnet-id`.

The database is billed from creation, and a launch can take up to 25 minutes. `--wait` follows it to
running or degraded. `create` refuses a plan id that `plan list` does not offer, and states the hourly
rate it bills (in `warnings` with `--json`).

## Connect

```bash
e2ectl tir database get 9101
e2ectl tir database connect 9101
e2ectl tir database connect 9101 --purpose reporting
```

`connect` shows the host, port, `defaultdb`, the login you chose, `sslmode=require` and the VPC
address when attached. It never prints a password: use the one you set, or reset it. `reporting`
reads from a replica and needs at least one.

## Grow storage and tighten access

```bash
e2ectl tir database resize 9101 --disk 250 --wait
e2ectl tir database allowlist list 9101
e2ectl tir database allowlist update 9101 --cidr 203.0.113.42 --cidr 198.51.100.0/24:office
```

Storage never shrinks, and the bill rises with the change. `allowlist update` replaces the whole
list: an entry you leave out loses access, so the command asks first and names the entries it would
remove. An empty allowlist is refused. The public endpoint is on only while at least one range is
listed; the VPC route is not affected by the allowlist.

## Read replicas

```bash
e2ectl tir database replica add 9101 --wait
e2ectl tir database node list 9101
e2ectl tir database replica remove 9101 --node-name pg-9101-r1 --wait
```

A replica runs the same plan and storage and adds to the bill; `replica add` asks first with the
hourly rate (`--force` skips the question). Node names come from `node list` while
the database is running, or from the `replica add` output; the CLI never removes "the latest" one
silently.

## Snapshots and the schedule

```bash
e2ectl tir database snapshot create 9101 --name before-upgrade --wait
e2ectl tir database snapshot list 9101
e2ectl tir database snapshot restore 9101 5501 --name orders-restored --wait
e2ectl tir database snapshot schedule update 9101 --cron "0 2 * * *" --retention 7
e2ectl tir database snapshot schedule get 9101
e2ectl tir database snapshot delete 9101 5501 --force
```

A restore creates a new database and leaves the source running. The new database starts with no
allowlist, so add one before connecting publicly, and it keeps the source's own logins (see
`tir database user list`), so `connect` does not print a usable default login.

The schedule runs in IST. `snapshot schedule update --disable` turns it off and keeps the snapshots
already taken. Lowering `--retention` deletes older scheduled snapshots on the next run and asks
first; leaving `--retention` out keeps the current value. Snapshots consume storage, which is billed.

The help lists the console presets: `0 2 * * *` daily, `0 */6 * * *` every 6 hours and `0 2 * * 0`
weekly.

## Parameter groups and extensions

```bash
e2ectl tir parameter-group template list
e2ectl tir parameter-group template get <template-id>
e2ectl tir parameter-group create --name fast-pg --template-id <template-id> --parameter max_connections=200
e2ectl tir database parameter-group attach 9101 --parameter-group-id 88 --restart --wait
e2ectl tir database extension add 9101 --extension pg_trgm
```

`--parameter` sets overrides only and is checked against the template. On update it merges into the
group's current overrides; use `--unset-parameter <name>` to remove one and `--clear-parameters` for
none. A group is visible only to the user who created it. Updating a group attached to running
databases applies the new values to them and asks first.

`--restart` is the console's "Update & Restart". Without it, some settings take effect only after
`tir database restart`. An installed extension cannot be removed here.

## Users and passwords

```bash
e2ectl tir database user list 9101
e2ectl tir database user reset-password 9101 admin --password-file -
```

The list is read live from the running database; platform roles are hidden. The password is never
printed. Use `--password-file -` or a path in scripts; on a terminal, leaving the flag out asks with
hidden input.

## Watch it

```bash
e2ectl tir database node list 9101
e2ectl tir database metric list 9101 --interval 1h
e2ectl tir database metric get 9101 --metric cpu_utilization --interval 6h
e2ectl tir database activity list 9101 --source manual
```

Nodes and metrics need the database to be running. Activity is available in every state; `--limit`
bounds it (default 50, `0` for all). `--interval` takes `1h`, `6h`, `1d`, `7d` or `30d`.

## Alerts

```bash
e2ectl tir database alert attach 9101 --alert-id 301
e2ectl tir database alert list 9101
e2ectl tir database alert detach 9101 --alert-id 301 --force
```

The alert itself is made with `e2ectl tir alert` using `--resource-type database` and a database
metric; this page shows only the database-side link.

## Stop, start and delete

```bash
e2ectl tir database stop 9101 --wait
e2ectl tir database start 9101 --wait
e2ectl tir database delete 9101 --force --wait
```

Stop keeps the data and storage and drops every connection. Stopping does not end charges; charges
run until you delete the database. Delete removes the nodes, storage and snapshots and is billed
until it finishes. `delete` and `snapshot delete` ask you to type the database or snapshot name, as
the console does; any other answer cancels. Add `--force` in scripts and with `--json`.

## JSON for scripts

With `--json`, each command prints one JSON document on stdout; an error prints one JSON object on
stderr and nothing on stdout. Reads are `{"action":"list","items":[...]}` and
`{"action":"get","item":{...}}`. The writes are:

- `{"action":"create","items":[{...}],"waited":true,"warnings":["Database 9101 is billed at ..."]}`
- `{"action":"start","database_id":9101,"changed":true,"waited":true,"item":{...}}`, and the same
  for `stop`, `restart` and `relaunch`; `resize` adds `disk_size_gb`
- `{"action":"delete","database_id":9101,"cancelled":false,"waited":true}`
- `{"action":"snapshot-create","database_id":9101,"items":[{...}],"waited":true}`

The item keys that matter to scripts are `id`, `name`, `status`, `engine`, `engine_version`,
`plan`, `disk_size_gb`, `endpoint`, `read_only_endpoint`, `ip_allowlist`, `parameter_group_id` and
`vpc_id`. `status` is in lower case, such as `creating`, `running`, `degraded`, `stopped` or
`failed`. `waited` is `true` only with `--wait`; without it, poll `get` until `status` settles.
`cancelled` is `false` in JSON, because JSON never prompts; a command that needs confirmation exits
2 and asks for `--force`. In `list`, `parameter_group_id` is always `null`; read it from `get`. `changed` is `false` when the database was already in the asked state.

## When something is wrong

```bash
e2ectl tir database get 9101
e2ectl tir database relaunch 9101 --wait
e2ectl tir database activity list 9101
```

`get` shows the status, the launch steps while a first launch is unfinished, and the endpoints.
`relaunch` re-runs a launch that ended failed. If a command reports that a database was not found,
check the project and location too: another project's database answers the same way as a missing
one.
