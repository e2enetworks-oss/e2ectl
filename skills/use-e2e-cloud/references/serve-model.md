# Serve or call a model

## 1. Do they need a GPU at all?

Check Token Factory first. It serves open models through an OpenAI-compatible API and bills by the
token, so there is nothing to start, stop or forget.

```bash
e2ectl tir token-factory model list --search qwen
```

| Choose             | When                                                                                                                  |
| ------------------ | --------------------------------------------------------------------------------------------------------------------- |
| **Token Factory**  | The model is in the list, and traffic is new, small or uneven.                                                        |
| **Model endpoint** | The model is not in the list, it is their own or fine-tuned, they need their own GPU, or traffic is steady and heavy. |

If both fit, work out the cost: tokens per month at the token price, against 720 hours of the GPU
price. Show both numbers and recommend one.

## 2. Token Factory

```bash
e2ectl tir token-factory model get <model-id>
```

This gives the prices, what the model can do, and `base_url`. Creating a key is free; its requests
are billed. Save the key without showing it:

```bash
(umask 077; e2ectl --json tir token-factory api-key create --name my-app --expires-in 90d > tf-key.json)
```

Test it (see step 6), then help the user put the key into their app as an environment variable, not
in the code. With an OpenAI SDK only three things change: the base URL, the key and the model name.

## 3. Endpoint: size the GPU

```bash
e2ectl tir model-library list --search <name>
e2ectl tir model-library get <slug>
```

If the model is in the library, `get` lists the GPU sizes that fit. Use those. If it is not, work
out the memory from its Hugging Face page:

| Weights stored as | Memory per billion parameters |
| ----------------- | ----------------------------- |
| 16-bit            | about 2 GB                    |
| 8-bit             | about 1 GB                    |
| 4-bit             | about 0.5 GB                  |

Add 20 to 30 percent for the running requests, and more for long inputs or many users at once. An
8-billion model in 16-bit needs about 16 GB plus room, so a 24 GB GPU. This is an estimate: say so.

The weights must also fit on the worker's disk. It is 100 GB unless you set `--disk`, up to 2000.

## 4. Endpoint: create

```bash
e2ectl tir endpoint framework list
e2ectl tir endpoint plan list --framework vllm
e2ectl tir external-integration list --type hugging-face
```

- Take the framework version id from the first and a plan with `Available: yes` from the second.
- `vllm` suits most chat models. Use `sglang` if the user asks for it, or `custom` for their own
  container, which must answer HTTP on port 8080.
- Every Hugging Face model needs a Hugging Face integration, open models included. If there is none,
  the user makes a token with Read access, saves it to a private file, and you run:

```bash
e2ectl tir external-integration create --type hugging-face --name hf-read --token-file ./hf-token
```

- For a gated model (Llama, Gemma and others), the account that owns the token must first accept the
  licence on the model's Hugging Face page. Check this now: it is the most common failure.

Show the price and wait for a yes. Then:

```bash
e2ectl tir endpoint create --name qwen-chat --framework vllm \
  --framework-version-id <framework-version-id> --hugging-face-id Qwen/Qwen3-8B \
  --hf-integration-id <integration-id> --plan-id <plan-id> \
  --min-workers 1 --max-workers 1 --wait
```

Loading takes 10 to 15 minutes or more for a large model, and **the GPU is billed while it loads**. Tell the user
this before you start. If your tool stops long commands, leave out `--wait` and check with
`endpoint get` every minute or two.

**Their own model:** upload it first ([data-and-models](data-and-models.md)), then replace the two
Hugging Face options with `--model-id <model-id> --model-serve-type full`.

**Their own LoRA adapter** (`vllm` only): keep both Hugging Face options, set to the **base** model, and
add `--model-id <model-id> --model-serve-type peft`. The files must include `adapter_config.json` and a
`.safetensors` file. The base model must be exactly the `base_model_name_or_path` in
`adapter_config.json`, or E2E refuses it.

**Engine settings:** `--engine-arg KEY=VALUE`, for example `--engine-arg max_model_length=8192`. The
allowed names are in `e2ectl tir endpoint framework list --json` under `engine_args`.

## 5. Make a token to call it

An endpoint is called with an E2E auth token. Creating one is free. Its name must be new across all of
E2E, so end it with something random:

```bash
(umask 077; e2ectl --json tir token create --name qwen-chat-app-<random> > endpoint-token.json)
e2ectl tir endpoint get <endpoint-id>
```

Tell the user that the token stops working after 365 days, and that the file also holds an API key. Their
app needs only `auth_token`.

`endpoint get` on a ready `vllm` or `sglang` endpoint prints a sample request with the exact
address and model name (`served_model` in `--json`).

## 6. Prove it works

Run the script that comes with this skill, from the skill's folder. It reads the token from the
file, so the token never appears on screen:

```bash
node scripts/test-endpoint.mjs --url <address ending in /v1> --model <served-model> --token-file endpoint-token.json
```

It checks the address, the token and the model name, sends a real chat request, and reports the
reply and how long it took. Do not tell the user it is ready until this passes. If it fails, open
[fix](fix.md).

## 7. Finish

Give the user the address, the model name, where the token file is, and a short sample in the
language they use. Then say what is billing, and offer to stop it if this was a trial:

```bash
e2ectl tir endpoint stop <endpoint-id> --wait
```

## Later changes

| The user wants                  | Do                                                                                                                                                                                          |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No cost when nobody uses it     | `e2ectl tir endpoint autoscale update <endpoint-id> --min-workers 0 --max-workers 1 --metric concurrency --threshold 2`. The first request after a quiet spell waits for the model to load. |
| To handle more traffic          | The same command with a higher `--max-workers`. Show the highest price per hour it can reach.                                                                                               |
| A different GPU                 | `e2ectl tir endpoint upgrade <endpoint-id> --plan-id <plan-id> --wait`. Workers restart.                                                                                                    |
| To see usage                    | `e2ectl tir endpoint metric list <endpoint-id> --section overview --interval 1h`                                                                                                            |
| Only some addresses to reach it | Attach a security group: see `e2ectl tir endpoint security-group attach --help`.                                                                                                            |
