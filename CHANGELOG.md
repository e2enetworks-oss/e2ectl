# Changelog

All notable changes to this project will be documented in this file.

## [0.10.0](https://github.com/e2enetworks-oss/e2ectl/compare/v0.9.0...v0.10.0) (2026-12-28)


### Features

* add setup agent to teach coding agents to use E2E ([9787528](https://github.com/e2enetworks-oss/e2ectl/commit/97875281ffb6d9ecbfac818d0ef5aff51cc16e79))
* configure sets up TIR, config is now profile ([b2d0940](https://github.com/e2enetworks-oss/e2ectl/commit/b2d09407f4680da554851dac939a90c428bf9e61))
* offer agent setup at the end of configure ([6f9eb6e](https://github.com/e2enetworks-oss/e2ectl/commit/6f9eb6ed81d13a5aa1e38049279e42f814013628))
* TIR commands run as plain e2ectl ([5729d87](https://github.com/e2enetworks-oss/e2ectl/commit/5729d87859295976e200c7a7de6b6a2958f5b6e8))


### Fixes

* clear next steps on clusters that always have login users ([83b85fe](https://github.com/e2enetworks-oss/e2ectl/commit/83b85feb69243c0df1071d7b492b92ef22dc2a6b))
* endpoint create --env no longer hides the API key and token ([18a1156](https://github.com/e2enetworks-oss/e2ectl/commit/18a1156791df2d65fc18b71ad25e1fb081d0ffb6))
* name the MyAccount setup in the refused-key hint, and keep the key file private ([9fa1a86](https://github.com/e2enetworks-oss/e2ectl/commit/9fa1a8697425307ca3f545b15f1863d5f8763279))
* **tir:** a committed training cluster takes the console's end-of-term default ([c8dc9a5](https://github.com/e2enetworks-oss/e2ectl/commit/c8dc9a56e529d53a4c1f9a540a8026b9dec5961d))
* **tir:** a hand-made Slurm partition no longer blocks partition changes ([f3ac3b2](https://github.com/e2enetworks-oss/e2ectl/commit/f3ac3b29669006a90377a576ed500bd1403b5093))
* **tir:** clearer plan tables, configure result and next steps ([a46f420](https://github.com/e2enetworks-oss/e2ectl/commit/a46f420b9c42955dfb80afc69b29cea9504c3a87))
* **tir:** committed creates say what happens at the end of the term, and refusals name the plan ([7b3e5f8](https://github.com/e2enetworks-oss/e2ectl/commit/7b3e5f8294277b4b7cce4454b5f8f16223a679a9))
* **tir:** committed questions name what happens when the term ends ([6e3ef65](https://github.com/e2enetworks-oss/e2ectl/commit/6e3ef659958fdff43a31ee4f10f040bad20e5826))
* **tir:** database schedule refuses --disable with --cron, keeps uncertain writes uncertain ([e83ef7a](https://github.com/e2enetworks-oss/e2ectl/commit/e83ef7a5cff34af34dd83f60d877481599e767da))
* **tir:** end-of-term help and errors describe a plan that cannot renew ([85efded](https://github.com/e2enetworks-oss/e2ectl/commit/85efded74ce41fda629afd94a860803cbeccfbb4))
* **tir:** help of a product not offered in Chennai3 says where it is offered ([11350da](https://github.com/e2enetworks-oss/e2ectl/commit/11350dacefd3db257486106f9d0c8be82f367769))
* **tir:** hints and guides name e2ectl configure, not tir configure ([ed638e5](https://github.com/e2enetworks-oss/e2ectl/commit/ed638e5c59412ea9abace828aeb74e71f0c80b8f))
* **tir:** Kubernetes committed questions name what happens when the term ends ([e8a1f07](https://github.com/e2enetworks-oss/e2ectl/commit/e8a1f07a418b15edb9b67ca38e0cfa52c8645c8b))
* **tir:** node pool create never guesses the new pool ([d9b9c3c](https://github.com/e2enetworks-oss/e2ectl/commit/d9b9c3c2864afd192fd863f667f8ccf73321658b))
* **tir:** training cluster create warns when its security group does not open port 22 ([f4c9a0d](https://github.com/e2enetworks-oss/e2ectl/commit/f4c9a0de44c99b188d5de46793901dbad1b98558))
* **tir:** VMs, snapshots, Kubernetes, VPC and firewalls work in Chennai3 ([7f99f9f](https://github.com/e2enetworks-oss/e2ectl/commit/7f99f9f3831d282d6f1d1f46e0ccd8faf3afe916))
* training-cluster create sends the home SFS and admin keys ([2965f8c](https://github.com/e2enetworks-oss/e2ectl/commit/2965f8c1fec049e602d9fbbb1d9973fc43972bb6))
* **vpc:** create output shows only the ids the console shows ([c3bc79c](https://github.com/e2enetworks-oss/e2ectl/commit/c3bc79c5993806ba6f7cf97b2f121072ff70bc89))


### Internal

* **autoscale-group:** split service.ts by job ([0c70072](https://github.com/e2enetworks-oss/e2ectl/commit/0c700729a00df6556c1d9b01a2dfc6f0932ef373))
* **container:** split service.ts, attach.ts and command.ts by job ([10b5e08](https://github.com/e2enetworks-oss/e2ectl/commit/10b5e08f1a9b8719d0389d56d80b8cbe1545e124))
* **database:** split service.ts and command.ts by job ([cfad855](https://github.com/e2enetworks-oss/e2ectl/commit/cfad855d2820f705a32628d886e97a8f84469511))
* **endpoint:** split service.ts, create.ts and command.ts by job ([aeea571](https://github.com/e2enetworks-oss/e2ectl/commit/aeea571b6c8609ee4a255757f3729118a8b0a8bf))
* **kubernetes:** split service.ts by job ([d5483d7](https://github.com/e2enetworks-oss/e2ectl/commit/d5483d75530ff44c4c385be0f7e111a969f304fd))
* **load-balancer:** split service.ts and command.ts by job ([34bb7ee](https://github.com/e2enetworks-oss/e2ectl/commit/34bb7eed40cea5285d75f734a82118917146994a))
* **load-balancer:** split service.ts by job ([863ce2b](https://github.com/e2enetworks-oss/e2ectl/commit/863ce2bfc6098c34f64e88d885fe8a6aabe6dd42))
* **node:** split service.ts and formatter.ts by job ([262a7f0](https://github.com/e2enetworks-oss/e2ectl/commit/262a7f05d345554bbadfa0a99d5a4ce638480271))
* **tir:** one end-of-term rule for committed cluster plans ([7d3c127](https://github.com/e2enetworks-oss/e2ectl/commit/7d3c1279cf706797cdcfe6db05eda7892cb2fbc0))
* **tir:** plan families come from the plan data ([5dae649](https://github.com/e2enetworks-oss/e2ectl/commit/5dae649561415128cda9ec101eab77558e8f7cf6))
* **tir:** share flag helpers within training cluster and container, and drop leftovers ([1fadd0a](https://github.com/e2enetworks-oss/e2ectl/commit/1fadd0ae0b44bf6860244a7e912f5d931edd0ee6))
* **tir:** split product files, TIR commands run as plain e2ectl, and fixes ([c66ecea](https://github.com/e2enetworks-oss/e2ectl/commit/c66ecea73fefa800d8ea98b6f61e05446805a2fe))
* **training-cluster:** split service.ts and command.ts by job ([d49f61b](https://github.com/e2enetworks-oss/e2ectl/commit/d49f61b37726085c8eb6b04ae171f057c4aa98a6))
* **vector-db:** split service.ts by job ([3e4a621](https://github.com/e2enetworks-oss/e2ectl/commit/3e4a6212dcbd0bf78df57fa3950385ec81bbd783))
* **vm:** split service.ts and attach.ts by job ([5569e90](https://github.com/e2enetworks-oss/e2ectl/commit/5569e904aa8507c174f1e6be9d101c78e6e6133a))
* **volume:** split service.ts by job ([4c5a27b](https://github.com/e2enetworks-oss/e2ectl/commit/4c5a27b9f44dc0a89cb40c4531a0a4055892a5c7))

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
