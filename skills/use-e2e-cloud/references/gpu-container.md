# A GPU to work on

A container is a ready machine with a GPU, an image such as PyTorch, JupyterLab and SSH. Use a VM
instead only if the user needs Docker, their own kernel or system services:
[vm-and-kubernetes](vm-and-kubernetes.md).

## 1. Choose

Ask what they want to run, if you do not know. Then:

```bash
e2ectl tir container image list
e2ectl tir container plan list --image-version-id <image-version-id>
```

Pick the smallest GPU that fits ([sizes](serve-model.md#3-endpoint-size-the-gpu)) and shows
`available`. **Spot** plans are cheaper but can be taken back at any time. Offer them only for work
that saves its progress.

To cut the bill, do slow setup work such as downloads and code edits on a CPU plan, and move to a
GPU when the code is ready.

## 2. SSH key

TIR keeps its own list of keys:

```bash
e2ectl tir ssh-key list
e2ectl tir ssh-key create --name laptop --public-key-file ~/.ssh/id_ed25519.pub
```

Upload only the `.pub` file. If the user has no key, they can make one with
`ssh-keygen -t ed25519`. SSH is optional if they only want JupyterLab, except on images that need it.

## 3. Create

Show the price and wait for a yes. Then:

```bash
e2ectl tir container create --name train-1 --image-version-id <image-version-id> \
  --plan-id <plan-id> --ssh-key-id <ssh-key-id> --wait
```

Useful options:

| Option                      | What it does                                                                                      |
| --------------------------- | ------------------------------------------------------------------------------------------------- |
| `--disk <GB>`               | Workspace size. 200 GB is included with a whole GPU and 30 GB with other plans. More costs extra. |
| `--dataset-id <dataset-id>` | Mounts a dataset at `/datasets/<name>`                                                            |
| `--sfs-id <sfs-id>`         | Mounts shared storage at `/mnt/sfs`                                                               |
| `--startup-script-id <id>`  | Runs a script at every start, for example to install packages                                     |

If `--wait` runs out of time, the container still exists and may be billing. Check
`e2ectl tir container event list <container-id>`. Do not create a second one.

## 4. Connect and prove it

```bash
e2ectl tir container get <container-id>
```

This shows the JupyterLab address (the user opens it while signed in to TIR) and the SSH command.
Check that the GPU is there:

```bash
ssh root@<address> nvidia-smi
```

Copy files with `scp` or `rsync`. For anything large, use a dataset:
[data-and-models](data-and-models.md).

## 5. Tell the user what is kept

**Only `/home/jovyan` and mounted storage survive a stop or restart.** Everything else goes back to
the image: `apt` packages, plain `pip install`, and files in `/root` or `/tmp`. On plans with a disk at
`/mnt/local`, stopping erases it.

- Python packages: `pip install --user`, or a virtual environment in `/home/jovyan`.
- Whole setup: save it as an image. The image is billed as registry storage.

```bash
e2ectl tir registry list
e2ectl tir container saved-image create <container-id> --name my-env --tag v1 --registry-id <registry-id> --wait
```

- Long jobs: run them in `tmux` or with `nohup`, so a dropped connection does not end them.

## 6. Finish

Stop it when the work is done. Offer this every time:

```bash
e2ectl tir container stop <container-id> --wait
e2ectl tir container start <container-id> --wait
```

Stopped: the plan is not billed, and only workspace above the included size is. The public address
can change after a stop. Committed containers cannot be stopped. A start can fail if that GPU is out
of stock by then; tell the user this if they depend on it.

To change the GPU, stop it, then run
`e2ectl tir container upgrade <container-id> --plan-id <plan-id> --wait`. It starts on the new plan.
