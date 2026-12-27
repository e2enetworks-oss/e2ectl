# Cost and cleanup

This guide is for TIR. For MyAccount, see
[what is there and what it costs](myaccount.md#what-is-there-and-what-does-it-cost). If the user asks about
"everything", check both.

## What is running and what does it cost?

List what bills by the hour. These are reads, so run them together:

```bash
e2ectl --json tir endpoint list
e2ectl --json tir container list
e2ectl --json tir vm list
e2ectl --json tir training-cluster list
e2ectl --json tir kubernetes list
e2ectl --json tir database list
e2ectl --json tir vector-db list
e2ectl --json tir load-balancer list
e2ectl --json tir private-cluster list
e2ectl --json tir autoscale-group list
e2ectl --json tir firewall list
```

Then storage and addresses, which bill even when nothing runs:

```bash
e2ectl --json tir dataset list
e2ectl --json tir sfs list
e2ectl --json tir pfs list
e2ectl --json tir model list
e2ectl --json tir registry list
e2ectl --json tir reserved-ip list
e2ectl --json tir vpc list
e2ectl --json tir vm snapshot list
```

These cover one project in one location. Repeat with `--location` for Delhi, Chennai and Chennai3,
and with `--project-id` for the other projects in `e2ectl tir project list`. If you did not check
them all, say which ones you skipped.

Show a table: name, type, location, status, price per hour, price per month (720 hours), and what
you suggest. Put the most expensive first. Prices come from the item itself, the pricing MCP or the
product's `plan list`. If you cannot find one, write "price not found". Do not guess.

This is a list-price estimate before GST, not the bill. The real bill is in the TIR console:
`https://docs.e2enetworks.com/tir/tir-billing/how-to/analyse-usage.md`

## What stopping does

| Product          | Stop                                                 | What still bills after a stop                                 |
| ---------------- | ---------------------------------------------------- | ------------------------------------------------------------- |
| Model endpoint   | `e2ectl tir endpoint stop <endpoint-id>`             | No compute                                                    |
| Container        | `e2ectl tir container stop <container-id>`           | Workspace above the included size                             |
| VM               | `e2ectl tir vm stop <vm-id>`                         | Disk above the included size                                  |
| Vector database  | `e2ectl tir vector-db stop <vector-db-id>`           | Disk above 30 GB per node, and snapshots                      |
| PostgreSQL       | `e2ectl tir database stop <database-id>`             | **Everything.** Only deleting it ends the charge.             |
| Training cluster | `e2ectl tir training-cluster terminate <cluster-id>` | It cannot be started again. SFS, PFS and datasets still bill. |
| Kubernetes       | Cannot be stopped                                    | Scale the pools down, or delete the cluster                   |
| Load balancer    | Cannot be stopped                                    | Delete it                                                     |
| Autoscale group  | `e2ectl tir autoscale-group stop <group-id>`         | Disk above 30 GB for each VM                                  |
| Firewall         | `e2ectl tir firewall stop <firewall-id>`             | Its reserved address. Traffic through it stops.               |

Committed plans are already paid for, and stopping saves nothing. Check when they renew.

## Good places to save

Suggest these when they apply, with the amount saved:

- An endpoint nobody has called: look at
  `e2ectl tir endpoint metric list <endpoint-id> --section overview --interval 7d`. Stop it, or let it
  drop to zero workers.
- Light use of an open model on a dedicated GPU: move it to [Token Factory](token-factory.md), which has no
  hourly charge.
- A container left on overnight: stop it.
- A GPU much larger than the job needs: a smaller plan.
- Storage, saved images, snapshots and reserved addresses left behind after their machine was deleted.
- Steady use all month: a committed plan. Use `estimate_cost`, show the up-front amount, and say it
  is not refunded.

## Before you delete

1. Show the exact list: name, id, location, what is lost, and what it saves.
2. Check whether something uses it. `mounted` on a dataset does not count endpoints or training
   clusters, so look at those too.
3. Offer a copy first if there is data in it.
4. Wait for a yes that covers the list. "Clean everything up" is not a yes to a list they have not seen.
5. Delete the machine first, then its storage. Storage that is in use refuses to go.
6. List again and report what is gone and what still bills.

Prefer stop over delete when the user is unsure. **Never run `project delete` to clean up:** it
deletes everything in the project, in every location.

## Estimate before building

`estimate_cost` in the pricing MCP adds up several plans; give it the exact plan names from
`get_prices`. It covers model endpoints, containers and storage. For VMs, Kubernetes, PostgreSQL,
vector databases, load balancers and training clusters, take the price from that product's
`plan list` and show the sum. Prices are per plan, with all its GPUs included, before GST.
