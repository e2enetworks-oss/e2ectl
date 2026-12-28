# TIR Firewalls

## What This Command Group Does

`e2ectl firewall` manages a FortiGate firewall for one TIR VPC, in Delhi, Chennai and Chennai3. Once it
runs, every VM in the VPC reaches the internet through it. It starts by allowing DNS, NTP and
outbound traffic, with inbound closed; traffic between VMs in the VPC is not filtered. Policies,
NAT, VPN and security profiles are set in the FortiGate UI, which you open with the firewall's own
admin account.

A firewall is billed by the hour while it runs: from when it first runs until you stop or delete it.
Its reserved IP is billed on its own, and is kept when the firewall is deleted.

## Before You Start

- Set the TIR context once with `e2ectl account list`, `e2ectl project list` and
  `e2ectl configure`, or pass `--account-id`, `--project-id` and `--location` on each command.
- Your TIR role needs permission to create firewalls in the project.
- Have an active VPC with at least one active subnet and no firewall yet, from
  `e2ectl vpc list`. The firewall protects every active subnet of the VPC; a plan protects a
  limited number of subnets.
- Have an available reserved IP from `e2ectl reserved-ip list`, or make one with
  `e2ectl reserved-ip create`. It is the firewall's public IP and the address of its
  FortiGate UI.

## Choose A Plan

```bash
e2ectl firewall plan list
```

Each plan shows its size, the protection its licence includes (FortiCare support, Advanced Threat
Protection, Unified Threat Protection or Enterprise Protection) and the hourly price. `--plan-id`
takes the plan id from this list.

## Create A Firewall

```bash
e2ectl firewall create --name edge --vpc-id <vpc-id> --plan-id <plan-id> \
  --reserved-ip-id <reserved-ip-id> --admin-source 203.0.113.4 --wait
```

- `--name`: 1-32 lowercase letters, digits and dashes, starting and ending with a letter or digit.
- `--admin-source` is an IPv4 address or CIDR that may open the FortiGate UI. Repeat it for more,
  up to 10; nothing wider than a /8, except exactly `0.0.0.0/0` for anyone. Without it the UI is open to
  anyone, as in the console, and the command warns. `--no-admin-source` keeps the UI closed until
  you add a source with `update`.
- `create` does not ask first; it prints the hourly price on stderr (`warnings` in `--json`).
- `--wait` waits until the firewall is running and prints each step on stderr (licence, cluster,
  boot, fortios, route_mode). It can take a while; the default `--wait-timeout` is 30m.
- If it fails, the error gives the reason; rebuild it or delete it.

## Find Firewalls

```bash
e2ectl firewall list
e2ectl firewall get <firewall-id>
```

`get` shows the status, plan and price, FortiOS version, public and egress IPs, the FortiGate UI
address and username, whether the admin password can still be shown, the allowed sources and the
published ports. It never shows the password. `status` is `creating`, `running`, `stopping`,
`stopped`, `starting`, `rebuilding`, `updating`, `failed` or `deleting`; while it is being made,
`stage` names the step.

## Sign In To The FortiGate UI

```bash
e2ectl firewall credential get <firewall-id>
e2ectl --json firewall credential get <firewall-id> --force
```

- Works once the firewall is running. It prints the FortiGate UI address, the username (`admin`)
  and the admin password.
- The password is shown **once**: TIR deletes its only copy as it answers. Save it, and add a second
  admin of your own in the FortiGate UI. A second call fails with `TIR_FIREWALL_PASSWORD_SHOWN`.
- If the reply is lost (a timeout or a server error), the command fails with `TIR_WRITE_UNCERTAIN`:
  the password may already be gone. `get` shows whether it can still be shown.
- Because the password cannot be shown again, the command always asks first; `--force` skips the
  question, and without `--force` a script gets exit 2 `CONFIRMATION_REQUIRED`.
- Lost it? Change it in the FortiGate UI if you are still signed in. Otherwise only `rebuild` makes a
  new one, and it erases the configuration.

## Choose Who May Open The FortiGate UI

```bash
e2ectl firewall update <firewall-id> --admin-source 203.0.113.4 --admin-source 198.51.100.0/24
e2ectl firewall update <firewall-id> --no-admin-source --force
```

- The sources you pass replace the current list. Passing the same list changes nothing.
- `--no-admin-source` closes the UI to everyone; it asks first.
- Allowing `0.0.0.0/0` prints a warning: anyone can reach the login page.

## Publish Ports

```bash
e2ectl firewall port add <firewall-id> --port 443
e2ectl firewall port add <firewall-id> --port 51820 --protocol udp
e2ectl firewall port remove <firewall-id> --port 443 --force
```

- A published port is opened on the public IP and forwarded to the FortiGate. Add every port your
  VIPs or VPN use; what happens to the traffic is set in the FortiGate UI.
- `--protocol` is `tcp` (default) or `udp`. Up to 64 ports; 10443 and 10022 are the FortiGate's admin
  ports and cannot be published.
- Adding a port already published, or removing one that is not, changes nothing.
- `remove` closes the port at once, so it asks first.
- `get` lists the published ports.

## Stop, Start And Rebuild

```bash
e2ectl firewall stop <firewall-id> --wait
e2ectl firewall start <firewall-id> --wait
e2ectl firewall rebuild <firewall-id> --force --wait
```

- `stop` asks first. Everything that passes through the firewall (the VPC's internet access, port
  forwards, VPN) stops until you start it. Its configuration is kept and billing stops.
- `start` boots it with its configuration as you left it; billing starts again.
- `rebuild` resets a running or failed firewall to factory settings: its FortiGate configuration is
  erased (back it up in the FortiGate UI first), a new one-time admin password is made, and traffic
  stops for a few minutes. It asks first. Start a stopped firewall before rebuilding it.
- Starting a running firewall or stopping a stopped one changes nothing.
- `--wait-timeout` defaults to 15m for `start` and `stop`, 30m for `rebuild`.

## Delete A Firewall

```bash
e2ectl firewall delete <firewall-id> --wait
```

- Deletes the firewall and its FortiGate configuration; VMs in the VPC reach the internet directly
  again. It asks you to type the firewall name, as the console does; any other answer cancels.
  `--force` skips the question and is needed with `--json` or without a terminal.
- VMs that route through it must be running (or deleted) first; the error names them.
- It is billed until the delete finishes. Its reserved IP is kept, and billed, until you delete it
  with `e2ectl reserved-ip delete <reservedIpId>`.
- `--wait` waits until the firewall is gone (default `--wait-timeout` 15m).

## JSON Output

Every command takes `--json`. `list` returns `{"action": "list", "items": [...]}`, `get` returns
`{"action": "get", "item": {...}}`, `create` returns `{"action": "create", "items": [...], "waited": ...}`.
`update`, `start`, `stop` and `rebuild` return `{"action", "firewall_id", "cancelled", "changed",
"waited", "item"}`; `port add` and `port remove` return `{"action": "port-add" | "port-remove",
"firewall_id", "cancelled", "changed", "item": {"ip", "ports"}}`; `credential get` returns
`{"action": "credential-get", "firewall_id", "cancelled", "item": {"url", "username", "password"}}`;
`delete` returns `{"action": "delete", "firewall_id", "cancelled", "waited"}`; `plan list` returns
`{"action": "plan-list", "items": [...]}`, each item a plan as in `container plan list` with
`protection` added. Prices and warnings go in `warnings`.

## Errors And What To Do

| Code                          | What it means                                                          | What to do                                                                      |
| ----------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `TIR_FIREWALL_FAILED`         | The firewall failed, or could not be deleted.                          | Rebuild or delete it, as the message says; contact support if it keeps failing. |
| `TIR_FIREWALL_NO_PUBLIC_IP`   | The firewall has no public IP to publish ports on.                     | Check it with `e2ectl firewall get <firewall-id>`.                              |
| `TIR_FIREWALL_PASSWORD_SHOWN` | The admin password was already shown.                                  | Change it in the FortiGate UI; if it is lost, only `rebuild` resets it.         |
| `TIR_NOT_RUNNING`             | `credential get` needs a running firewall.                             | Try again when `e2ectl firewall get <firewall-id>` shows it running.            |
| `TIR_NOT_FOUND`               | The firewall is not in this project and location.                      | Run `e2ectl firewall list`.                                                     |
| `TIR_WAIT_TIMEOUT`            | `--wait` ran out; the firewall is still starting or stopping.          | Check it with `e2ectl firewall get <firewall-id>`.                              |
| `TIR_WRITE_UNCERTAIN`         | The change may have gone through, or the password may have been shown. | Check `e2ectl firewall get <firewall-id>` before running it again.              |
| `CONFIRMATION_REQUIRED`       | The command needs a confirmation and there is no terminal.             | Add `--force`.                                                                  |

## Related Guides

- [TIR](./tir.md)
- [TIR VMs](./tir-vm.md)
- [TIR access](./tir-access.md): reserved IPs
