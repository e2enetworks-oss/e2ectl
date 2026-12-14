# Security Group

## What This Command Group Does

`e2ectl myaccount security-group` creates, updates, lists, inspects, and deletes security groups. Attach and detach flows use `e2ectl myaccount node security-group`.

## Before You Start

- Prepare a security-group rules JSON document before you create or update a security group.
- Use `--rules-file -` only when stdin is the safest way to supply the rules content in your environment.

## Rules File Format

The rules file is a JSON array of rule objects. Each rule accepts:

| Field           | Meaning                                                           |
| --------------- | ----------------------------------------------------------------- |
| `rule_type`     | `Inbound` or `Outbound`.                                          |
| `protocol_name` | Protocol, e.g. `TCP`, `UDP`, `ICMP`, or `Custom_TCP`.             |
| `port_range`    | Port or port range the rule applies to, e.g. `22` or `8000-8010`. |
| `network`       | Source or destination, e.g. `any` or `custom`.                    |
| `network_cidr`  | CIDR when `network` is `custom`, e.g. `203.0.113.0`.              |
| `network_size`  | Prefix size that pairs with `network_cidr`.                       |
| `vpc_id`        | Optional VPC the rule is scoped to.                               |
| `description`   | Optional free-text note for the rule.                             |

For example:

```json
[
  {
    "description": "SSH from office",
    "network": "custom",
    "network_cidr": "203.0.113.0",
    "network_size": 24,
    "port_range": "22",
    "protocol_name": "TCP",
    "rule_type": "Inbound"
  }
]
```

`update` replaces the whole rule set with the file's contents, so include every rule you want to keep.

## Common Tasks

### List And Inspect Security Groups

```bash
e2ectl myaccount security-group list
e2ectl myaccount security-group get <security-group-id>
```

### Create A Security Group

```bash
e2ectl myaccount security-group create \
  --name <security-group-name> \
  --rules-file ./rules.json
```

### Update A Security Group

```bash
e2ectl myaccount security-group update <security-group-id> \
  --name <security-group-name> \
  --rules-file ./rules.json
```

### Attach Or Detach Security Groups On A Node

```bash
e2ectl myaccount node security-group attach <node-id> \
  --security-group-id <security-group-id>

e2ectl myaccount node security-group detach <node-id> \
  --security-group-id <security-group-id>
```

Repeat `--security-group-id` to attach or detach more than one group in a single command.

### Delete A Security Group

```bash
e2ectl myaccount security-group delete <security-group-id>
```

## Examples

Create a default security group with a description:

```bash
e2ectl myaccount security-group create \
  --name <security-group-name> \
  --rules-file ./rules.json \
  --description "<description>" \
  --default
```

Read the rules JSON from stdin:

```bash
cat ./rules.json | e2ectl myaccount security-group create \
  --name <security-group-name> \
  --rules-file -
```

## Automation Notes

- Keep rules JSON in version-controlled templates without real IPs, secrets, or account-specific comments.
- Use `--json` for list or get operations when later steps need security-group ids.

## Related Guides

- [Node](./node.md)
- [Networking and storage workflow](./workflows/networking-and-storage.md)
- [Automation cookbook](./automation.md)

## Troubleshooting Pointers

- [Attachment and identifier mix-ups](./troubleshooting.md#attachment-and-identifier-mix-ups)
- [Safe debug output](./troubleshooting.md#safe-debug-output)
