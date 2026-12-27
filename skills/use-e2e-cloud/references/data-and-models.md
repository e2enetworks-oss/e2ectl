# Data and model files

## Which storage

| The user has                                          | Use                  | Smallest size          | Notes                                             |
| ----------------------------------------------------- | -------------------- | ---------------------- | ------------------------------------------------- |
| Training data or files to read                        | Dataset, type `eos`  | Pay for what is stored | Object storage. Many machines can use it.         |
| Model weights to serve                                | Model repository     | Pay for what is stored | A model endpoint can load from it.                |
| One disk for one container                            | Dataset, type `disk` | 10 GB                  | Add `--volume-mode block` for a raw disk on a VM. |
| Files several machines read and write together        | SFS                  | 250 GB                 | Needed for a training cluster's home folders.     |
| Very heavy reading and writing in multi-node training | PFS                  | 1000 GB                | Delhi only.                                       |

Storage bills until it is deleted, even when nothing uses it. It can grow but not shrink, so start
small. Keep it in the same location as the GPU.

## Upload a dataset

Look before you create: `e2ectl tir dataset list`. Then, after a yes to the storage price:

```bash
e2ectl tir dataset create --name support-chats --type eos --wait
e2ectl tir dataset object upload <dataset-id> --file ./train.jsonl --folder data
e2ectl tir dataset object list <dataset-id> --prefix data/
```

The name is also the bucket name, shared with every E2E customer, so a common name may be taken.
An upload with the same file name replaces the old file.

`object upload` sends one file of up to 5 GB. For a folder or a bigger file the user uses an S3 tool
such as `mc`. They run this in their own terminal, because it prints secret keys along with the exact
`mc` commands:

```bash
e2ectl tir dataset credential get <dataset-id>
```

Training data for fine-tuning: check it before paying for a GPU. See [train](train.md#1-check-the-data).

## Use it

| Where             | How                                                                                                              |
| ----------------- | ---------------------------------------------------------------------------------------------------------------- |
| New container     | `--dataset-id <dataset-id>` when you create it. It appears at `/datasets/<name>`.                                |
| Running container | `e2ectl tir container dataset attach <container-id> --dataset-id <dataset-id>`. **This restarts it:** ask first. |
| Training cluster  | `--dataset-id <dataset-id>:/data`, read-only                                                                     |

## Upload a model

```bash
e2ectl tir model create --name support-bot --storage-type new
e2ectl tir model object upload <model-id> --file ./config.json --folder v1
e2ectl tir model object list <model-id> --prefix v1/
```

Weights are usually over 5 GB. Upload those with an S3 tool; the user runs
`e2ectl tir model credential get <model-id>` for the keys.

Before you deploy it, check that these are there: `config.json`, the tokenizer files, and the
`.safetensors` files. If they are in a folder, give the endpoint `--model-path v1`. A model cannot be
deleted while an endpoint uses it.

## Shared storage

```bash
e2ectl tir sfs create --name shared --size 250
e2ectl tir pfs create --name scratch --size 1000 --wait
```

Show the monthly price first. Then mount it with `--sfs-id` or `--pfs-id` when you create the
container, or with `e2ectl tir container sfs attach`, which restarts a running container.

## Delete

Deleting a dataset deletes its bucket and every file in it. Detach it first, name what will be lost,
and wait for a yes. A deleted dataset's name cannot be used again in the same project.
