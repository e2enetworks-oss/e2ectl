# VPC

## What This Command Group Does

`e2ectl myaccount vpc` discovers billing plans, creates VPC networks, lists and inspects them, and deletes them. VPC attach and detach flows use `e2ectl myaccount node vpc`.

## Before You Start

- Choose the intended project and location first.
- Use `vpc plan list` before `vpc create` so you can intentionally choose hourly or committed billing.
- Treat the canonical VPC id as the `network_id` shown in create, get, and list output.

## Common Tasks

### Discover VPC Billing Options

```bash
e2ectl myaccount vpc plan list
```

### List And Inspect VPCs

```bash
e2ectl myaccount vpc list
e2ectl myaccount vpc get <vpc-id>
```

### Create A VPC

```bash
e2ectl myaccount vpc create \
  --name <vpc-name> \
  --billing-type hourly \
  --cidr-source e2e
```

For custom CIDRs, use `--cidr-source custom --cidr <cidr>`.

`--billing-type` defaults to `hourly`. For committed billing, pass `--billing-type committed --committed-plan-id <committed-plan-id>` and, if needed, `--post-commit-behavior auto-renew|hourly` (default `auto-renew`).

### Attach Or Detach A VPC From A Node

```bash
e2ectl myaccount node vpc attach <node-id> --vpc-id <vpc-id>
e2ectl myaccount node vpc detach <node-id> --vpc-id <vpc-id>
```

Add `--subnet-id <subnet-id>` or `--private-ip <private-ip>` only when your workflow needs them.

### Delete A VPC

```bash
e2ectl myaccount vpc delete <vpc-id>
```

## Examples

Create a VPC with a custom CIDR:

```bash
e2ectl myaccount vpc create \
  --name <vpc-name> \
  --billing-type hourly \
  --cidr-source custom \
  --cidr <cidr>
```

Delete a VPC without the confirmation prompt:

```bash
e2ectl myaccount vpc delete <vpc-id> --force
```

## Automation Notes

- Use `vpc plan list --json` when a later step needs an exact committed plan id.
- Store the returned `network_id` from create output and use that canonical id in later attach, get, and delete calls.

## Related Guides

- [Node](./myaccount-node.md)
- [Networking and storage workflow](./workflows/networking-and-storage.md)
- [Automation cookbook](./automation.md)

## Troubleshooting Pointers

- [Catalog and plan validation errors](./troubleshooting.md#catalog-and-plan-validation-errors)
- [Attachment and identifier mix-ups](./troubleshooting.md#attachment-and-identifier-mix-ups)
