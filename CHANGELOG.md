# Changelog

All notable changes to this project will be documented in this file.

## [0.7.0](https://github.com/e2enetworks-oss/e2ectl/compare/v0.6.2...v0.7.0) (2026-12-04)


### ⚠ BREAKING CHANGES

* **lb:** lb create --json reports post_commit_behavior in the flag's spelling
* rename ssh-key --label, node --saved-image-template-id and config import context flags
* **json:** put every product list under items
* **node:** add --post-commit-behavior to node create
* **node:** one --json shape for node image create
* **config:** let E2E_API_KEY and E2E_AUTH_TOKEN beat the E2E_PROFILE profile
* **config:** the alias JSON keys and alias error codes are renamed.
* **errors:** scripts that retried on exit 5 for these errors now see exit 1.
* **node,reserved-ip:** scripts that match on the old action values must use the new ones.
* **config:** set-default and remove take the profile as an argument; JSON consumers must read `is_default`.
* **config:** E2E_PROJECT_ID and E2E_LOCATION are no longer read; there is no fallback to the old names.
* **config:** --alias is removed with no shim; use --profile.
* **support-ticket:** support ticket command spellings for 1.0.
* **lb,reserved-ip:** load balancer and reserved IP command spellings for 1.0.
* **dbaas:** DBaaS command spellings for 1.0.
* **image:** image command spellings for 1.0.
* **vpc:** VPC command spellings for 1.0.
* **volume:** volume command spellings for 1.0.
* **node:** the node action and node catalog groups and node snapshot save-image are gone; use the paths above. Scripts that read .nodes from node create --json must read .items.
* MyAccount context in a myaccount block like tir
* every command except `config` now starts with `e2ectl myaccount`, for example `e2ectl myaccount node list`.

### Features

* add `make new-domain <platform>/<product>` ([1d863d6](https://github.com/e2enetworks-oss/e2ectl/commit/1d863d6502514b07b7088ba0df23282d851a82e8))
* agent-friendly errors, --no-input, honest exit codes ([04033fe](https://github.com/e2enetworks-oss/e2ectl/commit/04033fed7bb0bd1e3a9ab719c74563b40cf12b81))
* **cli:** show --json and --no-input on every help page ([d0466cf](https://github.com/e2enetworks-oss/e2ectl/commit/d0466cf31ff1316279dda04d90ae26835e16175f))
* e2ectl configure, myaccount configure, one shared setup for both platforms ([35317ed](https://github.com/e2enetworks-oss/e2ectl/commit/35317ed17fa6f899c5fa66ad41bbb7fa5a5ce187))
* EOS buckets, access keys and bucket access ([30b5f0c](https://github.com/e2enetworks-oss/e2ectl/commit/30b5f0cf22b96a62586a57fe9efc5fcc4b3008d7))
* give saved profiles room for a TIR context ([a337b57](https://github.com/e2enetworks-oss/e2ectl/commit/a337b5740d694168f82ad47a10ffbf5070c4c7b5))
* help at any depth; node and volume snapshots share their text output ([339e0d7](https://github.com/e2enetworks-oss/e2ectl/commit/339e0d78a8a66cdd17f911ea441a8bd9535f0c5d))
* node and volume snapshots: list, create, delete and a safe restore ([775f431](https://github.com/e2enetworks-oss/e2ectl/commit/775f431b44994362c701910f1deb02d81981bcaa))
* node reboot, protect, create --wait, GPU plan filters, upgrade keeps the image ([5e65581](https://github.com/e2enetworks-oss/e2ectl/commit/5e6558111dfeb6d6092256b4ef305440be969d73))
* **node:** add --post-commit-behavior to node create ([04e8e91](https://github.com/e2enetworks-oss/e2ectl/commit/04e8e915c313321391ecefd39e69aa21eff30202))
* one value order for every setting: flag, then environment variable, then profile ([60dd115](https://github.com/e2enetworks-oss/e2ectl/commit/60dd115f26e8d3ba974997d387b7fb21a1bb096b))
* plain tables, 30 second timeout, wait progress, items in node list ([db22bf5](https://github.com/e2enetworks-oss/e2ectl/commit/db22bf517ba06d8b4194d39f43a9dbc6df0c7477))
* tir account list, tir project list and tir configure ([f44e534](https://github.com/e2enetworks-oss/e2ectl/commit/f44e534793cfbc3df4f4e0fa70ed2d6ecfcd645c))
* tir image list and tir plan list ([fdd1cf6](https://github.com/e2enetworks-oss/e2ectl/commit/fdd1cf671d8e5192f98b4c42406a4b68ef9be202))
* volume resize, and ssh-key create returns an identical saved key ([c831e66](https://github.com/e2enetworks-oss/e2ectl/commit/c831e66c450ad61d8b75f794ff7cb682593f7b4a))


### Fixes

* a closed output pipe ends the CLI quietly ([594f7f8](https://github.com/e2enetworks-oss/e2ectl/commit/594f7f8a59e62d555d9707352f7305c9613f756c))
* address review findings on command hints, help and the generator ([d5f1608](https://github.com/e2enetworks-oss/e2ectl/commit/d5f1608c9b18f3041d4ed44bbdd816463c0380c4))
* address the final review findings on command hints and the generator ([fb8c463](https://github.com/e2enetworks-oss/e2ectl/commit/fb8c46396fafe98700da3e298d1333c01bebc3f7))
* address the independent code review findings ([8dc690c](https://github.com/e2enetworks-oss/e2ectl/commit/8dc690c299352c4cd29a95ed10aadb30c2e13f90))
* API errors carry their HTTP status, one confirmation helper, resize asks first ([d97c2d1](https://github.com/e2enetworks-oss/e2ectl/commit/d97c2d18a761c5ea0bdffe15cb5da258429b75da))
* **app,http:** help only inside command groups; no check-first hint after a 429 ([a264edf](https://github.com/e2enetworks-oss/e2ectl/commit/a264edfb49084699e063e48600302e6b81f2f340))
* **app:** prompt when stderr is a terminal; --json on a group is an error; help at any depth ([c6bd91f](https://github.com/e2enetworks-oss/e2ectl/commit/c6bd91fcfa29fc55484204c63e1630d7f172ea4d))
* **config:** let E2E_API_KEY and E2E_AUTH_TOKEN beat the E2E_PROFILE profile ([fde9a2f](https://github.com/e2enetworks-oss/e2ectl/commit/fde9a2f5e2e5c5e031861ef89e7901b1a5031fcd))
* **config:** look profiles up by own key; name a missing profile on update ([164b2cc](https://github.com/e2enetworks-oss/e2ectl/commit/164b2ccf37a095c776190ebc3601dc4c0ba971ec))
* configure keeps the --alias key, bucket names are checked, safer profile lookups ([15ae876](https://github.com/e2enetworks-oss/e2ectl/commit/15ae87626ee760031bcf3ff716a950f81a3194a0))
* **eos,security-group:** exit 1 when a create went through but its result is incomplete ([7c68e9a](https://github.com/e2enetworks-oss/e2ectl/commit/7c68e9ae3184629f3640e49679ae07a70821af67))
* **errors:** exit 1, not 5, when a retry cannot help or a write ran ([bad9fee](https://github.com/e2enetworks-oss/e2ectl/commit/bad9fee58629de9798c8fe59cc8fa0b5bc2faab5))
* harden command hints, make new-domain and the Node 24 CI job ([df117f1](https://github.com/e2enetworks-oss/e2ectl/commit/df117f1712bbc80e07ad5c9b09304e8cd51e0cc0))
* **http:** exit 5 only for reads; mask secrets in unexpected replies ([0ae74f2](https://github.com/e2enetworks-oss/e2ectl/commit/0ae74f2e41a8a11eb501c0f3ff4bbe0a9b7f3dae))
* **lb:** lb create --json reports post_commit_behavior in the flag's spelling ([130dd8c](https://github.com/e2enetworks-oss/e2ectl/commit/130dd8cc2a73cf0215c1316dcb3d3f0192f560ad))
* node snapshot ids are UUIDs and sizes arrive as text ([1488ddd](https://github.com/e2enetworks-oss/e2ectl/commit/1488ddd1bf31b8f8ebafff89a15c96df2090b962))
* **node:** one --json shape for node image create ([a2217c8](https://github.com/e2enetworks-oss/e2ectl/commit/a2217c86f8ef07521b063031da0694d865c681b2))
* **node:** wait errors carry the node id and never exit 5; tolerate a null GPU card ([e1ccf51](https://github.com/e2enetworks-oss/e2ectl/commit/e1ccf51ecb1a954cf1383edc0842e77284b53a70))
* refuse built-in names as platforms and roles, and treat a null node id as detached ([67dc526](https://github.com/e2enetworks-oss/e2ectl/commit/67dc52688abcf2833735cc09e889ea3535451179))
* say "unknown command" instead of "too many arguments" ([1a6f8ff](https://github.com/e2enetworks-oss/e2ectl/commit/1a6f8ffcad2c83c77f15a720902faa36e829972a))
* **scaffold:** generated formatters use buildTable like every product ([ad1e97c](https://github.com/e2enetworks-oss/e2ectl/commit/ad1e97c6942afb9722fb9c271de2962388e0a6cc))
* tighter typo hints, shared folders in the import rule, no overwrites ([bb6f57c](https://github.com/e2enetworks-oss/e2ectl/commit/bb6f57c2d27751129023574dc4342cc47d3f32a2))
* tir plan error keeps the API details as they were ([bf026c4](https://github.com/e2enetworks-oss/e2ectl/commit/bf026c4de70ea933177d67d475f254c235fce4d0))


### Internal

* **cli:** put --profile first on configure and tir project list, group billing flags ([6192f8d](https://github.com/e2enetworks-oss/e2ectl/commit/6192f8d292fbe8f087bf36327c84281e1e0a0a43))
* **config:** --alias is now --profile, add E2E_PROFILE ([3e5666b](https://github.com/e2enetworks-oss/e2ectl/commit/3e5666b69e56915f3b61449dbcdb3a7d58a405e4))
* **config:** E2E_MYACCOUNT_PROJECT_ID and E2E_MYACCOUNT_LOCATION ([0459ca5](https://github.com/e2enetworks-oss/e2ectl/commit/0459ca5331c275c733c8452682cbf9c02c3c6319))
* **config:** positional profile for set-default/remove, is_default ([d08131d](https://github.com/e2enetworks-oss/e2ectl/commit/d08131d102a6c9bb16e882417dfd72a6d0e433a7))
* **config:** say profile, not alias, in --json output and error codes ([7262f7c](https://github.com/e2enetworks-oss/e2ectl/commit/7262f7c46c9dda6ba408f38b8c38538b6edbbde1))
* **dbaas:** engine list, plan list, vpc and public-ip without network ([2a34cef](https://github.com/e2enetworks-oss/e2ectl/commit/2a34cef5f56630bd4f76e4a663102def6c34a563))
* **image:** image update replaces image rename ([8062cbf](https://github.com/e2enetworks-oss/e2ectl/commit/8062cbf2ea5b17030a9efe35d627c19bfd63e00d))
* **json:** put every product list under items ([49b3f28](https://github.com/e2enetworks-oss/e2ectl/commit/49b3f28db0311f3ae462fe27a5efd77280a15e21))
* **lb,reserved-ip:** plan list, vpc attach, --subnet-id, reserve --lb-id ([708b2e1](https://github.com/e2enetworks-oss/e2ectl/commit/708b2e15a10f54351602b087292adbadad87f98f))
* move MyAccount commands under `e2ectl myaccount` ([6ef2ff9](https://github.com/e2enetworks-oss/e2ectl/commit/6ef2ff9c5aca1cbf20ae37b7e8655516b5bf265d))
* MyAccount context in a myaccount block like tir ([9b0b34b](https://github.com/e2enetworks-oss/e2ectl/commit/9b0b34bf502d9ec067e7a3a3c877705c3d1ced8e))
* **node,reserved-ip:** JSON action values follow the command paths ([5feeade](https://github.com/e2enetworks-oss/e2ectl/commit/5feeade85ff0b6f67cd20a62e2debdb786b58318))
* **node:** drop the action and catalog groups ([b5f24f2](https://github.com/e2enetworks-oss/e2ectl/commit/b5f24f2fc49b2786e707812746b7395fa1bac3b1))
* one configure flow for both platforms, one flag spelling ([0c19294](https://github.com/e2enetworks-oss/e2ectl/commit/0c19294c195839e7f021aee85b2c909cbfeb20e6))
* one unknown-command check, and no shared default API address ([783cf46](https://github.com/e2enetworks-oss/e2ectl/commit/783cf460b6a7703e457c594bbf498e5293949eea))
* rename ssh-key --label, node --saved-image-template-id and config import context flags ([81f87a8](https://github.com/e2enetworks-oss/e2ectl/commit/81f87a839750218631fafe2e175932cc77ab9a31))
* run lookups together and check snapshot ids per resource ([9e2b026](https://github.com/e2enetworks-oss/e2ectl/commit/9e2b02680b37b79f9ec72c9efdc012adcd13afe1))
* share waiting code in src/core/waiter.ts ([0ddfc38](https://github.com/e2enetworks-oss/e2ectl/commit/0ddfc382a2b4c68b3bb1d438d951c35e1a5e0769))
* shared input checks, EOS revoke by access key, generator for known platforms ([63ae6bd](https://github.com/e2enetworks-oss/e2ectl/commit/63ae6bd16c55407d940d9b6cff87883d28b70e49))
* simplify the split after a cleanup review ([9254787](https://github.com/e2enetworks-oss/e2ectl/commit/9254787e694b8802474999c8dda61d8dacb9e891))
* simplify the upgrade after review ([9bf5a7f](https://github.com/e2enetworks-oss/e2ectl/commit/9bf5a7fa48d3766fef551cd9402adc2fdba45dab))
* split long load balancer functions ([405ed76](https://github.com/e2enetworks-oss/e2ectl/commit/405ed76e46bee9402ddce3995023ea9a2a678b5f))
* split long node, reserved IP and DBaaS formatters ([13fb6c8](https://github.com/e2enetworks-oss/e2ectl/commit/13fb6c87f08e2debc2182623eaff25395b971fdc))
* split long support ticket functions ([e63240a](https://github.com/e2enetworks-oss/e2ectl/commit/e63240a399388ce43e687d3d4bcb5ca7ef3a6f17))
* **support-ticket:** reply list/create, department list, --category ([a7b944f](https://github.com/e2enetworks-oss/e2ectl/commit/a7b944f0b8efe2f12e6bbf20c906d68a7359d38d))
* tidy after the independent simplify review ([9278acd](https://github.com/e2enetworks-oss/e2ectl/commit/9278acd8beecacc0b95fc8d3c263a6e4db023af9))
* **volume:** plan list, snapshot restore, billing choices ([c1efee8](https://github.com/e2enetworks-oss/e2ectl/commit/c1efee899e780c5df688d1c70b15fe6b48e23ec0))
* **vpc:** plan list and billing choices ([d19e199](https://github.com/e2enetworks-oss/e2ectl/commit/d19e199cb9813037c79cf34aaa23faed90dad11d))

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
