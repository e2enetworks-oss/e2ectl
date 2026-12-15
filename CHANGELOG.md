# Changelog

All notable changes to this project will be documented in this file.

## [0.9.0](https://github.com/e2enetworks-oss/e2ectl/compare/v0.8.0...v0.9.0) (2026-12-15)


### Features

* TIR Containers: `tir instance` is now `tir container`. The old command prints the new name and exits 2. In JSON, `instance_id` is now `container_id` and the resource type `instance` is now `container`; error codes `TIR_INSTANCE_*` are now `TIR_CONTAINER_*`; `tir reserved-ip reserve --instance-id` is now `--container-id`.
* TIR model endpoints: create, update, upgrade, start, stop and delete, with `--wait`; scale replicas and set autoscaling; configure async invocation; read logs, access logs and metrics; attach security groups, alerts and a VPC IP.
* TIR model repositories and the model library, plus Hugging Face and Weights & Biases integrations.
* TIR databases: create, start, stop, restart, resize, relaunch and delete; manage users, replicas, extensions, the IP allowlist and VPC; take snapshots by hand or on a schedule. Parameter groups hold database settings.
* TIR vector databases: create, resize, start, stop and delete; manage collections and snapshots; read metrics and credentials.
* Token Factory: list models, manage API keys (create, block, unblock and delete) and read usage analytics.
* TIR autoscale groups: create, resize, start, stop and delete; set scaling schedules; read nodes, activity and metrics; attach SSH keys, security groups, a VPC, alerts and a load balancer.
* TIR load balancers: backend groups, routing rules, domains and certificates; read logs and metrics; attach security groups and alerts.
* TIR VM snapshots: `tir vm snapshot` creates, updates, restores and deletes snapshots and sets a snapshot schedule.
* TIR firewalls and private clusters.
* TIR projects: create, update and delete projects and manage their members.
* Training clusters: Slurm configuration, partitions, logs, security groups and reserved IPs, and reconfigure.
* Datasets: list, upload and download objects with `tir dataset object`.
* Containers and model endpoints attach and detach a VPC IP.
* Deleting a resource asks you to type its name. `--force` skips the question.
* `tir vm stop` asks before stopping a VM with local NVMe storage, because the data on it is erased.

### Fixes

* `tir container startup-script detach` refuses a script that is not attached (exit 2) instead of reporting it detached.
* `tir token create` reports `TIR_TOKEN_SETUP_FAILED` when API access cannot be set up, and nothing is created.
* `tir alert list` and `tir alert get` show resource types as `endpoint`, `load-balancer`, `autoscale-group`, `database` and `container`.
* `myaccount support-ticket` works with SOC and Abuse tickets (`get`, `timeline`, `reply list` and `reply create`), and `create` sends a ticket to the team its `--category` belongs to. `department list`, `--department-id`, `--priority-ticket` and `--channel` are removed. `create --json` reports `ticket.id: null` when the reply has no ticket id.
* `myaccount security-group create|update --rules-file` refuses fields other than `rule_type`, `protocol_name`, `port_range`, `network`, `network_cidr`, `network_size` and `description` with `INVALID_RULES_FILE`.

## [0.8.0](https://github.com/e2enetworks-oss/e2ectl/compare/v0.7.0...v0.8.0) (2026-12-08)


### Features

* TIR Instances (Containers): create, start, stop, restart, resize and upgrade, with `--wait`; attach SSH keys, reserved and public IPs, security groups, datasets, SFS, PFS, startup scripts and alerts; read logs, events and metrics; save and restore images.
* TIR virtual machines and VPCs: the full VM lifecycle, including relaunch, plus VPC attachment and the same attachments as instances.
* Kubernetes: create and delete clusters, manage node pools and reserved IPs, read metrics, and merge the kubeconfig (a backup is kept first).
* Training clusters (Slurm): create, resize, restart, terminate and delete; manage nodes and jobs; attach storage and SSH keys.
* Storage: datasets, SFS, PFS and container registries, with repositories, tags and digest-pinned images. Credentials print only through `credential get`.
* Access and networking: SSH keys, security groups, reserved IPs, startup scripts, alerts with notification groups, and API tokens.
* `tir project member list` shows who can access a project and with which role.
* Each product lists its own plans and images, for example `tir instance plan list` and `tir kubernetes version list`.
* Long-running commands take `--wait` and `--wait-timeout`. If a step after a create or resize fails, the new resource's id is still reported and the command exits 1.

### Fixes

* `ssh-key create` refuses a private key on both platforms, including PuTTY and UTF-16 files.
* Passwords, API keys and tokens are hidden in API response previews, even when the preview is cut off.
* `myaccount lb get --json` always returns every key (null when the API leaves one out), and an HTTP backend group without servers reads as empty.
* Any command group typed on its own shows its help.
* The `configure` hint keeps the profile name you used.

## [0.7.0](https://github.com/e2enetworks-oss/e2ectl/compare/v0.6.2...v0.7.0) (2026-12-04)


### Changes

* Every MyAccount command now starts with `e2ectl myaccount`, for example `e2ectl myaccount node list`. Typing the old form names the new one.
* One spelling per concept: `<product> plan list`, `node os list` and `dbaas engine list`; node actions are direct (`node reboot <id>`, `node volume attach <id> --volume-id <id>`); flags that point at another resource end in `-id`; billing flags are the same on every product (`--billing-type`, `--committed-plan-id`, `--post-commit-behavior auto-renew|hourly`).
* `--alias` is now `--profile`, with `E2E_PROFILE`; `config set-default <profile>` and `config remove <profile>` take the name directly; MyAccount environment variables are `E2E_MYACCOUNT_PROJECT_ID` and `E2E_MYACCOUNT_LOCATION`. Profiles saved by 0.6 keep their key and token; run `e2ectl myaccount configure` once to choose the project and location again.
* `--json`: every list is under `items`, keys are snake_case, `action` values match the command, and profiles are reported as `profile` and `name`.
* Exit code 5 now means only "a read failed and is safe to retry". A create, update or delete that may have gone through exits 1.

### Features

* TIR: list accounts, projects, images and plans, and choose where TIR commands run with `e2ectl tir configure`.
* One setup for both platforms with `e2ectl configure`.
* EOS object storage: create buckets and access keys, and control which key can use which bucket.
* Node and volume snapshots with restore to a new image or volume, and `volume resize` to grow a volume.
* Nodes: reboot, deletion protection, `create --wait`, GPU, vCPU and RAM plan filters, and a renewal choice for committed billing; `upgrade` keeps the image.
* For scripts and AI agents: JSON errors on stderr, `--no-input`, documented exit codes, and global flags shown on every help page.
* `ssh-key create` returns the saved key when an identical one exists.

### Fixes

* The API key and token are hidden in every API error.
* Questions go to stderr, so piping output to `jq` no longer hides them.
* `help` works at any depth, and `--json` on a command group returns a JSON error instead of help text.
* `lb create` now sends the security group it is given.
* Plan listings no longer fail when E2E returns no GPU details for a CPU plan.

## [0.6.2](https://github.com/e2enetworks-oss/e2ectl/compare/v0.6.1...v0.6.2) (2026-06-04)


### Features

* Raise, track, and resolve MyAccount support tickets without leaving the terminal.

## [0.6.1](https://github.com/e2enetworks-oss/e2ectl/compare/v0.6.0...v0.6.1) (2026-05-06)

### Improvements

- DBaaS list and get output now show the database name and username, making it easier to identify databases and copy connection details into scripts or runbooks.

## [0.6.0](https://github.com/e2enetworks-oss/e2ectl/compare/v0.5.0...v0.6.0) (2026-05-06)

### New Features

- Manage DBaaS from the terminal: discover engines and plans, create databases, view connection details, reset passwords, manage network access, and delete databases without opening the MyAccount UI.
- Operate load balancers from the CLI: create public or internal load balancers, configure billing and routing, manage backends, attach VPCs, reserve public IPs, and update or delete load balancers as your application changes.
- Find SSL certificate IDs with `e2ectl ssl list` and use them directly when creating or updating HTTPS load balancers.
- Use the new DBaaS, load balancer, and SSL guides for copy-ready examples across interactive workflows and automation.

## [0.5.0](https://github.com/e2enetworks-oss/e2ectl/compare/v0.4.0...v0.5.0) (2026-04-26)

### Added

- Saved image workflows:
  - `e2ectl image list`
  - `e2ectl image rename`
  - `e2ectl image delete`
  - `e2ectl node action save-image`
- Saved-image node launches via `e2ectl node create --saved-image-template-id`, while keeping catalog `--plan` and `--image` validation explicit.
- Saved-image user documentation covering discovery, reuse, automation, and first-node workflows.

### Fixed

- Cleaned README badge links and saved-image guide formatting.
- Tightened test type assertions for undefined values.
- Hardened volume and VPC service/formatter edge cases.

## [0.4.0](https://github.com/e2enetworks-oss/e2ectl/compare/v0.3.0...v0.4.0) (2026-04-16)

### Added

- Project commands for listing, creating, and starring or unstarring MyAccount projects.
- Reserved IP commands for listing, reserving, attaching, detaching, and deleting public IP allocations.
- Security group commands, including node attach and detach workflows.
- Node upgrade support and explicit public IP detach actions.

## [0.3.0](https://github.com/e2enetworks-oss/e2ectl/compare/v0.2.0...v0.3.0) (2026-04-10)

### Features

- Volume, VPC, and SSH key management commands for create, list, get, and delete workflows.
- Catalog-driven node discovery and richer node action support, including power, image save, and attachment flows.
- Deterministic `--json` output across the main operator workflows for automation and scripting.

### Changed

- Adopted the scoped npm package name `@e2enetworks-oss/e2ectl`.
- Standardized auth and default context handling around saved profiles, alias defaults, and explicit overrides.
- Raised the supported runtime baseline to Node.js 24.

### Fixed

- Hardened config resolution and stale-default handling when environment credentials are complete.
- Centralized and softened MyAccount API error handling for more predictable CLI behavior.
- Tightened validation around node billing and discovery flows.
- Improved CI and release hardening, including integration-gated `develop` merges, coverage reporting, and npm publishing setup.

## [Unreleased]

## [0.2.0] - 2026-04-02

### Added

- Config profile management for importing credentials, listing profiles, and setting default project and location context.
- Node lifecycle commands for listing, inspecting, creating, and deleting MyAccount nodes.
- Catalog-driven node discovery for operating systems, hourly plans, committed billing options, optional family filtering, clearer E1 custom-storage output, and valid plan/image combinations.
- Node action commands for power control, image save, and SSH key, volume, and VPC attachment workflows.
- Block storage volume, VPC, and SSH key management commands.
- Deterministic `--json` output for automation and scripting.
