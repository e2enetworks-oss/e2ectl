# Troubleshooting

Use this guide when a quickstart, workflow, or command guide stops being predictable.

## Authentication And Import Problems

Symptoms:

- `profile import` rejects the file
- commands report missing auth fields
- the wrong account appears to be active

Checks:

- confirm the credential file came from MyAccount API & IAM
- rerun `e2ectl profile list` and make sure the expected profile exists
- if you exported `E2E_API_KEY` or `E2E_AUTH_TOKEN`, they win over the default profile and over the `E2E_PROFILE` profile; pass `--profile` (or unset them) to use a saved profile's key and token instead (see [Which value wins](./profile.md#which-value-wins))

Fixes:

- re-import the credential file with `e2ectl profile import --file <path>`
- if you need a clean replacement, use `--force` during import
- remove an outdated profile with `e2ectl profile remove <profile>`

## Missing Project Or Location Context

Symptoms:

- project-scoped commands complain about missing `project_id` or `location`
- one command works, but the next one suddenly needs more flags

Checks:

- `e2ectl myaccount project` commands use the same key and token but need no project or location.
  `e2ectl project` (TIR) needs a TIR account: `--account-id`, `E2E_TIR_ACCOUNT_ID` or
  `e2ectl configure`.
- most other command families do need project and location context
- `--project-id` and `--location` override environment variables and saved defaults

Fixes:

- save the TIR account, project and location with `e2ectl configure` (existing MyAccount
  customers: `e2ectl myaccount configure`)
- pass `--project-id <project-id> --location <location>` explicitly for one-off commands
- verify that your default profile is the one you expect with `e2ectl profile list`

## Catalog And Plan Validation Errors

Symptoms:

- `myaccount node create`, `myaccount node upgrade`, `myaccount volume create`, or
  `myaccount vpc create` reject an id
- committed billing options fail validation

Checks:

- rerun the matching discovery command
- use the exact `plan`, `image`, `committed-plan-id`, or billing option from the newest output
- if the plan is `E1` or `E1WC`, make sure `myaccount node create` also includes `--disk <size-gb>`

Fixes:

- use `e2ectl myaccount node plan list ...` before node create or upgrade
- use `e2ectl myaccount volume plan list` before volume create
- use `e2ectl myaccount vpc plan list` before VPC create

## TIR Errors

Every TIR error has a `code` and a next step. The [TIR guide](./tir.md#errors-and-what-to-do) covers
the account, project and location errors, and each product guide has its own table, for example
[TIR containers](./tir-containers.md#errors-and-what-to-do),
[TIR VMs](./tir-vm.md#errors-and-what-to-do) and
[TIR Kubernetes](./tir-kubernetes.md#errors-and-what-to-do). [Error codes](./error-codes.md) lists
every code.

## Load Balancer Errors

These are MyAccount load balancer errors (`e2ectl myaccount lb`).

### LOAD_BALANCER_PLAN_NOT_FOUND

Symptom: `Load balancer plan "<plan>" was not found.`

Fix: Run `e2ectl myaccount lb plan list` and copy a name from the Plan column, for example `E2E-LB-2`.

### NLB_SINGLE_BACKEND_GROUP

Symptom: `NLB <id> already has a backend group. NLB supports only one backend group.`

Cause: You ran `backend group add` on an NLB that already has a backend group. NLBs support exactly one backend group.

Fix: Use `e2ectl myaccount lb backend server add <lbId>` to add a server to the existing group instead of creating a new one.

### LAST_BACKEND_GROUP_NOT_DELETABLE

Symptom: `Backend group "<name>" is the last backend group on load balancer <id>. Keep at least one backend group attached.`

Cause: You tried to delete the only remaining backend group on a load balancer. The API requires at least one backend group to exist.

Fix: Either add another backend group first (`e2ectl myaccount lb backend group add <lbId>`), or delete the entire load balancer with `e2ectl myaccount lb delete <lbId> --force` if you no longer need it.

### LAST_BACKEND_SERVER_NOT_DELETABLE

Symptom: `Server "<name>" is the last server in backend group "<group>". Keep at least one server attached.`

Cause: You tried to delete the only remaining server in a backend group. The API requires at least one server per backend group.

Fix: Either add another server first (`e2ectl myaccount lb backend server add <lbId>`), or delete the entire backend group with `e2ectl myaccount lb backend group remove <lbId> <groupName>` if you no longer need the group.

### BACKEND_SERVER_DUPLICATE_NAME

Symptom: `A server named "<name>" already exists in backend group "<group>".`

Cause: You tried to add a backend server with a name that already exists in the group. Server names must be unique within a backend group.

Fix: Use a unique server name instead. Each server in a backend group needs a distinct name.

### BACKEND_GROUP_EXISTS

Symptom: `Backend group "<name>" already exists on load balancer <id>.`

Cause: You tried to create a backend group with a name that already exists on this load balancer.

Fix: Use a different backend group name, or add servers to the existing group with `e2ectl myaccount lb backend server add <lbId>`.

### BACKEND_GROUP_NOT_FOUND and BACKEND_SERVER_NOT_FOUND

Symptom: `Backend group "<name>" not found on load balancer <id>.` or `Server "<name>" was not found in backend group "<group>" on load balancer <id>.`

Cause: The backend group or server name you specified does not exist on this load balancer.

Fix: Run `e2ectl myaccount lb backend group list <lbId>` to see current backend groups and their servers. Use the exact name from the output.

### BACKEND_SERVER_AMBIGUOUS

Symptom: `Multiple servers named "<name>" were found in backend group "<group>".`

Cause: More than one backend server in the group has the same name. The CLI cannot determine which one to remove.

Fix: Rename duplicate backend servers before removing one by name. Use unique names when adding servers.

### RESERVE_IP_NOT_FOUND / RESERVE_IP_NOT_AVAILABLE

Symptom: `Reserved IP <ip> was not found in your reserved IP inventory.` or `Reserved IP <ip> is not available.`

Cause: The reserved IP you specified does not exist in your account, or it is already attached to another resource.

Fix: Run `e2ectl myaccount reserved-ip list` to find an unattached reserved IP with `Reserved` or `Available` status. Use the exact `ip_address` from the output. Only unattached reserved IPs can be assigned to a load balancer.

### LOAD_BALANCER_PUBLIC_IP_ALREADY_RESERVED

Symptom: `Load balancer <id> public IP is already reserved.`

Cause: The load balancer's public IP has already been reserved, so the reserve operation is unnecessary.

Fix: Run `e2ectl myaccount lb get <lbId>` to confirm the IP status. If the IP shows `(Reserved)`, no further action is needed.

### RESERVE_IP_REQUIRES_EXTERNAL_LB

Symptom: `Reserved public IPs can only be attached to external load balancers.`

Cause: You tried to reserve the public IP of an internal load balancer. Internal LBs do not have public IPs.

Fix: This command only works on external load balancers (`--lb-type external`). Check with `e2ectl myaccount lb get <lbId>` to confirm the LB type.

## Attachment And Identifier Mix-Ups

Symptoms:

- attach or detach commands fail even though the resource exists
- the CLI accepts one id shape in create output and another in later commands

Checks:

- MyAccount reserved IP commands expect the exact `ip_address`
- MyAccount volume attach and detach use the volume id from `myaccount volume list` or
  `myaccount volume get`
- MyAccount VPC commands use the canonical VPC id, which is the `network_id`
- MyAccount security-group and SSH-key attach flows use the ids returned by their list or get
  commands

Fixes:

- copy ids directly from the matching list, get, or create output
- prefer `--json` for scripts so a later step can consume the exact id field

## Non-Interactive And Automation Failures

Symptoms:

- CI hangs waiting for input
- a script behaves differently from an interactive terminal

Checks:

- `profile import` needs `--no-input` when prompts are not allowed
- scripts should pass explicit defaults instead of relying on an interactive selection
- commands that change state may need `--force` when the workflow intentionally skips confirmation

Fixes:

- use the patterns in the [automation cookbook](./automation.md)
- make sure the script sets the same `HOME`, saved profile, and default context for every step that relies on local config

## Safe Debug Output

Before sharing output in issues or chat:

- redact `api_key`, `auth_token`, and any downloaded credential file contents
- consider redacting project ids, node ids, volume ids, VPC ids, security-group ids, SSH key ids, and reserved IPs when the audience does not need them
- keep screenshots cropped to the failing command and the minimal surrounding context

If you need to share machine-readable output, prefer a redacted `--json` sample over a full terminal transcript.
