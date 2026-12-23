# DBaaS

## What This Command Group Does

`e2ectl myaccount dbaas` discovers supported DBaaS engine types and plans, creates MariaDB, MySQL, and PostgreSQL clusters, lists and inspects them, manages whitelisted IPs, manages VPC/public IP networking, resets passwords, and deletes clusters.

## Before You Start

- Choose the intended project and location first.
- Run `dbaas engine list` to see available engine types and versions, then `dbaas plan list --type <type> --db-version <version>` to see all hourly plans and committed SKU options for that version.
- Supported user-facing database types are `maria`, `sql`, and `postgres`.

## Common Tasks

### Discover Supported Engine Types

```bash
e2ectl myaccount dbaas engine list
```

Filter to one database family:

```bash
e2ectl myaccount dbaas engine list --type postgres
```

### Discover Plans For An Engine Version

```bash
e2ectl myaccount dbaas plan list --type postgres --db-version 16
```

This shows all hourly template plans and committed SKU options for that engine version. Use the plan name with `--plan` and the committed SKU ID with `--billing-type committed --committed-plan-id <id>` when creating a cluster.

### List DBaaS Clusters

```bash
e2ectl myaccount dbaas list
```

Filter the list to one supported engine family:

```bash
e2ectl myaccount dbaas list --type sql
```

List output includes the cluster name, DB version, database name, admin username, connection endpoint with the public IP in parentheses when available, connection port, and status.

### Get DBaaS Details

```bash
e2ectl myaccount dbaas get <dbaas-id>
```

The detail view includes the list fields (including database name and admin username) plus plan name, price, configuration, VPC connections, whitelisted IPs, public IP state, and connection port.

```bash
e2ectl --json myaccount dbaas get <dbaas-id>
```

### Create A DBaaS Cluster

```bash
e2ectl myaccount dbaas create \
  --name <cluster-name> \
  --type sql \
  --db-version 8.0 \
  --plan <plan-name> \
  --database-name <database-name> \
  --password-file /secure/path/dbaas-password.txt
```

Use `--password-file -` to read the password from stdin. `--password <password>` is still supported for one-off interactive use, but it can leave the password in shell history.

If you want a different admin user, also pass `--username <username>`.

#### Committed (Reserved) Billing

Use `--billing-type committed` with a SKU ID from `dbaas plan list`:

```bash
e2ectl myaccount dbaas create \
  --name <cluster-name> \
  --type sql \
  --db-version 8.0 \
  --plan <plan-name> \
  --database-name <database-name> \
  --password-file /secure/path/dbaas-password.txt \
  --billing-type committed \
  --committed-plan-id <sku-id>
```

`--billing-type` defaults to `hourly`. By default the committed term auto-renews (`--post-commit-behavior auto-renew`). Pass `--post-commit-behavior hourly` to switch to hourly billing when the term ends.

#### Create With A VPC

Attach the cluster to a VPC at creation time using the `network_id` from `vpc list`:

```bash
e2ectl myaccount dbaas create \
  --name <cluster-name> \
  --type postgres \
  --db-version 16 \
  --plan <plan-name> \
  --database-name <database-name> \
  --password-file /secure/path/dbaas-password.txt \
  --vpc-id <vpc-id>
```

For non-default VPCs that require a specific subnet, also pass `--subnet-id <subnet-id>`.

When a VPC is attached during creation, public IP access is enabled by default. Add `--no-public-ip` if the DBaaS should be private to the VPC, or pass `--public-ip` explicitly when you want to be clear in automation. These public IP creation flags are only for VPC-attached DBaaS creation.

### Attach A VPC To An Existing Cluster

The cluster must be in Running state. Attach with the vpc command:

```bash
e2ectl myaccount dbaas vpc attach <dbaas-id> --vpc-id <vpc-id>
```

Detach a VPC:

```bash
e2ectl myaccount dbaas vpc detach <dbaas-id> --vpc-id <vpc-id>
```

For non-default VPCs, add `--subnet-id <subnet-id>`.

### Manage Public IP Access

Attaching a public IP enables external access:

```bash
e2ectl myaccount dbaas public-ip attach <dbaas-id>
```

Detaching a public IP removes external access. The CLI warns that connectivity will be lost and asks for confirmation:

```bash
e2ectl myaccount dbaas public-ip detach <dbaas-id>
```

For non-interactive automation, pass `--force` only when you explicitly accept the connectivity loss:

```bash
e2ectl myaccount dbaas public-ip detach <dbaas-id> --force
```

### Manage Whitelisted IPs

Whitelist an IPv4 address:

```bash
e2ectl myaccount dbaas whitelist add <dbaas-id> --ip 203.0.113.10
```

List whitelisted IPs:

```bash
e2ectl myaccount dbaas whitelist list <dbaas-id>
```

Remove a whitelisted IP:

```bash
e2ectl myaccount dbaas whitelist remove <dbaas-id> --ip 203.0.113.10
```

### Reset The Admin Password

```bash
e2ectl myaccount dbaas reset-password <dbaas-id> --password-file /secure/path/dbaas-password.txt
```

### Delete A DBaaS Cluster

```bash
e2ectl myaccount dbaas delete <dbaas-id>
```

For non-interactive flows, add `--force`.

## Examples

Full discovery-to-create flow for a PostgreSQL cluster:

```bash
# 1. See what versions are available
e2ectl myaccount dbaas engine list --type postgres

# 2. See hourly plans and committed options for that version
e2ectl myaccount dbaas plan list --type postgres --db-version 16

# 3. Create with hourly billing
e2ectl myaccount dbaas create \
  --name analytics-db \
  --type postgres \
  --db-version 16 \
  --plan "Balanced Small" \
  --database-name analytics \
  --password-file /secure/path/dbaas-password.txt
```

Create a MySQL cluster with committed billing attached to a VPC:

```bash
# Get the committed SKU ID from plans output
e2ectl myaccount dbaas plan list --type sql --db-version 8.0

e2ectl myaccount dbaas create \
  --name prod-db \
  --type sql \
  --db-version 8.0 \
  --plan <plan-name> \
  --database-name appdb \
  --password-file /secure/path/dbaas-password.txt \
  --billing-type committed \
  --committed-plan-id <sku-id> \
  --vpc-id <vpc-id>
```

List clusters in machine-readable form so later steps can consume ids:

```bash
e2ectl --json myaccount dbaas list
```

## Automation Notes

- Use `dbaas engine list --json` to enumerate available engine families and versions.
- Use `dbaas plan list --json --type <type> --db-version <version>` when automation needs exact template-plan rows and committed SKU IDs before creating a cluster. Both hourly plans and committed SKUs are included in the same response.
- Use `dbaas list --json` when later steps need the numeric DBaaS id for `get`, `reset-password`, `vpc`, `public-ip`, `whitelist`, or `delete`.
- Use `dbaas get --json <id>` when automation needs plan name, price, DBaaS configuration, VPC details, whitelisted IPs, public IP information, and connection port.
- Prefer `--password-file <path>` or `--password-file -` over `--password <password>` so DBaaS admin passwords do not end up in shell history or CI logs.
- In non-interactive environments, pass `--force` to `dbaas delete`. For public IP detach, `--force` means you accept that external DBaaS connectivity will be removed.

## Related Guides

- [Project](./myaccount-project.md)
- [VPC](./myaccount-vpc.md)
- [Automation cookbook](./automation.md)

## Troubleshooting Pointers

- [Catalog and plan validation errors](./troubleshooting.md#catalog-and-plan-validation-errors)
- [Authentication and import problems](./troubleshooting.md#authentication-and-import-problems)
- [Missing project or location context](./troubleshooting.md#missing-project-or-location-context)
