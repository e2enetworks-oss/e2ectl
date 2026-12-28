# Changelog

All notable changes to this project will be documented in this file.

## [0.10.0](https://github.com/e2enetworks-oss/e2ectl/compare/v0.9.0...v0.10.0) (2026-12-28)


### Changes

* TIR commands run as plain `e2ectl`, for example `e2ectl vm list`. The old `e2ectl tir ...` form still works. MyAccount commands keep starting with `e2ectl myaccount`.
* `e2ectl configure` sets up TIR without asking for a platform. Existing MyAccount customers add `--platform myaccount`.
* `e2ectl config` is now `e2ectl profile`. Typing `config` names the new command.

### Fixes

* Training cluster create works again: it needs at least one `--sfs-id`, and the first one holds home directories (`--home-sfs-id` picks another). On images with an admin user, SSH keys go to that user.
* `endpoint create`, `clone` and `update` with `--env` no longer report a missing API key and token.
* VMs, snapshots, Kubernetes, VPCs and firewalls work in Chennai 3. Help for a product not offered there says where it is offered.
* A committed plan that cannot renew follows the console at the end of its term: it moves to hourly billing when an hourly plan exists, and is deleted otherwise. Creates and questions say which will happen, and refusals name the plan.
* Training cluster and Auto Scaling Group create warn when the security group does not open port 22.
* A Slurm partition made outside the CLI no longer blocks partition changes.
* `kubernetes node-pool create` reports an unknown outcome instead of guessing which pool is new.
* `database snapshot schedule update` refuses `--disable` with `--cron` or `--retention` instead of dropping them.
* Training clusters that always have login users explain why their home SFS stays attached, and `login disable` refuses before sending anything.
* When the API refuses a key, MyAccount commands name `e2ectl configure --platform myaccount`.
* `vpc create` shows only the ids the console shows; `--json` still has both.

## [0.9.0](https://github.com/e2enetworks-oss/e2ectl/compare/v0.8.0...v0.9.0) (2026-12-21)


### Features

* Model endpoints: deploy from the model catalogue, your model repositories or a custom container; autoscaling, async queues, workers, logs, metrics and VPC IPs. `tir model-library` lists the catalogue, and `tir model` manages model repositories and their files.
* Databases and parameter groups: create, resize, replicas, snapshots and their schedule, VPC, users, allowlists, extensions, metrics and alerts.
* Vector databases, load balancers (backend groups, rules, custom domains, certificates, logs and metrics), Auto Scaling Groups, firewalls and Token Factory.
* Private clusters: plans, create, node allocation and delete; run containers, VMs, endpoints and training clusters on them.
* Training clusters: health checks (run, schedule and results), metrics, Slurm configuration, partitions, logs, login users, VPC, VPC IPs, alerts, security groups and reserved IPs.
* VMs: snapshots with a schedule, launch from a snapshot, and startup scripts.
* Projects: create, update and delete them, and manage their members. External integrations for Hugging Face, GitHub and Weights & Biases tokens.
* Dataset and model repository files: list, upload, download and delete; empty a bucket.
* VPC IPs: reserve and release them, and attach them to containers, endpoints and training clusters.
* Chennai 3 works with every TIR command.
* Help marks required flags, names every missing one, and says where each id comes from.

### Fixes

* A change that adds cost asks first and shows the price, for example more nodes, more workers or a higher plan. `--force` skips the question.
* Deletes that ask for the name in the console ask for it in the CLI too. `--force` skips the question.
* Exit codes follow one rule: 2 means the CLI refused and sent nothing, 1 means E2E refused or a change may have run, and 5 means a read failed and is safe to retry. Every error code is documented.
* Keeping a public IP on delete or reserve names the monthly charge, and says when a failure can leave the IP reserved and billed.
* `--wait-timeout` without `--wait`, and other bad flags, are refused before anything is sent.
* An allowlist or firewall source such as `203.0.113.4/0` is refused; only `0.0.0.0/0` means anyone.
* Downloads on Windows stay inside the chosen folder.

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
