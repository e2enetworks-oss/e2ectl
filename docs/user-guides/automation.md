# Automation Cookbook

This guide turns the same command model from the interactive docs into safer script and CI patterns.

## Start With The Same Mental Model

- discover exact ids first with list commands (including `os list` and `plan list`)
- set up once with `e2ectl configure` (flags only, no prompts), or skip saved profiles and use
  environment variables
- existing MyAccount customers can store defaults once with `profile import --no-input`
- use `--json` when a later step needs machine-readable output
- avoid inline secrets on the command line where they can leak into shell history

## Recipe: Set Up In One Command

The key and token come from the environment; the values come from flags. Giving a platform's flags
sets that platform up:

```bash
E2E_API_KEY=<key> E2E_AUTH_TOKEN=<token> e2ectl configure \
  --tir-account-id <account-id> --tir-project-id <project-id> --tir-location Delhi \
  --myaccount-project-id <project-id> --myaccount-location Chennai
```

## Recipe: No Saved Profile At All

Every command also works from environment variables alone:

```bash
export E2E_API_KEY=<key> E2E_AUTH_TOKEN=<token>
export E2E_MYACCOUNT_PROJECT_ID=<project-id> E2E_MYACCOUNT_LOCATION=Chennai  # MyAccount
export E2E_TIR_ACCOUNT_ID=<account-id> E2E_TIR_PROJECT_ID=<project-id> E2E_TIR_LOCATION=Delhi  # TIR
e2ectl --json myaccount node list
e2ectl --json container image list
```

## Recipe: Pick A Saved Profile Per Job

`E2E_PROFILE` picks the profile when `--profile` is not given, so a job can choose its profile
once:

```bash
export E2E_PROFILE=staging
e2ectl --json myaccount node list
```

`--profile` beats `E2E_PROFILE`, and both beat the saved default. Only a `--profile` profile's key
and token beat `E2E_API_KEY` and `E2E_AUTH_TOKEN`; when those variables are set they win over
the `E2E_PROFILE` profile's key and token (see [Which value wins](./profile.md#which-value-wins)).

## Errors, Exit Codes And Prompts

- With `--json`, results go to stdout and errors go to stderr as JSON:
  `{"error":{"code":"...","message":"...","details":[...],"next_step":"...","exit_code":2}}`.
- When E2E answers with only a generic phrase such as `Bad Request`, the message is the reply's
  error text instead; field errors read `field: message; field2: message`.
- `--json` and `--no-input` never ask a question, even inside a terminal. A command that would ask
  fails instead and names the flag to add, for example `--force` for a delete.
- Every TIR command that raises the hourly cost of something you already have (more workers, nodes
  or VMs that always run, or another plan) asks first and shows the price. A create, start or disk
  resize does not ask about its hourly or storage price. Add `--force` in scripts.
- A command whose stdout is piped still asks on stderr when stdin and stderr are a terminal; use
  `--no-input` or `--json` in scripts.
- Exit codes (every `code` is listed in [Error codes](./error-codes.md)):

| Code | Meaning                                                                                      | Retry?     |
| ---- | -------------------------------------------------------------------------------------------- | ---------- |
| 0    | Success                                                                                      | -          |
| 1    | E2E refused it, the resource is in the wrong state, or a change may have run                 | No, check  |
| 2    | The command is wrong; the CLI stopped before changing anything                               | No, fix it |
| 3    | The key or token was refused or not given (no profile and no `E2E_API_KEY`/`E2E_AUTH_TOKEN`) | No         |
| 4    | Config: the named or default profile is missing, or no account, project or location chosen   | No, set up |
| 5    | Network: a list or get call timed out, was rate limited or failed                            | Yes        |

Only reads exit 5. A create, update or delete that times out or hits a server error may still have
gone through, so it exits 1 and the next step says to check with the matching `list` or `get` command
before running it again. The same goes for `myaccount node create --wait` when the wait fails: the
node exists and is billed, and its id is in the error's `details` as `Node ID: <id>`.
For TIR, once a create or update has gone through, a `--wait` or re-read that fails exits 1 and
the error JSON carries `done_ids: [<id>]` (human output: a `Done: <id>` line). stdout stays empty.
Do not run the change again; check that id with the matching `get`. When a command that takes
several ids stops part way, `done_ids` holds the ones it finished, and it never exits 5.

Answers that retrying cannot change also exit 1, even on a read: something was not found, or a list
was longer than the CLI pages through.

For TIR, a 403 means the key cannot use that account or project, so it exits 1, not 3. Its `code`
says why: `TIR_FORBIDDEN` (your role, policy or location), `TIR_FREE_LIMIT`, `TIR_BLOCKED`,
`TIR_LOCKED` or `TIR_ACCOUNT_STATE` (email, KYC or account status), each with its own next step.
A TIR create, update or delete whose outcome is unknown (a server error, a reply that is not JSON,
a timeout) has the code `TIR_WRITE_UNCERTAIN`.

`--wait-timeout` without `--wait` is an error (exit 2), because the command would not wait.

## Recipe: Capture Discovery Output With `--json`

```bash
e2ectl --json myaccount node os list > os.json
e2ectl --json myaccount node list > nodes.json
e2ectl --json myaccount volume plan list --size <size-gb> > volume-plans.json
```

Human-readable output is best for operators. `--json` is for automation contracts.

## Recipe: GitHub Actions Setup

A TIR job needs no saved profile: the key, the token and the TIR context come from secrets.

```yaml
- name: List TIR containers
  env:
    E2E_API_KEY: ${{ secrets.E2E_API_KEY }}
    E2E_AUTH_TOKEN: ${{ secrets.E2E_AUTH_TOKEN }}
    E2E_TIR_ACCOUNT_ID: ${{ secrets.E2E_TIR_ACCOUNT_ID }}
    E2E_TIR_PROJECT_ID: ${{ secrets.E2E_TIR_PROJECT_ID }}
    E2E_TIR_LOCATION: ${{ secrets.E2E_TIR_LOCATION }}
  run: e2ectl --json container list
```

Keep secrets in the workflow's secret store. Do not echo token values into logs.

## Existing MyAccount Customers

These recipes save a MyAccount profile from a downloaded credential file.

### Recipe: Import A Profile Without Prompts

```bash
e2ectl profile import \
  --file /secure/path/myaccount-config.json \
  --default ci \
  --myaccount-project-id <project-id> \
  --myaccount-location <location> \
  --no-input
```

Use a private file path or a secret-mounted workspace location. Do not paste the raw credential JSON into shared logs.

### Recipe: Stay Non-Interactive In CI

Pass explicit values for every command that might otherwise prompt:

```bash
e2ectl profile import \
  --file /secure/path/myaccount-config.json \
  --default ci \
  --myaccount-project-id <project-id> \
  --myaccount-location <location> \
  --no-input

e2ectl myaccount node create \
  --name <node-name> \
  --plan <plan> \
  --image <image> \
  --project-id <project-id> \
  --location <location>
```

### Recipe: GitHub Actions Setup With A Profile

```yaml
- name: Import e2ectl profile
  env:
    HOME: ${{ runner.temp }}/e2ectl-home
    E2E_CONFIG_JSON: ${{ secrets.E2E_CONFIG_JSON }}
    E2E_MYACCOUNT_PROJECT_ID: ${{ secrets.E2E_MYACCOUNT_PROJECT_ID }}
    E2E_MYACCOUNT_LOCATION: ${{ secrets.E2E_MYACCOUNT_LOCATION }}
  run: |
    mkdir -p "$HOME"
    printf '%s' "$E2E_CONFIG_JSON" > "$HOME/myaccount-config.json"
    e2ectl profile import \
      --file "$HOME/myaccount-config.json" \
      --default ci \
      --myaccount-project-id "$E2E_MYACCOUNT_PROJECT_ID" \
      --myaccount-location "$E2E_MYACCOUNT_LOCATION" \
      --no-input
```

Keep secrets in the workflow's secret store. Do not echo token values into logs.

## Recipe: Build A Catalog-First Provision Flow

```bash
e2ectl --json myaccount node plan list \
  --display-category "<display-category>" \
  --category "<category>" \
  --os "<os>" \
  --os-version "<os-version>" \
  --billing-type hourly > node-plans.json

e2ectl myaccount node create \
  --name <node-name> \
  --plan <plan> \
  --image <image>
```

The exact `plan`, `image`, and committed-plan identifiers should come from the current catalog output.

With `--json`, `node create` puts the created nodes under `items`, the same key every list uses, so `jq '.items[0].id'` reads the new node id.

Every list command puts its rows under `items`. Where one list mixes kinds, a field tells them apart: `vpc plan list` gives each plan a `billing_type` (`hourly` or `committed`), and `lb backend group list` gives each group a `protocol` (`HTTP`, `HTTPS` or `TCP`).

## Recipe: Create A Node From A Saved Image

```bash
# 1. Find the template_id of the saved image
e2ectl --json myaccount image list > images.json

# 2. Create using the same --plan and --image as a regular node create,
#    plus --saved-image-id from the Template ID column
e2ectl myaccount node create \
  --name <node-name> \
  --plan <plan> \
  --image <image> \
  --saved-image-id <template-id>
```

`--image` is the catalog image identifier (e.g. `Ubuntu-24.04-Distro`), the same value used for a regular node create. `--saved-image-id` is the integer `template_id` from `image list` output.

## Recipe: Provision And Inspect A Load Balancer

```bash
# 1. Discover available plans
e2ectl --json myaccount lb plan list > lb-plans.json

# 2. Create an ALB (plan name from plans output)
e2ectl myaccount lb create \
  --name my-alb \
  --plan E2E-LB-2 \
  --frontend-protocol HTTP \
  --port 80 \
  --backend-group-name web \
  --backend-group-protocol HTTP \
  --backend-group-server server-1:10.0.0.1:8080

# 3. List load balancers and capture the id
e2ectl --json myaccount lb list > lbs.json
# { "action": "list", "items": [{ "id": 42, "appliance_name": "my-alb", ... }] }

LB_ID=42

# 4. Inspect backend groups and servers in the full LB detail
e2ectl --json myaccount lb get "$LB_ID" > lb-detail.json

# 5. Add a second server to an existing group
e2ectl myaccount lb backend server add "$LB_ID" \
  --backend-group-name web \
  --backend-group-server server-2:10.0.0.2:8080

# 6. Delete when done
e2ectl myaccount lb delete "$LB_ID" --force
```

The `--json` flag on `lb list` returns an object with `action` and `items`. Each item contains `id`, `appliance_name`, `status`, `lb_mode`, `lb_type`, `public_ip`, `public_ip_reserved`, and `private_ip`.

The `--json` flag on `lb get` returns an object with `action` and `item`. The item has the `lb list` fields plus `lb_port`, `plan_name`, `billing_type`, `price`, `created_at`, `reserved_ip`, `ssl_certificate_id`, `redirect_to_https`, `vpcs` and `backend_groups`. Fields with no value are `null`. `lb_port` and `price` are strings, as the API sends them. It never includes the raw API object or secret values.

```json
{
  "action": "get",
  "item": {
    "appliance_name": "my-alb",
    "backend_groups": [
      {
        "balance": "roundrobin",
        "check_url": "/",
        "domain_name": "",
        "http_check": false,
        "name": "web",
        "port": null,
        "protocol": "HTTP",
        "servers": [
          {
            "backend_ip": "10.0.0.1",
            "backend_name": "server-1",
            "backend_port": 8080
          }
        ]
      }
    ],
    "billing_type": "hourly",
    "created_at": "2026-01-01T00:00:00Z",
    "id": 42,
    "lb_mode": "HTTP",
    "lb_port": "80",
    "lb_type": "external",
    "plan_name": "E2E-LB-2",
    "price": "2.5",
    "private_ip": null,
    "public_ip": "203.0.113.10",
    "public_ip_reserved": false,
    "redirect_to_https": false,
    "reserved_ip": null,
    "ssl_certificate_id": null,
    "status": "RUNNING",
    "vpcs": []
  }
}
```

Each entry in `backend_groups`, and in the `items` of `lb backend group list`, has the same keys: `name`, `protocol` (`HTTP`, `HTTPS` or `TCP`), `balance`, `servers` (each with `backend_name`, `backend_ip` and `backend_port`), `port` (TCP groups only), and `http_check`, `check_url` and `domain_name` (HTTP and HTTPS groups only). A key that does not apply to the group's protocol is `null`.

## Recipe: Run A TIR Container, Use It And Delete It

The plan is billed while the container runs, and workspace above the free size is billed until you
delete the container, so set up the cleanup as soon as the id is known:

```bash
#!/usr/bin/env bash
set -euo pipefail

# Pick these once with `e2ectl container image list`, `e2ectl container plan list
# --image-version-id <id>` and `e2ectl ssh-key list`.
: "${IMAGE_VERSION_ID:?}" "${PLAN_ID:?}" "${SSH_KEY_ID:?}"

# 1. Create it and keep the id
CONTAINER_ID=$(e2ectl --json container create --name ci-train \
  --image-version-id "$IMAGE_VERSION_ID" --plan-id "$PLAN_ID" \
  --ssh-key-id "$SSH_KEY_ID" | jq -r '.items[0].id')

# 2. Delete it when the script ends, also after a failure
trap 'e2ectl container delete "$CONTAINER_ID" --force' EXIT

# 3. Wait up to 20 minutes until it is ready
STATUS=
for _ in $(seq 80); do
  CONTAINER=$(e2ectl --json container get "$CONTAINER_ID")
  STATUS=$(jq -r '.item.status' <<<"$CONTAINER")
  [ "$STATUS" = ready ] && break
  sleep 15
done
if [ "$STATUS" != ready ]; then
  echo "Container $CONTAINER_ID is $STATUS after 20 minutes, not ready." >&2
  exit 1
fi

# 4. Use it. nvidia-smi needs a GPU plan.
ssh "root@$(jq -er '.item.ssh.host' <<<"$CONTAINER")" nvidia-smi
```

`create --wait` waits in one step, but then the script learns the id only after the wait.

## Recipe: Keep Cleanup Explicit

Destructive commands should stay obvious and targeted:

```bash
e2ectl myaccount reserved-ip delete <ip-address> --force
e2ectl myaccount volume delete <volume-id> --force
e2ectl myaccount vpc delete <vpc-id> --force
e2ectl myaccount ssh-key delete <ssh-key-id> --force
```

Prefer recording the ids you create so teardown steps know exactly what to delete.

## Safety Checklist

- never commit credential files or saved profiles
- never paste raw config JSON into issues or chat
- redact `api_key`, `auth_token`, project ids, and exact resource ids before sharing logs broadly
- keep screenshots focused on the command behavior, not the full terminal history

## Related Guides

- [Quickstart](./quickstart.md)
- [Profiles](./profile.md)
- [Node](./myaccount-node.md)
- [Load Balancer](./myaccount-load-balancer.md)
- [TIR containers](./tir-containers.md)
- [Troubleshooting](./troubleshooting.md)
