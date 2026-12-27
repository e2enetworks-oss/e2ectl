# Fix something that failed

Find the cause before you change anything. Reading is free; a retry on a bigger plan is not.

1. Read the status, then the events or logs. Quote the line that shows the cause.
2. Match it below. If it is not here, search the docs for the exact message.
3. Say what is wrong and what you want to change. Ask first if it costs money or deletes something.
4. Fix one thing, then test again.

If it is still billing while broken and the fix will take a while, offer to stop it.

## Model endpoint

```bash
e2ectl tir endpoint get <endpoint-id>
e2ectl tir endpoint worker list <endpoint-id>
e2ectl tir endpoint worker get <endpoint-id> <worker-name>
e2ectl tir endpoint log list <endpoint-id> --worker-name <worker-name> --lines 300
```

A worker that crashes is started again, so the status can swing between `error` and `deploying`
without ever being ready. Read the log instead of waiting.

| What you see                                                        | Cause                                                 | Fix                                                                                                                                                   |
| ------------------------------------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Deploying` for 15 minutes, log shows files downloading             | Normal for a big model                                | Wait. Check that the log is moving.                                                                                                                   |
| `401` or `403` from Hugging Face, "gated", "not have access"        | Licence not accepted, or the token is wrong           | The owner of the token accepts the licence on the model's page. Or `e2ectl tir external-integration update <integration-id> --token-file ./hf-token`. |
| `404` or "not a valid model identifier"                             | Model name is misspelt                                | Use the exact `organisation/name` from Hugging Face.                                                                                                  |
| `CUDA out of memory`, or "No available memory for the cache blocks" | The model does not fit                                | A lower `max_model_length`, then a smaller or 8-bit version, then a bigger GPU.                                                                       |
| "max seq len is larger than the maximum number of tokens"           | Input length set too high for this GPU                | `max_model_length` at the number in the log, or lower.                                                                                                |
| "No space left on device"                                           | Weights are bigger than the worker's disk             | A larger `--disk`.                                                                                                                                    |
| "architecture not supported"                                        | This framework version is too old for the model       | A newer version from `endpoint framework list`.                                                                                                       |
| Custom container never becomes ready                                | It does not answer on port 8080, or only on 127.0.0.1 | Listen on `0.0.0.0:8080`.                                                                                                                             |
| Image pull error                                                    | Wrong name or tag, or a private image                 | Check the name. Private images go through a TIR registry: `e2ectl tir registry list`.                                                                 |
| `TIR_NO_CAPACITY`                                                   | No free GPU of this type                              | Another plan with `Available: yes`, or `--location Chennai`. Show the new price.                                                                      |

**The CLI cannot change engine settings, disk, model or framework version on an existing endpoint.** The user
can, in the console: Endpoints, Actions, **Update Inference**. Offer that first. The other way is to stop
the broken one, create a new one with the right settings (show the price, wait for a yes), test it, then
offer to delete the old one. A bigger GPU alone does not need a new endpoint:
`e2ectl tir endpoint upgrade <endpoint-id> --plan-id <plan-id> --wait`.

It is ready, but calls fail:

| Reply           | Fix                                                                                                                                                   |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `401` or `403`  | Use the **auth token** from `tir token create`, not the API key, as `Authorization: Bearer <token>`. For Token Factory use its own key.               |
| `404`, no model | The model name must match `served_model` from `endpoint get --json`. For a model repository it is `/mnt/models`, and for a LoRA adapter `peft-model`. |
| `404`, no path  | The address must include `/v1/chat/completions`.                                                                                                      |
| `400`, length   | Input plus answer is longer than `max_model_length`.                                                                                                  |
| `503`, or slow  | No worker is up yet. With a minimum of 0 workers the first call waits for the model to load.                                                          |

## Token Factory

```bash
e2ectl tir token-factory account get
```

It says if the project is blocked and why. `negative_balance` clears about 5 minutes after the user
adds credit. The other reasons need support.

## Container or VM

```bash
e2ectl tir container get <container-id>
e2ectl tir container event list <container-id>
e2ectl tir container log list <container-id> --lines 200
```

For a VM use `e2ectl tir vm get <vm-id>`.

| What you see                                          | Cause and fix                                                                                                                                                                                             |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stays on `waiting`                                    | Read the newest event: no free GPU, a slow image download, or a startup script that never ends. A script must put long work in the background.                                                            |
| `ImagePullBackOff`                                    | The image name or tag is wrong, or it is private.                                                                                                                                                         |
| Packages or files vanished after a restart            | Only `/home/jovyan` and mounted storage are kept. Use `pip install --user`, a virtual environment under `/home/jovyan`, or save the container as an image.                                                |
| "ephemeral local storage usage exceeds", or `Evicted` | Too much was written outside `/home/jovyan`. Put models and checkpoints in `/home/jovyan` or on SFS. More room: `e2ectl tir container resize <container-id> --disk <GB>`.                                 |
| SSH: `Permission denied (publickey)`                  | The key on this computer is not one the container was given. Compare with `e2ectl tir container get <container-id>`, then `e2ectl tir container ssh-key attach <container-id> --ssh-key-id <ssh-key-id>`. |
| SSH: `Connection refused` just after a start          | SSH takes about another minute. Try again.                                                                                                                                                                |
| SSH: times out                                        | The security group does not open port 22: `e2ectl tir container security-group list <container-id>`.                                                                                                      |
| `nvidia-smi` works but the program sees no GPU        | The program's CUDA build does not match the image. Start from a pre-built image that already has the framework.                                                                                           |

## Everything else

- **MyAccount:** a node that [cannot be reached](myaccount-nodes.md#a-node-cannot-be-reached), and
  [databases and load balancers](myaccount-services.md).
- **Training cluster:** `e2ectl tir training-cluster job list <cluster-id>`, then read the job's
  output file on the login node. `node list` shows GPU errors.
- **Kubernetes:** `e2ectl tir kubernetes get <cluster-id>` shows failed node pools. A failed cluster
  still bills its control plane until it is deleted.
- **Database:** `e2ectl tir database get <database-id>`. If you cannot connect, your address is
  probably missing from `e2ectl tir database allowlist list <database-id>`.
- **`TIR_LOCKED`, `TIR_BLOCKED`:** only E2E support can clear these.

## When you are stuck

After two failed fixes, stop. Tell the user what you saw, what you tried and what is still billing.
Offer a support ticket: draft it, show it to the user, and send it only after a yes. The command is
in [support-tickets](support-tickets.md). Include the resource id, project, location, time and the
exact error. Leave out keys, tokens and private data from logs.
