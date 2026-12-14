# Vector Database

`e2ectl tir vector-db` manages TIR Vector Databases: managed Qdrant clusters for storing and
searching embeddings. A database is created and used over its own endpoint, so nothing else in TIR
(a VM, an SSH key, a VPC or a dataset) is required.

Vector Database is offered in Delhi and Chennai.

## What a vector database is

A managed Qdrant cluster. It has an endpoint you reach over HTTPS on port 6333 with an API key.
Every database starts with one default collection and a 30 GB disk per node; you grow the disk later.

## Before you start

Point the CLI at a TIR project and a Delhi or Chennai location:

```bash
e2ectl tir configure
```

Plans come from `tir vector-db plan list`:

```bash
e2ectl tir vector-db plan list
e2ectl tir vector-db plan list --json
```

Only hourly CPU plans are listed. A committed plan id is refused by `create`.

## Create

```bash
e2ectl tir vector-db create --name qdrant-search --plan-id <plan-id> --nodes 3 --wait
```

You choose:

- the name: lowercase letters, digits and hyphens, starting and ending with a letter or digit, at
  most 50 characters and unique in the project;
- the hourly plan id from `plan list`;
- the node count, 3 to 10 (default 3);
- the default collection: name, vector size, distance (`cosine`, `euclid`, `dot` or `manhattan`),
  shard number and replication factor (default 3);
- whether to encrypt the disks with AES-256. Encryption is set once and cannot be turned off.

```bash
e2ectl tir vector-db create --name docs-index --plan-id <plan-id> \
  --collection-name docs --vector-size 1024 --distance cosine \
  --shard-number 3 --replication-factor 3 --wait
```

Compute bills per node per hour from the moment the create succeeds, even while the database is
still deploying. `--wait` returns when the database is running; the default collection is created
just after that.

## Connect

```bash
e2ectl tir vector-db credential get 7001
```

This is the only command that prints the API keys. The API key has full access; the read-only key
is for query-only clients. Keep both out of source code and shell history. The same output shows the
dashboard URL.

## Collections

The create command asks for one default collection, which is made just after the database starts
running. If it is missing, create it with the Qdrant client at the endpoint; add and manage further
collections the same way.

## Start and stop

```bash
e2ectl tir vector-db stop 7001
e2ectl tir vector-db start 7001 --wait
```

Stopping ends compute billing. Disks and snapshots stay and stay billed. Starting bills compute
again. In a script, use `stop 7001 --wait` before a `start`, so the database is fully stopped first.
Prepaid accounts need about one hour of credit to start.

## Grow the cluster

```bash
e2ectl tir vector-db resize 7001 --nodes 5
```

Adding nodes bills them from now and cannot be undone; the CLI asks first. New nodes start empty:
existing data is not rebalanced onto them. The command takes exactly one of `--nodes` or `--disk`.

## Grow the disk

```bash
e2ectl tir vector-db resize 7001 --disk 100
```

Every node's disk grows to the new size and cannot shrink. The first 30 GB per node is included;
more is billed per GB per month on every node, stopped or not. The CLI warns with the sizes and does
not ask. Right after adding nodes, wait for the new disks before resizing; a resize can occasionally
finish on only some nodes, so check `get` and retry or contact support.

## Snapshots

Take a snapshot before a bulk change:

```bash
e2ectl tir vector-db snapshot create 7001 --wait
e2ectl tir vector-db snapshot list 7001
```

A snapshot covers every collection and is billed by its size until you delete it. Restoring puts
every collection in the snapshot back to the snapshot's time, so changes made since then are lost;
scaling and the dashboard are blocked while it restores. A snapshot taken before a scale-up may fail
to restore.

```bash
e2ectl tir vector-db snapshot restore 7001 9001 --wait
e2ectl tir vector-db snapshot delete 7001 9002 --force
```

Deleting a snapshot removes its stored copy and ends its charge. A snapshot does not outlive its
database. `snapshot delete` asks you to type the snapshot name (`Snapshot-<id>`, as the console
shows it); any other answer cancels.

## Monitoring

```bash
e2ectl tir vector-db metric list 7001
e2ectl tir vector-db metric get 7001 --metric cpu_utilization --interval 1h
e2ectl tir vector-db metric get 7001 --metric rest_failed_requests --interval 5m
```

`metric list` shows the overview counts: cluster peers, collections and vectors. `metric get` shows
one series, per node for hardware and as one series for service metrics. Metrics need the database
running. Human output prints each series' last value; use `--json` for the series.

The `--metric` values are `cpu_utilization`, `memory_used`, `rest_requests`, `rest_failed_requests`,
`rest_avg_duration_seconds`, `grpc_requests`, `grpc_failed_requests`,
`grpc_avg_duration_seconds` and `pending_operations`. `--interval` is one of `5m`, `1h`, `1d`, `7d`
or `30d`.

## Delete

```bash
e2ectl tir vector-db delete 7001
```

This deletes the database, every collection and every snapshot. The data cannot be recovered and all
charges for it stop when the delete succeeds. The CLI asks you to type the database name, as the
console does; any other answer cancels and `--force` skips the prompt.

## Costs

- Compute: per node per hour at the plan's hourly price, from create or start until stop or delete.
- Disk: per GB per month on each node, only above the first 30 GB, while the database exists.
- Snapshots: per GB per month for as long as the snapshot exists.

There is no upfront, non-refundable charge. For current rates, see the E2E Networks pricing page.

## Errors and what to do

- **Not found**: the database (or snapshot) is not in this project and location. Run
  `tir vector-db list` or `tir vector-db snapshot list <id>`.
- **Restore Failed**: the database keeps billing its nodes and every state command refuses. Contact
  E2E support, or delete it with `tir vector-db delete <id>`.
- **No capacity** or **insufficient credit**: try later or pick a plan whose `available` is true in
  `plan list`; add credit in the console.
- **Not running / not stopped**: `get` shows the current status; `start` needs `stopped`, and
  scaling or metrics need `running`.
- **Snapshot creation in progress**: wait for the running snapshot, then retry.
- **No collections**: the database has no collections to snapshot yet; create one with the Qdrant
  client first.
- **A write that may have run**: the change may have gone through. Check with `get` or `list` before
  running it again. Reads that fail upstream are retryable and exit 5.

## JSON examples

With `--json`, each command prints one JSON document on stdout; an error prints one JSON object on
stderr and nothing on stdout. The write shapes are:

- `{"action":"create","items":[{...}],"waited":true}`
- `{"action":"start","vector_db_id":7001,"changed":true,"waited":true,"item":{...}}`, and the same
  for `stop`
- `{"action":"resize","vector_db_id":7001,"changed":true,"cancelled":false,"node_count":5,
"waited":false,"item":{...}}` for nodes; a disk resize has `disk_size_gb` in place of `node_count`
  and no `cancelled`
- `{"action":"delete","vector_db_id":7001,"cancelled":false,"waited":false}`
- `{"action":"snapshot-create","vector_db_id":7001,"items":[{...}],"waited":true}`
- `{"action":"snapshot-restore","vector_db_id":7001,"snapshot_id":31,"changed":true,
"cancelled":false,"waited":true,"item":{...}}`
- `{"action":"snapshot-delete","vector_db_id":7001,"snapshot_id":31,"cancelled":false,
"waited":false}`

`delete` has no `--wait` because E2E removes the cluster before it answers: once the command
succeeds the database is gone and its charges have stopped. `cancelled` is `false` in JSON, because
JSON never prompts; a command that needs confirmation exits 2 and asks for `--force`. `changed` is
`false` when the database was already in the asked state.

`get` returns the detail item; the list and create items never carry the API keys:

```json
{
  "action": "get",
  "item": {
    "cluster_type": "e2e",
    "created_at": "2026-12-08T09:00:00Z",
    "custom_sku": null,
    "dashboard_url": "https://db-7001.example.test:6333/dashboard",
    "disk_size_gb": 30,
    "endpoint_url": "db-7001.example.test",
    "id": 7001,
    "location": "Delhi",
    "name": "qdrant-search",
    "node_count": 3,
    "plan": {
      "currency": "INR",
      "gpu": 0,
      "gpu_memory_gb": 0,
      "memory_gb": 8,
      "name": "C3.8GB",
      "plan_id": 4101,
      "series": "CPU",
      "sku_type": "hourly",
      "unit_price": 12.5,
      "vcpu": 8
    },
    "private_cloud_name": null,
    "status": "running",
    "type": "Qdrant",
    "updated_at": "2026-12-08T09:04:11Z"
  }
}
```

`credential get` is the only secret-bearing output:

```json
{
  "action": "credential-get",
  "item": {
    "api_key": "<api-key>",
    "dashboard_url": "https://db-7001.example.test:6333/dashboard",
    "endpoint_url": "db-7001.example.test",
    "read_only_api_key": "<read-only-api-key>"
  },
  "vector_db_id": 7001
}
```
