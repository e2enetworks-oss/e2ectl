# MyAccount: start here

Many people run their business on MyAccount. Give them the same care as anyone on TIR: do the job
they asked for, on the resources they have. Do not turn a MyAccount request into a talk about TIR.

| The job                                                       | Guide                                       |
| ------------------------------------------------------------- | ------------------------------------------- |
| Nodes, disks, SSH keys, images, networks, addresses, firewall | [myaccount-nodes](myaccount-nodes.md)       |
| Databases, load balancers, certificates, object storage       | [myaccount-services](myaccount-services.md) |
| Put an app or website on a node                               | [deploy-app](deploy-app.md)                 |
| Support tickets                                               | [support-tickets](support-tickets.md)       |

The rules in SKILL.md on money, deletes and secrets apply here too.

## Setup

The user signs in once, in their own terminal ([setup](setup.md)). MyAccount uses the same key and token
as TIR, with its own project and location (Delhi or Chennai):

```bash
e2ectl myaccount project list
e2ectl myaccount configure --project-id <project-id> --location Delhi
```

Nothing listed, but the user says they have nodes? Look in the other location and the other projects
before you say there is nothing: add `--location Chennai` or `--project-id <project-id>` to the command.

## What is there, and what does it cost?

```bash
e2ectl --json myaccount node list
e2ectl --json myaccount volume list
e2ectl --json myaccount dbaas list
e2ectl --json myaccount lb list
e2ectl --json myaccount reserved-ip list
e2ectl --json myaccount image list
e2ectl --json myaccount vpc list
e2ectl --json myaccount eos bucket list
```

These cover one project in one location. Prices: the `plan list` of each product, or the pricing MCP,
where names without `tir_` are MyAccount prices. The real bill is in the MyAccount console.

**Powered-off nodes and load balancers, and stopped databases, are still billed in full.** Only deleting them
ends the charge. E1 nodes are the
exception among nodes: the console can **stop** them, which pauses the compute charge but not the storage. Do not
tell a user that powering off saves money.

Usual places to save: volumes that are not attached, reserved addresses that are not in use, old images
and snapshots, nodes nobody uses, and committed plans for nodes that run all year.

## Console only

`e2ectl` has no commands for these. Read the page, then give the user the steps:

| Product               | Page                                                                                |
| --------------------- | ----------------------------------------------------------------------------------- |
| DNS                   | `https://docs.e2enetworks.com/myaccount/dns/how-to/add-a-dns-record.md`             |
| CDN                   | `https://docs.e2enetworks.com/myaccount/cdn/get-started.md`                         |
| Kubernetes, functions | Search the docs for the product name with "MyAccount"                               |
| Backups               | `https://docs.e2enetworks.com/myaccount/node/how-to/enable-backups-on-a-node.md`    |
| Alerts                | `https://docs.e2enetworks.com/myaccount/node/how-to/set-up-alerts-on-a-node.md`     |
| Convert to committed  | `https://docs.e2enetworks.com/myaccount/node/how-to/convert-a-node-to-committed.md` |

## Something new

If they want a new, separate thing, mention TIR once, in one sentence, with a reason that matters to
them, such as newer GPUs or a stop button that really stops the plan's charge. If they say no, or do not
take it up, do it on MyAccount and do not raise it again.

Do not suggest TIR at all when the new thing belongs with what they have: a disk for their node, one more
node behind their load balancer, or a database in the same private network.

## If they decide to move to TIR

Do it as a copy, not as a cut. Build it on TIR, copy the data, test it, let the user switch the traffic,
and keep the old one until they say it can go. Tell them that both bill meanwhile.
