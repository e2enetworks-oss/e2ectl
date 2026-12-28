# TIR Alerts

## What This Command Group Does

`e2ectl alert` manages alert rules for TIR containers, VMs, training clusters, model endpoints,
load balancers, Auto Scaling Groups and databases, and
`e2ectl alert group` manages the notification groups a rule tells: an email group of project
members, or a Slack channel through a Slack incoming webhook or a Slack bot token.

A rule watches one metric, such as GPU temperature, and tells its groups when the condition holds
for the given duration. A rule is for one resource type, so a container rule cannot be attached to a
VM. A rule watches nothing until it is attached to a running resource. Attach
it from the resource, for example
`e2ectl container alert attach 5512 --alert-id 14`; detach it with
`e2ectl container alert detach 5512 --alert-id 14`.

## Before You Start

- Choose the TIR account, project and location with `e2ectl configure`. Rules belong to a
  project and location; groups belong to a project.
- An email group takes project members by their email. Reading the member list needs a role that
  can see the project's members; if yours cannot, ask a project Owner or Admin to create the group.

## Common Tasks

### Get Told When A GPU Runs Hot

```bash
e2ectl alert group create --name oncall --type email --member-email ops@example.com
e2ectl alert create --name gpu-hot --resource-type container --metric gpu_temperature \
  --operator ">" --threshold 85 --severity warning --group-id <group-id>
```

- `--member-email` is repeatable. Each email must belong to a member of the project.
- A Slack group takes `--type slack --url https://hooks.slack.com/services/...` instead. The URL is
  never shown again.
- Or a Slack group posts with a bot token: put the token (`xoxb-...`) in a file and pass
  `--type slack --slack-token-file <path> --channel-id <channel-id>`. `--slack-token-file -` reads
  the token from stdin. The token is never shown again.
- `--group-id` is repeatable. `--duration` (default `5m`) takes a number followed by `s`, `m` or
  `h`.

### Check A Slack Webhook Or Bot Token

```bash
e2ectl alert group test --url https://hooks.slack.com/services/T000/B000/XXXX
e2ectl alert group test --slack-token-file ./slack-token --channel-id C0123456789
```

`test` posts a sample alert to Slack, as the console's Test URL and Test Token buttons do. It
saves nothing. It exits 0 when Slack takes the message, and 1 with `TIR_ALERT_SLACK_TEST_FAILED`
and Slack's reason when Slack refuses it. Invite the bot to the channel before testing a token.

### Metrics

| `--resource-type`  | `--metric`                                                                                                                                                               |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `container`        | `cpu`, `memory`, `disk_usage`, `ephemeral_storage`, `gpu_temperature`, `gpu_power`                                                                                       |
| `vm`               | `cpu`, `memory`, `gpu_temperature`, `gpu_power`, `network_bandwidth`, `network_packet_rate`, `storage_iops`, `storage_throughput`                                        |
| `training-cluster` | `cpu`, `memory`, `gpu_temperature`, `gpu_memory`, `xid_error`, `slurm_nodes_down`, `slurm_jobs_pending`, `slurm_jobs_failed`, `slurm_jobs_node_failed`                   |
| `endpoint`         | `cpu`, `memory`, `gpu_temperature`, `gpu_power`                                                                                                                          |
| `load-balancer`    | `lb_error_rate`, `lb_avg_response_time`, `lb_health_percent`, `lb_request_rate`, `lb_active_connections`, `lb_rate_limited`, `lb_cert_expiry`, `lb_capacity_utilization` |
| `autoscale-group`  | `cpu`, `memory`, `network_bandwidth`, `storage_iops`                                                                                                                     |
| `database`         | `cpu`, `memory`, `disk_usage`, `network_bandwidth`, `storage_iops`                                                                                                       |

`cpu`, `memory`, `disk_usage`, `ephemeral_storage` and `gpu_memory` are percentages, so their
threshold is 0 to 100. `xid_error` and `slurm_nodes_down` have a fixed condition and take no
`--operator` or `--threshold`.

In Chennai3 a rule cannot watch a load balancer, an Auto Scaling Group or a database.

### Change Or Delete A Rule

```bash
e2ectl alert update <alert-id> --threshold 90
e2ectl alert delete <alert-id>
```

`update` changes only the flags given; `--group-id` replaces the rule's groups. When every value
given is already the current one, nothing is sent and `changed` is `false`. A rule keeps its
resource type. Changing `--metric` needs `--operator` and `--threshold` too, unless the new metric
has a fixed condition. `delete` asks first (`--force` skips the question) and detaches the rule from every
resource it watches.

`e2ectl alert group update <group-id>` takes `--name`, `--description`, `--member-email`
(email groups; replaces the members) and, for Slack groups, `--url` or `--slack-token-file` with
`--channel-id`; either moves the group to that way of sending. The CLI cannot change a group
that sends to a webhook: change it in the console, or create an email or Slack group and move the
alerts with `e2ectl alert update <alert-id> --group-id <group-id>`. Groups cannot be deleted
from the CLI or the console.

## Examples

```bash
e2ectl --json alert list --resource-type training-cluster
e2ectl --json alert get <alert-id>
e2ectl --json alert group list
```

Each alert item looks like this:

```json
{
  "attached": [{ "id": 5512, "name": "trainer" }],
  "created_at": "2026-12-07T09:00:00Z",
  "duration": "10m",
  "group_ids": [3],
  "id": 14,
  "location": "Delhi",
  "metric": "gpu_temperature",
  "name": "gpu-hot",
  "operator": ">",
  "resource_type": "container",
  "severity": "warning",
  "threshold": 85,
  "unit": "C"
}
```

Each group item has `id`, `name`, `type` (`email`, `slack`, or `webhook` for old groups),
`description`, `member_ids`, `alert_ids` and `url_host`, which is the host of a webhook URL
(`null` otherwise). Member emails, Slack URLs, Slack bot tokens and webhook headers are never
printed; an error that would name a Slack URL or bot token shows only its last four characters.

`e2ectl --json alert group test` prints
`{"action":"group-test","mode":"token","status_code":200}`; `mode` is `webhook` or `token`.

## Errors And What To Do

| Message                                                       | Code                          | What to do                                                                  |
| ------------------------------------------------------------- | ----------------------------- | --------------------------------------------------------------------------- |
| `... with the same name already exists in the project.`       | `TIR_ALERT_NAME_TAKEN`        | Pick another name.                                                          |
| `One or more monitoring groups are invalid for this project.` | `TIR_ALERT_GROUP_INVALID`     | Pick group ids from `e2ectl alert group list`.                              |
| `<email> is not a member of project <id>.`                    | `TIR_ALERT_GROUP_INVALID`     | Give a project member's email, or ask an Owner to add them.                 |
| `Your role cannot read this project's member list.`           | `TIR_FORBIDDEN`               | Ask a project Owner or Admin to create the group.                           |
| `Alert <id> was not found in this project and location.`      | `TIR_NOT_FOUND`               | Pick an id from `e2ectl alert list`.                                        |
| `Metric "<m>" is not offered for <type> alerts.`              | `USAGE`                       | Use a metric from the table above.                                          |
| `Metric <m> needs --operator and --threshold.`                | `USAGE`                       | Add `--operator` and `--threshold` for that metric.                         |
| `Group <id> sends to a webhook, which the CLI cannot change.` | `TIR_ALERT_GROUP_INVALID`     | Change it in the console, or move the alerts to an email or Slack group.    |
| `Slack refused the test message (status <n>: <reason>).`      | `TIR_ALERT_SLACK_TEST_FAILED` | Check the webhook URL, or the bot token and that the bot is in the channel. |

## Related Guides

- [TIR](./tir.md)
- [TIR inference](./tir-inference.md): `e2ectl endpoint alert`
- [TIR load balancers](./tir-load-balancer.md): `e2ectl load-balancer alert`
- [TIR Auto Scaling Groups](./tir-autoscale-group.md): `e2ectl autoscale-group alert`
- [TIR databases](./tir-database.md): `e2ectl database alert`
- [TIR API tokens](./tir-token.md)
