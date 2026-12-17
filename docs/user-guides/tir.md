# TIR

## What This Command Group Does

`e2ectl tir` works with TIR, the E2E AI platform. It uses the same API key and token as
MyAccount. Before most TIR commands can run, you choose three things once: the account, the
project and the location. `tir configure` saves them in your profile, and every later `tir`
command uses them.

## Before You Start

- Run `e2ectl configure` to save your key and token in a profile and choose TIR. `tir configure`
  needs a saved profile; in scripts without one, set `E2E_API_KEY`, `E2E_AUTH_TOKEN` and the
  `E2E_TIR_*` variables instead.
- TIR runs in Delhi, Chennai and Chennai3 (the console calls it Chennai-3). Chennai3 does not have
  every product; see [What Chennai3 Offers](#what-chennai3-offers).

## Common Tasks

### Choose Where TIR Commands Run

Three commands, in order:

```bash
e2ectl tir account list
e2ectl tir project list --account-id <account-id>
e2ectl tir configure --account-id <account-id> --project-id <project-id> --location Chennai
```

No saved profile yet (key and token only in `E2E_API_KEY`/`E2E_AUTH_TOKEN`)? Run
`e2ectl configure --tir-account-id <account-id> --tir-project-id <project-id> --tir-location Chennai`
instead; it saves the profile and the TIR context in one go.

- `tir account list` shows every account your key can work in: your own and any you were invited
  to, with your role and whether TIR is turned on.
- `tir project list` shows the projects in one account.
- `tir configure` checks that the account exists for your key and has TIR, that the project is in
  that account, and that the location is Delhi, Chennai or Chennai3. It saves nothing if a check fails.
  `myaccount configure` works the same way for the MyAccount project and location.

`e2ectl configure` runs the same steps when you choose TIR there. `tir configure` asks for each
value in a terminal (offering what is saved as the default) and takes `--account-id`, `--project-id`
and `--location` in scripts; a missing value fails with a message naming the flag. It saves into
the default profile, or the profile named with `--profile` (or `E2E_PROFILE`). See what is
saved with `e2ectl config list` (the TIR Context column, or `tir` in `--json`).

### Run One Command Somewhere Else

Every `tir` command that works inside a project takes `--account-id`, `--project-id` and
`--location`. They apply to that command only.

### See Images And Plans

Each compute product lists its own images and plans. For containers:

```bash
e2ectl tir container image list
e2ectl tir container plan list --image-version-id <version-id>
```

- `tir container image list` shows one row per image version, and whether it runs on CPU and GPU
  plans. The version id is what a container starts from.
- `tir container plan list` shows CPU, GPU and spot plans with their hourly price and the plan
  ids for hourly and committed billing. Pass `--image-version-id` to see only the plans that fit
  that image. Committed plan ids and prices are in `--json`.

Each `tir container image list --json` item looks like this:

```json
{
  "app": "jupyter_labs",
  "cpu": true,
  "description": "PyTorch 2.8",
  "gpu": true,
  "image_id": 2,
  "image_name": "PyTorch",
  "version": "2.8",
  "version_id": 12
}
```

`version_id` is what `--image-version-id` takes; `app` is `jupyter_labs` for container images and
`vm` for VM images.

Running containers is covered in [TIR containers](./tir-containers.md), full virtual machines
in [TIR VMs](./tir-vm.md), and Kubernetes clusters in [TIR Kubernetes](./tir-kubernetes.md). To run
containers, VMs and endpoints on dedicated GPU nodes your account rents, see
[TIR private clusters](./tir-private-cluster.md).

Each `tir container plan list --json` item looks like this:

```json
{
  "available": true,
  "available_nodes": 6,
  "committed": [{ "days": 30, "plan_id": 2699, "price": 3422 }],
  "currency": "INR",
  "gpu": null,
  "hourly": { "plan_id": 1565, "price": 4.7 },
  "memory": "8GB",
  "name": "C3.8GB",
  "series": "CPU",
  "sku_id": 120,
  "variant": "e2e",
  "vcpu": 4
}
```

GPU plans have `"gpu": { "count": 1, "memory": "80GB", "type": "H100" }`. `available` is
`false` when that plan has no free capacity right now; `available_nodes` is how many nodes are
free, or `null` when the API does not say.

### Set Up Access

SSH keys, security groups, reserved IPs and startup scripts have their own guide:
[TIR access](./tir-access.md).

```bash
e2ectl tir ssh-key create --name laptop --public-key-file ~/.ssh/id_ed25519.pub
e2ectl tir security-group list
e2ectl tir reserved-ip create
e2ectl tir startup-script create --name setup-env --file setup.sh
```

### See Who Has Access

```bash
e2ectl tir project member list
```

- `tir project member list` shows every member of the project, with their name, email and project
  role. It uses the project in the saved TIR context; pass `--project-id` to look at another one.
- Your own access is the row with your email: the `role` there is your project role.

Each `tir project member list --json` item looks like this:

```json
{
  "email": "asha@example.com",
  "id": 7,
  "name": "Asha",
  "role": "ProjectLead"
}
```

A project id you cannot use and a role that cannot read members both exit 1 with `TIR_FORBIDDEN`;
the API does not tell them apart.

### Manage Projects

```bash
e2ectl tir project create --name research-team --description "Model training"
e2ectl tir project update <project-id> --name vision
e2ectl tir project update <project-id> --description ""
e2ectl tir project delete <project-id>
```

- These work in the account from `--account-id`, `E2E_TIR_ACCOUNT_ID` or `tir configure`.
- `tir project create` makes a project that works in every location; the account Owner, its Admins
  and Team Leads are added to it, and so are you. A name is up to 50 letters, digits, underscores and hyphens, and no
  other project in the account may have it. It prints the `tir configure` command that switches to
  the new project.
- `tir project update` changes the name, the description or both; a flag left out keeps the
  project's value, and `--description ""` clears it. Nothing is sent when the values are already
  set (`"changed": false`).
- `tir project delete` deletes the project and **every resource in it, in every location**:
  containers, VMs, endpoints, datasets, training clusters and the rest. It does not refuse while
  resources exist; they are deleted in the background after the command returns, and members lose
  access at once. In a terminal you type the project name to confirm, as in the console; anything
  else cancels. Scripts and `--json` pass `--force`. If your TIR context points at the deleted
  project, it says so: choose another with `e2ectl tir configure`.

`tir project create --json` returns
`{"account_id":1234,"action":"create","items":[{"created_at":"...","description":"Model training","id":44,"name":"research-team"}]}`;
`update` returns `{"action":"update","changed":true,"item":{...},"project_id":44}`, and `delete`
returns `{"action":"delete","cancelled":false,"project_id":44,"waited":false}` with a `warnings`
list when the deleted project is the one in your TIR context.

### Manage Members

```bash
e2ectl tir project member add --email asha@example.com --role project-lead
e2ectl tir project member add --email ravi@example.com --role member --policy <policy-name>
e2ectl tir project member update <member-id> --role project-manager
e2ectl tir project member update <member-id> --policy <policy-name>
e2ectl tir project member remove <member-id>
```

- Roles are `project-lead`, `project-manager` and `member`, as in the console. Leads and managers
  get their access from the role. A `member` needs at least one project policy: pass `--policy`
  with the policy's name as shown under Project Settings > Policies in the console, once per
  policy. Policies are created in the console.
- `tir project member add` adds a user who is already in the account straight away. Any other
  email gets an invitation from E2E; the person joins the account and the project once they accept
  it, so the result says `"invited": true` and has no `member_id` yet. An email that is already a
  member is refused; change that member's access with `member update` instead, or under Identity &
  Access Management (IAM) in the console for an Owner, Admin or Team Lead.
- `tir project member update` changes the role, the policies or both; a flag left out keeps the
  current value, and `--policy` replaces the member's policies. Moving a lead or manager to
  `member` needs `--policy`.
- `tir project member remove` takes away the member's access to the project and its resources.
  SSH keys they attached to resources stay until you remove them. In a terminal you type the
  member's email to confirm; anything else cancels. Scripts and `--json` pass `--force`.
- Owner, Admin and Team Lead rows get their access from the account role and cannot be changed
  here; change them under Identity & Access Management (IAM) in the console. You can give only a
  role below your own project role, and change only members below you; the API refuses the rest
  with `TIR_FORBIDDEN`.

`member add --json` returns
`{"action":"member-add","email":"ravi@example.com","invited":false,"member_id":70,"project_id":91011,"role":"Member"}`;
`member update` returns `{"action":"member-update","changed":true,"item":{...},"project_id":91011}`
with the member row as `member list` shows it, and `member remove` returns
`{"action":"member-remove","cancelled":false,"member_id":7,"project_id":91011}`.

## Which Value Wins

The same order as everywhere else in `e2ectl`: the flag, then the environment variable, then the
saved profile.

| Value    | Flag           | Environment variable | Saved by `tir configure` |
| -------- | -------------- | -------------------- | ------------------------ |
| Account  | `--account-id` | `E2E_TIR_ACCOUNT_ID` | `tir.account_id`         |
| Project  | `--project-id` | `E2E_TIR_PROJECT_ID` | `tir.project_id`         |
| Location | `--location`   | `E2E_TIR_LOCATION`   | `tir.location`           |

TIR never uses the MyAccount project and location (`--project-id` on a `myaccount` command,
`E2E_MYACCOUNT_PROJECT_ID`, `E2E_MYACCOUNT_LOCATION` or the profile's MyAccount defaults).

In CI, set the three `E2E_TIR_*` variables instead of running `tir configure`.

## Examples

```bash
e2ectl --json tir account list
e2ectl --json tir project list --account-id <account-id>
e2ectl --json tir configure --account-id <account-id> --project-id <project-id> --location Delhi
e2ectl --json tir container image list
e2ectl --json tir container plan list --image-version-id <version-id>
e2ectl --json tir project member list
```

`tir configure --json` returns:

```json
{
  "account": { "email": "acme@example.com", "id": 1234, "name": "Acme" },
  "action": "configure",
  "location": "Delhi",
  "platform": "tir",
  "profile": "work",
  "project": { "id": 91011, "name": "research" }
}
```

`e2ectl configure --tir-... --json` returns
`{"action":"configure","profile":"work","platforms":[{"platform":"tir", ...the same keys...}]}`,
one entry per platform set up.

## What Chennai3 Offers

Use `--location Chennai3`, `E2E_TIR_LOCATION=Chennai3` or `tir configure --location Chennai3`. Any
letter case works.

| In Chennai3 | Products                                                                                                                                                                                                    |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Offered     | containers, training clusters, private clusters, SFS, datasets, container registry, models, model endpoints, Token Factory, security groups, reserved IPs, API tokens, SSH keys, startup scripts, alerts    |
| Not offered | VMs and their snapshots, Kubernetes, databases and parameter groups, load balancers, Auto Scaling Groups, TIR VPC, MyAccount VPC IPs (`vpc-ip`), firewalls, Vector Database, PFS, object storage encryption |

A command for a product that is not offered stops before it sends anything, with exit code 2 and the
locations that have it. In Chennai3 an alert rule can watch a container, a training cluster or a
model endpoint, and `reserved-ip reserve` cannot take the address of a VM.

## Errors And What To Do

| Message                                                          | What to do                                                                                                                                                      |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `There is no saved profile to keep this setting in.`             | Run `e2ectl configure --tir-account-id <account-id> --tir-project-id <project-id> --tir-location Chennai`.                                                      |
| `No TIR account chosen.`                                         | Run `e2ectl tir account list`, then pass `--account-id` or run `tir configure`.                                                                                 |
| `No TIR project and location chosen.`                            | Run `e2ectl tir project list`, then `e2ectl tir configure`.                                                                                                     |
| `No TIR <values> given.`                                         | Add every flag the message names, or run the command in a terminal.                                                                                             |
| `TIR account <id> is not one your key can use.`                  | Pick an id from `e2ectl tir account list`.                                                                                                                      |
| `TIR is not turned on for account <id>.`                         | Pick another account, or ask its owner to turn TIR on.                                                                                                          |
| `TIR project <id> was not found in account <id>.`                | Pick an id from `e2ectl tir project list --account-id <id>`.                                                                                                    |
| `<Product> offered in Delhi and Chennai only. ...`               | Add `--location Delhi` or `--location Chennai`. Nothing was sent.                                                                                               |
| `... or Chennai3 is not open to this account.`                   | Run the same command with `--location Delhi`. If that works, ask E2E support to open Chennai3 for the account; if not, ask a project Owner or Admin for access. |
| `TIR could not set the project up in <location> ...`             | No project was created. Run `tir project create` again with another `--location`.                                                                               |
| `Unsupported location`                                           | Use Delhi, Chennai or Chennai3 (any case).                                                                                                                      |
| `TIR does not know image version <id>.`                          | Pick a version id from `e2ectl tir container image list`.                                                                                                       |
| `Project with the same name already exists.`                     | Pick another `--name`; names are unique in an account.                                                                                                          |
| `<email> is already a member of TIR project <id> ...`            | Change their access with `e2ectl tir project member update <member-id>`.                                                                                        |
| `TIR project <id> has no policy named "<name>".`                 | Use a name from the list the error prints, or create the policy in the console.                                                                                 |
| `A project member needs at least one policy.`                    | Add `--policy <name>`, or give a `project-lead` or `project-manager` role.                                                                                      |
| `Member <id> is the account's <role> ...`                        | Change Owner, Admin and Team Lead access under Identity & Access Management (IAM) in the console.                                                               |
| `Your TIR role or policy does not allow this ...`                | Ask a project Owner or Admin for access, or check the project and location.                                                                                     |
| `Exceeded free resource limit of <n>`                            | Stop or delete a running resource, or add a payment method in the console.                                                                                      |
| `Action not allowed due to incomplete KYC` (or unverified email) | Finish KYC or verify your email in the console, then retry.                                                                                                     |
| Any other 403 (`TIR API request failed: ...`)                    | Follow the next step the error prints; suspended, locked or flagged accounts are told to contact E2E support.                                                   |

## Related Guides

- [TIR command reference](./tir-commands.md): every `tir` command in one page
- [TIR containers](./tir-containers.md)
- [TIR VMs](./tir-vm.md)
- [TIR Kubernetes](./tir-kubernetes.md)
- [TIR storage](./tir-storage.md): datasets (with file upload and download), SFS and PFS
- [TIR registry](./tir-registry.md): private container images
- [TIR access](./tir-access.md)
- [TIR training clusters](./tir-training-cluster.md): GPU clusters with Slurm
- [TIR alerts](./tir-alerts.md): email or Slack, by incoming webhook or bot token
- [TIR API tokens](./tir-token.md)
- [TIR Token Factory](./tir-token-factory.md): API keys for models billed by the token
- [TIR vector databases](./tir-vector-db.md): managed Qdrant clusters
- [TIR databases](./tir-database.md): managed PostgreSQL and parameter groups
- [TIR inference](./tir-inference.md): model endpoints, models (with file upload and download),
  model library and external integrations
- [TIR Auto Scaling Groups](./tir-autoscale-group.md)
- [TIR VM snapshots](./tir-vm-snapshots.md)
- [TIR load balancers](./tir-load-balancer.md)
- [TIR firewalls](./tir-firewall.md): a FortiGate for a VPC
- [TIR private clusters](./tir-private-cluster.md): dedicated GPU nodes shared out to projects, to
  run containers, VMs and endpoints on
- [Config](./config.md)
- [Automation cookbook](./automation.md)
