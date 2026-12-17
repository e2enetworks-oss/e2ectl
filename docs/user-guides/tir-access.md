# TIR Access: SSH Keys, Security Groups, Reserved IPs, VPC IPs, Startup Scripts

## What This Guide Covers

The TIR resources you set up before you create a container, VM or training cluster:

- `tir ssh-key`: your SSH public keys.
- `tir security-group`: firewall rules for a project and location.
- `tir reserved-ip`: public IPs that stay yours while you keep them.
- `tir vpc-ip`: private addresses from your MyAccount VPCs, for containers, training clusters and endpoints.
  A VM joins a TIR VPC instead, with `tir vm vpc`.
- `tir startup-script`: Bash scripts a container or VM runs at every start.

You attach these to a resource from the resource's own commands, for example
`e2ectl tir container reserved-ip attach <containerId> --reserved-ip-id <id>`.

## Before You Start

- SSH keys belong to you, not to a project, so `tir ssh-key` needs only your key and token. It
  takes `--profile` and nothing else.
- The others work inside the TIR project and location you chose with `tir configure` (see the
  [TIR guide](./tir.md)). Each takes `--account-id`, `--project-id` and `--location` for one
  command.
- Every delete asks first, and so does `reserved-ip create` (it charges a month at once). Deleting
  a security group or startup script asks you to type its name, and releasing a reserved or VPC IP asks
  you to type the address, as the console does; any other answer cancels. In a script, or with
  `--json`, add `--force`; without it the command exits 2 with `CONFIRMATION_REQUIRED` and
  changes nothing.

## Add Your SSH Key

```bash
e2ectl tir ssh-key create --name laptop --public-key-file ~/.ssh/id_ed25519.pub
cat ~/.ssh/id_ed25519.pub | e2ectl tir ssh-key create --name laptop --public-key-file -
e2ectl tir ssh-key list
e2ectl tir ssh-key get <sshKeyId>
```

- The file holds one public key. Make a key pair with `ssh-keygen`; `e2ectl` never makes or prints
  private keys. A private key, or any PEM block, is refused before anything is sent.
- If the same key is already saved (the comment at the end does not count), `create` returns that
  key with `"created": false` and adds nothing. The saved name is kept; a different `--name` gives a
  warning (on stderr, and in `warnings` with `--json`).
- `get` shows the containers, VMs and training clusters that use the key.
- `delete` refuses a key that something still uses. Remove it from those resources first.

## Choose A Security Group

```bash
e2ectl tir security-group list
e2ectl tir security-group get <securityGroupId>
```

Projects usually have a default group that allows SSH (`Default` is `yes` in the list). When you
create a resource with SSH keys and no group, the default one is used. The default group cannot be
changed or deleted. If your project has none, create a group with an SSH rule.

### Open A Port

Write the rules as a JSON array, then create the group:

```json
[
  { "rule_type": "inbound", "protocol_type": "SSH" },
  { "rule_type": "inbound", "protocol_type": "CustomTCP", "ports": [8080] },
  {
    "rule_type": "inbound",
    "protocol_type": "CustomTCP",
    "ports": [5432],
    "network_type": "manual",
    "cidr_ip": "203.0.113.7"
  },
  { "rule_type": "outbound", "protocol_type": "AllTraffic" }
]
```

```bash
e2ectl tir security-group create --name web --rules-file rules.json
e2ectl tir security-group update <securityGroupId> --rules-file rules.json
e2ectl tir security-group update <securityGroupId> --name web-2 --description "web ports"
```

Rule fields:

| Field           | Values                                                                                                                                                   |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rule_type`     | `inbound` or `outbound` (required)                                                                                                                       |
| `protocol_type` | `SSH`, `CustomTCP`, `CustomUDP` or `AllTraffic` (not `AllTraffic` in)                                                                                    |
| `ports`         | a list of 22, 80, 443 or 1024-65535; at least one port for `CustomTCP` and `CustomUDP`                                                                   |
| `network_type`  | `any` (default) or `manual`                                                                                                                              |
| `cidr_ip`       | one IPv4 address, required with `manual`                                                                                                                 |
| `cidr_subnet`   | 32, or left out. The platform allows single hosts only; a rule for a whole subnet is not possible yet. Use one rule per address, or `network_type: any`. |
| `description`   | text                                                                                                                                                     |

A group needs at least one inbound and one outbound rule. The CLI checks every rule before it
sends anything and names the rule number of a mistake. Rules with `network_type: vpc` are made in
the console; `update --rules-file` replaces every rule, so change such a group in the console.

`update --rules-file` replaces every rule. Attached resources pick up new rules in the background,
so `update` says so on stderr (and in `warnings` with `--json`). `--rules-file` always writes and
reports `changed: true`; the CLI does not compare rules.

If `update` fails after a write went through, it exits 1 and the error carries the id in `done_ids` (top-level in `--json`, a `Done:` line otherwise); the group is already changed, so check it with `get`.

`delete` lists everything the group is attached to before it asks.

## Keep A Stable Public IP

```bash
e2ectl tir reserved-ip create
e2ectl --json tir reserved-ip create --force    # in a script
e2ectl tir reserved-ip list
e2ectl tir reserved-ip delete <reservedIpId>
```

- A reserved IP is billed monthly while you keep it; the console shows the price. `create` charges
  the first month at once and that charge is not refunded, so it asks first. Each location has a
  limit; `list` shows how many you have left.
- `status` is `available` (free) or `unavailable` (attached), and `attached_to` says what holds
  it: `compute` (a container or VM), `training-cluster`, `kubernetes` or `endpoint`.
- There is no `get`. Pick one IP from the list with `jq`:
  `e2ectl --json tir reserved-ip list | jq '.items[] | select(.id == 77)'`.
- `delete` refuses an attached IP and says which command detaches it.
- `reserve` keeps the address a resource has now as a reserved IP. Pass exactly one of
  `--container-id <id>`, `--vm-id <id>` and `--training-cluster-id <id>`, so the IP survives a stop
  or a delete. It counts toward your limit and is billed monthly, so it asks first; `--force` skips
  the question, and without `--force` a script gets exit 2 `CONFIRMATION_REQUIRED`. When you
  decline, it prints "Reservation cancelled." and `--json` returns `cancelled: true` with a null
  `item`. `--json` names the flag you used:
  `{"action": "reserve", "cancelled": false, "container_id": <id>, "item": {...}}` (or `vm_id`,
  `training_cluster_id`).

## Reserve A VPC IP

```bash
e2ectl myaccount vpc list --project-id <myaccount-project-id> --location Delhi
e2ectl tir vpc-ip create --myaccount-vpc-id <network_id> --myaccount-project-id <myaccount-project-id>
e2ectl tir vpc-ip list
e2ectl tir vpc-ip delete <vpcIpId>
```

- A VPC IP is a private address from one of your **MyAccount** VPCs, not from a `tir vpc`. Attach it
  to a container, a training cluster or an endpoint so the two can talk over that VPC.
- The VPC must belong to the account that owns the TIR project. In a project shared with you, ask
  the owner to reserve the VPC IP; you can then attach it.
- The VPC must be active, use an E2E address range (`cidr_source` is `e2e`) and be in the same
  location as the TIR project.
- `delete` refuses an attached IP and says which command detaches it. Delete its VPC IPs before you
  delete the MyAccount VPC.

## Run A Script At Every Start

```bash
e2ectl tir startup-script create --name setup-env --file setup.sh
e2ectl tir startup-script create --name greet --script 'echo hello'
e2ectl tir startup-script list
e2ectl tir startup-script get <startupScriptId>
e2ectl tir startup-script update <startupScriptId> --file setup.sh
e2ectl tir startup-script delete <startupScriptId>
```

- Give the script with `--file` (or `--file -` for stdin) or `--script`, not both.
- Names start with a letter, end with a letter or digit, and use letters, digits, `-` and `_`, up to
  50 characters. Names are unique in a project.
- New text reaches every container and VM that uses the script and runs at their next start.
- `delete` is refused while a container or VM uses the script.
- After `TIR_WRITE_UNCERTAIN`, run the same update again. To go back to the old text, the command
  sees no change; edit the script, for example add a blank line, so it is sent.

## JSON Output

Every command follows the same shapes:

| Command  | `--json`                                                                                                   |
| -------- | ---------------------------------------------------------------------------------------------------------- |
| `list`   | `{"action":"list","items":[...]}`; reserved IPs add `limit`, `available`, `location`                       |
| `get`    | `{"action":"get","item":{...}}`                                                                            |
| `create` | `{"action":"create","items":[{...}],"waited":false}`; SSH keys add `created`, reserved IPs add `cancelled` |
| `update` | `{"action":"update","<noun>_id":9,"changed":true,"waited":false,"item":{...}}`                             |
| `delete` | `{"action":"delete","<noun>_id":9,"cancelled":false,"waited":false}`                                       |

`changed` is `false` when nothing differs; then nothing is written. `<noun>_id` is
`ssh_key_id`, `security_group_id`, `reserved_ip_id`, `vpc_ip_id` or `startup_script_id`.

A security group's `attached` entries are `{"type","id","name"}`, where `type` is `container`,
`vm`, `job` (an older training job), `inference` or `training-cluster`.

## Errors And What To Do

| Code                             | What to do                                                                      |
| -------------------------------- | ------------------------------------------------------------------------------- |
| `TIR_NOT_FOUND`                  | Check the id with the matching `list` command.                                  |
| `TIR_SSH_KEY_NAME_TAKEN`         | Pick another `--name`.                                                          |
| `TIR_SSH_KEY_INVALID`            | Pass the `.pub` file of a key pair.                                             |
| `TIR_SSH_KEY_IN_USE`             | Run `tir ssh-key get <id>` and remove the key from each resource first.         |
| `TIR_SECURITY_GROUP_NAME_TAKEN`  | Pick another `--name`.                                                          |
| `TIR_SECURITY_GROUP_DEFAULT`     | The default SSH group cannot change; create your own.                           |
| `TIR_SECURITY_GROUP_IN_USE`      | Attach another group to that resource first, or remove its SSH keys.            |
| `TIR_RESERVED_IP_LIMIT`          | Release a reserved IP, or ask for a higher limit in the console.                |
| `TIR_RESERVED_IP_IN_USE`         | Detach the IP with the command the message gives.                               |
| `TIR_NO_CAPACITY`                | No public IP is free in that location right now; try later.                     |
| `TIR_RESERVED_IP_NO_PUBLIC_IP`   | The training cluster has no public IP yet; run `tir training-cluster get <id>`. |
| `TIR_VPC_IP_VPC_UNSUPPORTED`     | Use a MyAccount VPC with an E2E address range.                                  |
| `TIR_VPC_IP_VPC_NOT_ACTIVE`      | Wait until the MyAccount VPC is active.                                         |
| `TIR_VPC_IP_CREATE_FAILED`       | Check the VPC id, its MyAccount project and its free addresses.                 |
| `TIR_VPC_IP_IN_USE`              | Detach the IP as the message says.                                              |
| `TIR_INSUFFICIENT_CREDIT`        | Add credits in the console.                                                     |
| `TIR_CREDIT_CHECK_FAILED`        | Nothing was reserved; try again in a few minutes.                               |
| `TIR_STARTUP_SCRIPT_NAME_TAKEN`  | Pick another `--name`.                                                          |
| `TIR_WRITE_UNCERTAIN`            | Check with `list` before you run the command again.                             |
| `USAGE` (exit 2)                 | Fix the flag or file the message names.                                         |
| `CONFIRMATION_REQUIRED` (exit 2) | Add `--force`.                                                                  |

## Related Guides

- [TIR](./tir.md)
- [Automation cookbook](./automation.md)
