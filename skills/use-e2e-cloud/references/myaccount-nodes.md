# MyAccount nodes, disks and networks

## Look

```bash
e2ectl myaccount node list
e2ectl myaccount node get <node-id>
```

`node get` shows the status, plan, addresses and deletion protection.

## Create a node

Plan and image names come from the catalogue. Never build one from memory:

```bash
e2ectl myaccount node os list
e2ectl myaccount node plan list --display-category "Linux Virtual Node" --category "Ubuntu" \
  --os "Ubuntu" --os-version "24.04" --min-vcpu 4 --min-ram 8
e2ectl myaccount ssh-key list
```

Take the four values from one row of `os list`. For a GPU node, use the row with display category `GPU`,
and add `--gpu-type`. No SSH key yet:

```bash
e2ectl myaccount ssh-key create --name laptop --public-key-file ~/.ssh/id_ed25519.pub
```

Show the plan and price, wait for a yes, then:

```bash
e2ectl myaccount node create --name web-1 --plan <plan> --image <image> --ssh-key-id <ssh-key-id> --wait
```

E1 and E1WC plans also need `--disk <GB>`. If `--wait` fails, the node still exists and bills: check it
with `node get`. Test it with `ssh root@<address>` before you say it is ready.

## Change a node

| The user wants      | Command                                                                    | Tell them first                                                              |
| ------------------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Restart it          | `e2ectl myaccount node reboot <node-id>`                                   | It goes offline for a short time.                                            |
| Turn it off         | `e2ectl myaccount node power-off <node-id>`                                | **It still bills.** It is a hard power cut: shut the system down first.      |
| Turn it on          | `e2ectl myaccount node power-on <node-id>`                                 |                                                                              |
| Prevent a deletion  | `e2ectl myaccount node protect <node-id>`                                  | Good to suggest for any production node.                                     |
| Save it as an image | `e2ectl myaccount node image create <node-id> --name <image-name>`         | Images are billed as storage.                                                |
| Add an SSH key      | `e2ectl myaccount node ssh-key attach <node-id> --ssh-key-id <ssh-key-id>` |                                                                              |
| Delete it           | `e2ectl myaccount node delete <node-id>`                                   | The disk is lost. `--reserve-public-ip` keeps the address, which then bills. |

### Make it bigger

Read `https://docs.e2enetworks.com/myaccount/node/how-to/upgrade-node-plan.md` first. The main points:

- Linux nodes in the C3, M3, SDC3 and E1 families only.
- The node must be powered off, so there is downtime.
- **It must have no snapshots.** Make the backup as a saved image instead, and ask before you delete any
  snapshot.
- It only goes up. A bigger plan cannot be made smaller again.

Show both prices and these points, and wait for a yes. Then:

1. Save an image and wait until `e2ectl myaccount image list` shows it. It holds the node's own disk only.
   Attached volumes are not in it, so back those up separately.
2. Name each snapshot to be deleted, and wait for a yes to that.
3. Shut the node down over SSH, and power it off.
4. Delete the snapshots, then upgrade:

```bash
e2ectl myaccount node snapshot list <node-id>
e2ectl myaccount node snapshot delete <node-id> <snapshot-id>
e2ectl myaccount node upgrade <node-id> --plan <plan>
```

The node starts by itself when the upgrade is done. If it still says "Powered off", use `node power-on`.

Afterwards check `node get`, then `nproc` and `free -h` over SSH, and that the user's app is up.

## Backups

```bash
e2ectl myaccount node snapshot create <node-id> --name before-change
e2ectl myaccount node snapshot list <node-id>
```

Take one before a risky change such as an operating system upgrade. A snapshot does not restore over the
node. You make an image from it, then a new node from that image:

```bash
e2ectl myaccount node image create <node-id> --snapshot-id <snapshot-id> --name restored
e2ectl myaccount image list
e2ectl myaccount node create --name web-1-restored --plan <plan> --image <image> --saved-image-id <template-id>
```

`--image` is still the catalogue image. The template id comes from `image list`.

## Disks (volumes)

```bash
e2ectl myaccount volume plan list --available-only
e2ectl myaccount volume create --name data-1 --size <GB>
e2ectl myaccount node volume attach <node-id> --volume-id <volume-id>
```

Attaching is not enough: the disk must also be prepared and mounted inside the node. Run this before and after
you attach it:

```bash
ssh root@<address> 'lsblk -o NAME,SIZE,FSTYPE,UUID,MOUNTPOINT'
```

1. The new disk is the line that was not there before, and its size matches. Never guess its name.
2. Follow `https://docs.e2enetworks.com/myaccount/volumes/how-to/mount-a-volume-on-linux.md`.
   **Formatting erases a disk.** If `FSTYPE` is filled in, there may be data: do not format
   it. If it shows none, name the disk and ask the user before you format it.
3. Make the mount survive a restart: use the disk's UUID in `/etc/fstab`, with the `nofail` option, so the
   node still starts if the disk is missing.
4. Run `mount -a` to test that line, then check with `df -h`.

Grow a disk with `e2ectl myaccount volume resize <volume-id> --size <GB>`. It must be attached and have no
snapshots. It cannot shrink. Then grow the filesystem inside the node.

Before you detach one, stop what uses it, unmount it and remove its `/etc/fstab` line.

## Network

**Firewall rules (security groups).** The rules are a JSON file. This format is not the same as TIR's:

```json
[
  {
    "rule_type": "Inbound",
    "protocol_name": "Custom_TCP",
    "port_range": "22",
    "network": "any"
  },
  {
    "rule_type": "Inbound",
    "protocol_name": "Custom_TCP",
    "port_range": "443",
    "network": "any"
  },
  { "rule_type": "Outbound", "protocol_name": "All", "network": "any" }
]
```

```bash
e2ectl myaccount security-group list
e2ectl myaccount security-group create --name web --rules-file ./rules.json
e2ectl myaccount node security-group attach <node-id> --security-group-id <security-group-id>
```

- `security-group update` **replaces every rule**. Start from `security-group get --json`, change that, and
  keep port 22, or the user loses SSH.
- Other nodes may use the same group. Check before you change it.
- Never open a database or an admin page to everyone.
- The node can also have its own firewall (`ufw`, `firewalld`). If a port seems closed, check both.

**Private network (VPC)**, so nodes can talk without going over the internet:

```bash
e2ectl myaccount vpc list
e2ectl myaccount vpc create --name app-net --cidr-source e2e
e2ectl myaccount node vpc attach <node-id> --vpc-id <vpc-id>
```

**An address that stays the same:**

```bash
e2ectl myaccount reserved-ip reserve --node-id <node-id>
e2ectl myaccount reserved-ip attach <ip-address> --node-id <node-id>
```

`reserve` keeps the address the node has now. `reserved-ip create` gets a new one. Both bill while kept.
Removing a node's public address can cut off SSH: ask first.

## A node cannot be reached

Check in this order, and stop at the first problem:

1. `node get`: is it running? Is this the right project and location?
2. Does port 22 answer: `nc -vz <address> 22`. No answer: the security group, the node's own firewall, or
   the public address was removed.
3. It answers, but the login fails: wrong key or wrong user name. The default is `root`.
4. The node runs, but nothing answers: ask before a reboot. If that does not help, the user opens the
   console: `https://docs.e2enetworks.com/myaccount/node/how-to/open-the-node-console.md`
5. Still stuck: offer a [support ticket](support-tickets.md).
