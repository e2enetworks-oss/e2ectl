# Servers and Kubernetes on TIR

| The user wants                                             | Use                                                         |
| ---------------------------------------------------------- | ----------------------------------------------------------- |
| A website, API, bot, Docker or anything needing full Linux | VM                                                          |
| Notebooks and GPU experiments                              | Container: [gpu-container](gpu-container.md)                |
| Many services, rolling updates, or an existing Helm setup  | Kubernetes. For one small app, a VM is simpler and cheaper. |

## VM

```bash
e2ectl tir vm image list
e2ectl tir vm plan list --image-version-id <image-version-id>
e2ectl tir ssh-key list
```

Take ids from the VM lists, not from the container ones. No key yet: see
[gpu-container](gpu-container.md#2-ssh-key). Show the price, wait for a yes, then:

```bash
e2ectl tir vm create --name web-1 --image-version-id <image-version-id> --plan-id <plan-id> \
  --ssh-key-id <ssh-key-id> --wait
e2ectl tir vm get <vm-id>
```

`get` shows the SSH command. Test the login; SSH can take a few more seconds after `ready`.

**Open it to the internet.** By default only SSH is open. For a website, make a security group that
opens ports 80 and 443. Its rules go in a file such as `rules.json`:

```json
[
  {
    "rule_type": "inbound",
    "protocol_type": "CustomTCP",
    "ports": [80, 443],
    "network_type": "any"
  },
  {
    "rule_type": "outbound",
    "protocol_type": "AllTraffic",
    "network_type": "any"
  }
]
```

```bash
e2ectl tir security-group create --name web --rules-file ./rules.json
e2ectl tir vm security-group attach <vm-id> --security-group-id <security-group-id>
```

Never open a database, an admin page or every port to the whole internet. Limit SSH to the user's own
address when they have a fixed one.

**Put an app on it:** [deploy-app](deploy-app.md).

**An address that never changes:** `e2ectl tir reserved-ip create`. It charges a full month at once,
which is not refunded, and then every month, also when unused.

**DNS** is not on TIR. Ask where the user manages their domain and point it at the address there. If
that is E2E, the steps are in [myaccount](myaccount.md#console-only).

Stopping a VM ends the plan's charge. The disk above the included size still bills.

## Load balancer

For HTTPS, or to spread traffic over VMs or model endpoints. It handles web traffic only. **The free
certificate is in Chennai only.** Elsewhere the user uploads their own with
`e2ectl tir load-balancer certificate create`.

```bash
e2ectl tir load-balancer plan list
e2ectl tir load-balancer create --name web-lb --plan-id <plan-id> --no-ha --wait
e2ectl tir load-balancer backend-group create <load-balancer-id> --name web --port 80 --vm-id <vm-id>
e2ectl tir load-balancer get <load-balancer-id>
```

Without `--no-ha` it runs two copies and **costs twice as much**. Two copies are right for production:
let the user choose. Own domain: `e2ectl tir load-balancer domain add --help`. Then open the site through
the load balancer's address.

## Kubernetes

It needs a VPC first, and both the control plane and the worker nodes bill:

```bash
e2ectl tir vpc create --name k8s-net --cidr 172.16.0.0/16 --wait
e2ectl tir kubernetes version list
e2ectl tir kubernetes plan list
```

Add up the control plane, all worker nodes and the VPC. Show the total and wait for a yes.

```bash
e2ectl tir kubernetes create --name prod --version-id <version-id> --vpc-id <vpc-id> \
  --control-plane-plan-id <plan-id> --control-plane-nodes 1 \
  --node-pool-name workers --node-pool-plan-id <plan-id> --node-pool-nodes 2 --wait
```

- Three control plane nodes for production, one for a trial.
- **Need GPUs? Add the GPU pool in this first create.** A GPU pool added later bills but may not run GPU
  work until the GPU operator is installed.
- It can take up to an hour.

Connect:

```bash
e2ectl tir kubernetes kubeconfig update <cluster-id> --no-set-current-context
kubectl --context <context-name> get nodes
```

This adds the cluster to the user's kubeconfig. Tell them first. `--no-set-current-context` keeps their
present cluster selected, so later `kubectl` commands do not go to the wrong place. The kubeconfig is
an admin key that cannot be cancelled: do not print it or commit it.

Then use `kubectl` as usual, always with `--context`. Before you delete a cluster, check for volumes and
load balancer addresses it uses.
