# TIR inference

Manage TIR inference: browse the public model catalogue, import your own model, and
deploy and run model endpoints. Offered in Delhi, Chennai and Chennai3.

Run `e2ectl configure` first, or pass `--account-id`, `--project-id` and
`--location` on each command.

## What you can do

- Browse the public model catalogue with `e2ectl model-library`.
- Import your own model repository with `e2ectl model`.
- Connect your Hugging Face, GitHub or Weights & Biases account as an External Integration with `e2ectl external-integration`.
- Deploy and manage model endpoints with `e2ectl endpoint`.

## Browse the catalogue

```bash
e2ectl model-library list
e2ectl model-library get llama-3-1-8b-instruct
```

`list` shows each model's slug, which `get` takes, with its parameter count, context
window and smallest GPU memory footprint. `get` prints the Hugging Face id
(`hf_model_id`), whether the model needs a Hugging Face external integration, and the GPU sizes
it fits; its `--json` `hardware` lists only GPU plans. It also prints three next steps:
`e2ectl endpoint framework list`, `e2ectl endpoint plan list --framework vllm` and
`e2ectl external-integration list --type hugging-face`; there is no copy-paste deploy command.

## Import your own model

```bash
e2ectl model create --name support-bot --storage-type new
e2ectl model object upload 77 --file ./config.json --folder weights/
e2ectl model object list 77 --prefix weights/
```

`model object upload` sends one file of up to 5 GB, under `--folder` (default: the top
of the bucket); a file with the same name is replaced. Model storage is billed at the
Object Storage rate. Check the files are there with `model object list` before you
deploy with `--model-id`. E2E refuses an endpoint whose repository path has no files.

For model weights over 5 GB, or a whole folder, use `mc` or any S3 tool.
`credential get` prints the bucket endpoint, bucket, access key and secret key for
them. It is the only command that prints those keys.

```bash
e2ectl model credential get 77
e2ectl model object download 77 --object-name weights/config.json --destination ./config.json
e2ectl model object delete 77 --object-name weights/config.json
```

`object download` never replaces a local file unless you pass `--force`. `object delete`
asks first (pass `--force` in scripts) and checks that the name is in the bucket before
and after, so a wrong name fails with `TIR_NOT_FOUND`. On a terminal, uploads and
downloads show progress on stderr; the temporary links they use are never printed.

For an external bucket, pass the secret from a file, never on the command line:

```bash
e2ectl model create --name shared --storage-type external --bucket acme-bucket \
  --access-key AKIA... --secret-key-file ./bucket-secret
```

## External Integrations

An external integration stores a Hugging Face, GitHub or Weights & Biases token for the
project. An endpoint that serves a Hugging Face model needs a Hugging Face
external integration, and for a gated model such as `meta-llama/Llama-3.1-8B-Instruct` its
token must have access to that model.

```bash
e2ectl external-integration create --type hugging-face --name hf-gated --token-file ./hf-token
e2ectl external-integration create --type github --name ci-repos --token-file ./github-token
e2ectl external-integration create --type weights-biases --name wandb-runs \
  --wandb-username acme --wandb-project llm-finetune --token-file ./wandb-key
e2ectl external-integration list --type hugging-face
```

The token is never a flag value. Pass `--token-file` with a file that holds it, or
`--token-file -` to pipe it in; on a terminal, leave the flag out to be asked with
hidden input. With `--json` or `--no-input` the file is required. The CLI never
prints the token, and `list` shows only the id, name and type.

E2E checks the token with Hugging Face, GitHub or W&B before saving it, and
refuses a token they reject. A W&B project must already exist for that
username. Names use lowercase letters, digits and dashes, up to 30 characters,
start with a letter, and must be unique in the project, including deleted
external integrations.

```bash
e2ectl external-integration update 812 --token-file ./hf-token
e2ectl external-integration update 813 --name wandb-runs-2 --wandb-username acme --token-file ./wandb-key
e2ectl external-integration delete 812
```

`update` renames an external integration or replaces its token; the token is always
needed again because E2E checks it on every update. Only Hugging Face and
Weights & Biases external integrations can be updated: for GitHub, create a new one and
delete the old one. `delete` asks you to type the integration name, as the console does; any
other answer cancels (`--force` skips the question and is
required with `--json` or `--no-input`). Check that no endpoint or job still uses the external
integration before you delete it.

## Deploy an open-source model

```bash
e2ectl endpoint framework list
e2ectl endpoint plan list --framework vllm
e2ectl external-integration list --type hugging-face
e2ectl endpoint create --name qwen-chat --framework vllm \
  --framework-version-id <framework-version-id> --hugging-face-id Qwen/Qwen3-8B \
  --hf-integration-id <integration-id> \
  --plan-id <plan-id> --min-workers 1 --max-workers 1 --wait
```

Take `<framework-version-id>` from `e2ectl endpoint framework list`, which shows each
version id with the release it runs, such as `<id> (<version>)`, and `<plan-id>`
from `e2ectl endpoint plan list`; both differ per project and location. Pick a GPU
plan that shows `Available: yes`.

An hourly create states its rate and does not ask. A Hugging Face model needs
`--hf-integration-id`: create the external integration first with
`e2ectl external-integration create --type hugging-face --name <name> --token-file <path>`
(see [External Integrations](#external-integrations)),
then pass its id, which `e2ectl external-integration list --type hugging-face` also shows. E2E
downloads the model with that external integration's token, and for a gated model, such as
`meta-llama/Llama-3.1-8B-Instruct`, the token must have access to it.

On a private cluster your project holds nodes of, give the cluster and the
resources in place of `--plan-id`. Its plan covers the compute, so the workers
are not billed per hour; there is no committed billing there (see the
[private cluster guide](./tir-private-cluster.md#run-containers-vms-and-endpoints-on-it)):

```bash
e2ectl endpoint create --name qwen-private --framework vllm \
  --framework-version-id <framework-version-id> --hugging-face-id Qwen/Qwen3-8B \
  --hf-integration-id <integration-id> \
  --private-cluster-id 31 --cpu 26 --memory 250 --gpu 1
```

## Deploy from your repository or a container image

```bash
e2ectl endpoint create --name support-bot --framework vllm \
  --framework-version-id <framework-version-id> --model-id 77 --model-serve-type full \
  --plan-id <plan-id> --wait

e2ectl endpoint create --name reranker --framework custom \
  --framework-version-id <framework-version-id> --public-image ghcr.io/acme/reranker:1.2 \
  --plan-id <plan-id> --wait
```

`--model-serve-type peft` loads a PEFT adapter and is for `vllm` only.

A `custom` container must serve HTTP on port 8080. `--command` and `--args` take
a JSON list with one item per argument, for example
`--args '["--host","0.0.0.0","--port","8080"]'`; nothing splits plain text.

On `vllm` and `sglang`, `--engine-arg KEY=VALUE` (repeatable) sets an engine
setting. KEY is a field name from the version's `engine_args` in
`e2ectl endpoint framework list --json`, such as `max_model_length=8192` or
`trust_remote_code=false`. A switch takes `true` or `false`, and a value equal
to the default is left out.

`--env KEY=VALUE` (repeatable) and `--env-file` work on every framework. Use
`--env-file` for tokens so they stay out of shell history. On `endpoint update` they add a
variable or change its value and leave the others as they are; `--remove-env KEY`
(repeatable) removes one. `HF_HOME` and variables starting with `E2E_TIR_` are set by E2E and cannot be removed. A running endpoint restarts, so the
command asks first and names what it removes.

`--disk` sets each worker's disk, where the model is downloaded: 10 to 2000 GB, 100 by
default.

## Change the plan

```bash
e2ectl endpoint upgrade 5512 --plan-id <plan-id> --wait
```

`upgrade` is refused on a committed endpoint. It asks first and shows the new
rate, or the charge of a committed plan; a running endpoint's workers restart. A change across CPU and GPU series is refused while the endpoint is stopped,
because it would start and bill it.

## Check status and logs

```bash
e2ectl endpoint get 5512
e2ectl endpoint worker list 5512
e2ectl endpoint worker get 5512 is-5512-abcde
e2ectl endpoint log list 5512 --worker-name is-5512-abcde --lines 300
e2ectl endpoint access-log list 5512
e2ectl endpoint metric list 5512 --section overview --interval 1h
e2ectl endpoint metric get 5512 --section overview --metric requests_per_sec --interval 1h
```

`worker get` shows a worker's status, the reason it gives (such as a restart
back-off) and its recent events. `log list` prints each container's lines under its name; `--json` returns them as
`containers[]`, each with `container_name` and `lines`. Take the worker name from
`worker list`. The monitoring window is capped at one week by the platform.

## Workers and cost

```bash
e2ectl endpoint autoscale update 5512 --min-workers 0 --max-workers 4 \
  --metric concurrency --threshold 2
e2ectl endpoint autoscale disable 5512 --workers 1
e2ectl endpoint stop 5512 --wait
e2ectl endpoint start 5512 --wait
```

Hourly workers bill from deploy, including model load, and stop when the endpoint is
stopped or scaled to zero. Committed endpoints are charged up front for their term and
workers, cannot be stopped, and are not refunded. Workers above the committed count
bill hourly.

`autoscale update` asks before it raises the minimum, and `autoscale disable` always asks; both
show what the added workers cost per hour. Add `--force` in scripts.

## Committed plans

```bash
e2ectl endpoint plan list --framework vllm
e2ectl endpoint create --name prod-llm --framework vllm \
  --framework-version-id <framework-version-id> --model-id 77 --billing-type committed \
  --plan-id <plan-id> --committed-plan-id <committed-plan-id> --post-commit-behavior auto-renew \
  --min-workers 2 --max-workers 2
```

The committed create asks before charging, with the amount, the workers and the term,
and says the charge is not refunded. `--post-commit-behavior` chooses what happens at
the end of the term; change it later with `e2ectl endpoint update --post-commit-behavior`.
Changing it to `delete` asks first; add `--force` in scripts.

## Alerts, security groups and async queues

```bash
e2ectl endpoint alert list 5512
e2ectl endpoint alert attach 5512 --alert-id 42
e2ectl endpoint security-group list 5512
e2ectl endpoint async get 5512
e2ectl endpoint async update 5512 --enabled true --dataset-id 9 --queue api/v1/completion
e2ectl endpoint async update 5512 --enabled true --concurrent-workers 8
e2ectl endpoint async request list 5512 --interval 1d
```

An alert can be attached only while the endpoint is `ready`. Async invocations use one
small CPU worker that bills only while a queue is non-empty.

While async stays enabled, `async update` keeps the dataset, queues and workers you do not
pass. The first enable needs `--dataset-id`, starts with 4 workers, and needs `--queue` when
the framework has no default route. `--queue` replaces all current queues, and
`--enabled false` clears every async setting.

Attach a VPC IP, reserved with `e2ectl vpc-ip create`
([how](./tir-access.md#reserve-a-vpc-ip)), to reach the endpoint from your VPC. The endpoint needs a
security group first; attach one with `endpoint security-group attach`, then connect the
VPC IP by its id from `e2ectl vpc-ip list`. `endpoint get` lists the attached VPC
IP, its VPC name and its connection status. VPC IPs are offered in Delhi and Chennai only.

```bash
e2ectl endpoint vpc-ip attach 5512 --vpc-ip-id <vpc-ip-id>
e2ectl endpoint vpc-ip detach 5512 --vpc-ip-id <vpc-ip-id>
```

## Troubleshooting

- `--wait` keeps reading through `error`: a worker that stops is restarted and the
  endpoint goes back to `deploying`, so the wait ends only when the endpoint is ready, when it
  reaches `failed` or `unavailable` (`TIR_ENDPOINT_FAILED`), or when `--wait-timeout` runs out. If the
  status keeps returning to `error`, `e2ectl endpoint worker list` names the worker and
  `e2ectl endpoint log list <endpoint-id> --worker-name <worker>` shows why it stops.

- A model repository cannot be deleted while a model endpoint uses it. Delete the
  endpoint first.
- `TIR_FILE_TOO_LARGE`: upload files over 5 GB with `mc` or another S3 tool, using
  `model credential get`. `TIR_FILE_EXISTS`: the local file exists; pass `--force` or
  another `--destination`. `TIR_TRANSFER_FAILED`: Object Storage refused the transfer; run
  the command again. `TIR_OBJECT_NOT_DELETED`: the file is still listed after the
  delete; check with `model object list`.
- `TIR_NOT_FOUND` (`Model endpoint <id> was not found.`) means the id, project or location is
  wrong; check it with `e2ectl endpoint list`.
- To call a deployed endpoint, create an API token with `e2ectl token create`. The
  value to send is its auth token (`Auth token:` in the output, `auth_token` in
  `--json`), shown only once, as `Authorization: Bearer <auth-token>`.
- `endpoint get` on a ready `vllm` or `sglang` endpoint prints a sample request: the
  endpoint URL plus `/v1/chat/completions`, an `Authorization: Bearer <auth-token>`
  header, and the model name the endpoint serves (`served_model` in `--json`): the
  Hugging Face id, `/mnt/models` for a model repository, or `peft-model` for a PEFT
  adapter. Replace `<auth-token>` with the auth token before you run it. `--json`
  carries the same command as `sample_request`.
