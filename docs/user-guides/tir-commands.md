# TIR Command Reference

Every `e2ectl tir` command. Add `--help` to a command for its flags.

## tir account

- `e2ectl tir account list`: List the accounts your key can use, with your role and whether TIR is on for each.

## tir project

- `e2ectl tir project list`: List the projects in a TIR account: the one passed with --account-id, set in E2E_TIR_ACCOUNT_ID, or saved by tir configure.
- `e2ectl tir project create`: Create a project in a TIR account. It works in every location; the account Owner, its Admins and Team Leads are added to it, and so are you.
- `e2ectl tir project update <projectId>`: Rename a project or change its description. A flag left out keeps the project's value.
- `e2ectl tir project delete <projectId>`: Delete a project and every resource in it, in every location. The API does not refuse while resources exist: containers, VMs, endpoints, datasets, training clusters and the rest are deleted in the background, and members lose access. It cannot be undone.
- `e2ectl tir project member list`: List the members of a TIR project, with their name, email and project role. Your own access is the row with your email.
- `e2ectl tir project member get <memberId>`: Show one member's role and current policies (member id from member list).
- `e2ectl tir project member add`: Give someone access to the project. A user already in the account is added now; any other email gets an invitation and joins once they accept it.
- `e2ectl tir project member update <memberId>`: Change a member's project role or policies (member id from member list). A flag left out keeps the current value; --policy replaces the member's policies.
- `e2ectl tir project member remove <memberId>`: Take away a member's access to the project (member id from member list). SSH keys they attached to resources stay until removed.

## tir configure

- `e2ectl tir configure`: Choose the TIR account, project and location and save them in the profile. Every later tir command uses them unless a flag or E2E_TIR_* variable says otherwise. Asks in a terminal; give the flags in scripts.

## tir container

- `e2ectl tir container image list`: List pre-built and base OS images, one row per version, with whether each runs on CPU and GPU plans.
- `e2ectl tir container plan list`: List CPU, GPU and spot plans with their hourly and committed plan ids. Pass --image-version-id to see only the plans that fit an image.
- `e2ectl tir container list`: List the containers in the project and location.
- `e2ectl tir container get <containerId>`: Show one container, with its app URL, SSH command, and whether it is locked or blocked.
- `e2ectl tir container create`: Launch a container from an image on a plan, or on a private cluster with --private-cluster-id. With --billing-type committed it asks first, naming the upfront charge.
- `e2ectl tir container update <containerId>`: Change one thing: --name, --add-on, --post-commit-behavior (committed container), convert to committed (--billing-type committed --committed-plan-id), or the image (restarts a running container).
- `e2ectl tir container upgrade <containerId>`: Change the plan of a stopped hourly container; it then starts on the new plan. Always asks first. Use update to convert to committed on the same plan.
- `e2ectl tir container resize <containerId>`: Grow the workspace disk while the container runs. It never shrinks, and storage above the plan's included size is billed per GB.
- `e2ectl tir container start <containerId>`: Start a stopped container.
- `e2ectl tir container stop <containerId>`: Stop an hourly container; the workspace is kept. Asks first only when local NVMe storage would be erased.
- `e2ectl tir container restart <containerId>`: Restart the container; startup scripts run again.
- `e2ectl tir container delete <containerId>`: Delete a container and its workspace. Returns when the record is gone. Always asks first.
- `e2ectl tir container log list <containerId>`: Show container output of a running container.
- `e2ectl tir container event list <containerId>`: Show recent container events: scheduling, image pulls, restarts. Start here when a container stays waiting.
- `e2ectl tir container metric list <containerId>`: Show CPU, memory, workspace and GPU figures of a running container, now or averaged over --interval.
- `e2ectl tir container saved-image list <containerId>`: List the images saved from a container.
- `e2ectl tir container saved-image create <containerId>`: Save a running container as an image in a project registry. The container stays up.
- `e2ectl tir container saved-image restore <containerId> <savedImageId>`: Put an image saved from this container back on it; a running container restarts. To use it on another container, run create or update with --registry-id and --registry-image.
- `e2ectl tir container saved-image delete <containerId> <savedImageId>`: Delete a saved image, from the registry too. Needs the registry delete role. Always asks first.
- `e2ectl tir container alert list <containerId>`: List the alerts attached to a container.
- `e2ectl tir container alert attach <containerId>`: Attach an alert rule; the container must be running.
- `e2ectl tir container alert detach <containerId>`: Detach alert rules. The CLI finds each attachment id. Always asks first.
- `e2ectl tir container dataset list <containerId>`: List the datasets mounted on a container.
- `e2ectl tir container dataset attach <containerId>`: Mount datasets at /datasets/\<name>. On a running container this restarts it; the command asks first.
- `e2ectl tir container dataset detach <containerId>`: Unmount datasets. On a running container this restarts it. Always asks first.
- `e2ectl tir container pfs list <containerId>`: List the PFS mounted on a container.
- `e2ectl tir container pfs attach <containerId>`: Mount PFS, one call each. On a running container this restarts it; the command asks first.
- `e2ectl tir container pfs detach <containerId>`: Unmount PFS. On a running container this restarts it. Always asks first.
- `e2ectl tir container public-ip detach <containerId>`: Give back the floating public IP. The address is lost and cannot be attached again; only a reserved IP can be attached afterwards. Always asks first.
- `e2ectl tir container reserved-ip attach <containerId>`: Attach an available reserved public IP from this project and location.
- `e2ectl tir container reserved-ip detach <containerId>`: Detach a reserved public IP; it stays reserved and billed. Always asks first.
- `e2ectl tir container security-group list <containerId>`: List the security groups attached to a container.
- `e2ectl tir container security-group attach <containerId>`: Attach up to five security groups in one call. After a failure, reports which landed.
- `e2ectl tir container security-group detach <containerId>`: Detach security groups, one call each. Always asks first.
- `e2ectl tir container sfs list <containerId>`: List the SFS mounted on a container.
- `e2ectl tir container sfs attach <containerId>`: Mount SFS, one call each. On a running container this restarts it; the command asks first.
- `e2ectl tir container sfs detach <containerId>`: Unmount SFS. On a running container this restarts it. Always asks first.
- `e2ectl tir container ssh-key attach <containerId>`: Add your TIR SSH keys. Works while the container is running or stopped.
- `e2ectl tir container ssh-key detach <containerId>`: Remove SSH keys, or every key with --all. Always asks first.
- `e2ectl tir container startup-script attach <containerId>`: Attach startup scripts. One attached to a running container runs after its next restart.
- `e2ectl tir container startup-script detach <containerId>`: Detach startup scripts. Always asks first.
- `e2ectl tir container vpc-ip attach <containerId>`: Attach a VPC IP; one per container. The connection is made in the background.
- `e2ectl tir container vpc-ip detach <containerId>`: Detach the VPC IP; the container loses its VPC connection and the IP stays reserved. Always asks first.

## tir vm

- `e2ectl tir vm image list`: List VM OS images, one row per version, with whether each runs on CPU and GPU plans.
- `e2ectl tir vm plan list`: List VM plans with their hourly and committed plan ids. Pass --image-version-id to see only the plans that fit an image.
- `e2ectl tir vm list`: List the VMs in the project and location.
- `e2ectl tir vm get <vmId>`: Show one VM: plan, image, IPs, SSH command and launch progress.
- `e2ectl tir vm create`: Launch one VM, or up to 10 with --count, from a VM image or a snapshot on a plan, or on a private cluster with --private-cluster-id. Asks first on a committed plan.
- `e2ectl tir vm update <vmId>`: Change one thing: --name, convert to committed (--billing-type committed --committed-plan-id), or --post-commit-behavior (committed VM).
- `e2ectl tir vm upgrade <vmId>`: Change the plan of a stopped hourly VM; it then starts on the new plan. Always asks first. Use update to convert to committed on the same plan.
- `e2ectl tir vm resize <vmId>`: Grow the VM disk; it never shrinks, and storage above the plan's included size is billed per GB. Then grow the partition inside the guest.
- `e2ectl tir vm start <vmId>`: Start a stopped VM.
- `e2ectl tir vm stop <vmId>`: Stop an hourly VM. Compute billing stops; the disk is kept. Asks first only when local NVMe storage would be erased.
- `e2ectl tir vm restart <vmId>`: Restart a running VM.
- `e2ectl tir vm relaunch <vmId>`: Retry a launch that failed or is stuck.
- `e2ectl tir vm delete <vmId>`: Delete a VM and its disk. Always asks first. Its snapshots are kept and still billed; delete them with `e2ectl tir vm snapshot delete`.
- `e2ectl tir vm ssh-key attach <vmId>`: Authorise your saved SSH keys on the VM.
- `e2ectl tir vm ssh-key detach <vmId>`: Remove SSH keys from the VM. Asks first.
- `e2ectl tir vm security-group list <vmId>`: List the security groups attached to the VM.
- `e2ectl tir vm security-group attach <vmId>`: Attach security groups (1 to 5 ids per call).
- `e2ectl tir vm security-group detach <vmId>`: Detach security groups, one call each. Asks first.
- `e2ectl tir vm vpc attach <vmId>`: Join a VPC or move the VM from another. A running VM restarts.
- `e2ectl tir vm vpc detach <vmId>`: Leave a VPC; the VM returns to the project's private network. Asks first.
- `e2ectl tir vm reserved-ip attach <vmId>`: Attach a free reserved IP from this location.
- `e2ectl tir vm reserved-ip detach <vmId>`: Detach a reserved IP. Asks first.
- `e2ectl tir vm public-ip detach <vmId>`: Release the VM's own (non-reserved) public IP. Asks first.
- `e2ectl tir vm dataset list <vmId>`: List the datasets of a VM.
- `e2ectl tir vm dataset attach <vmId>`: Attach datasets. A running VM asks before a restart.
- `e2ectl tir vm dataset detach <vmId>`: Detach datasets. Asks first.
- `e2ectl tir vm sfs list <vmId>`: List the SFS of a VM.
- `e2ectl tir vm sfs attach <vmId>`: Attach SFS. A running VM asks before a restart.
- `e2ectl tir vm sfs detach <vmId>`: Detach SFS. Asks first.
- `e2ectl tir vm pfs list <vmId>`: List the PFS (Delhi only) of a VM.
- `e2ectl tir vm pfs attach <vmId>`: Attach PFS (Delhi only). A running VM asks before a restart.
- `e2ectl tir vm pfs detach <vmId>`: Detach PFS (Delhi only). Asks first.
- `e2ectl tir vm alert list <vmId>`: List the alerts of a VM.
- `e2ectl tir vm alert attach <vmId>`: Attach alert rules to a running VM.
- `e2ectl tir vm alert detach <vmId>`: Detach alert rules from the VM. Asks first.
- `e2ectl tir vm startup-script attach <vmId>`: Attach startup scripts. One attached to a running VM runs at its next start or restart.
- `e2ectl tir vm startup-script detach <vmId>`: Detach startup scripts from the VM. Asks first.
- `e2ectl tir vm snapshot list`: List the project's VM snapshots, newest first, including snapshots of deleted VMs.
- `e2ectl tir vm snapshot create <vmId>`: Take a snapshot of a running or stopped VM's disk. Does not ask; nothing is charged up front. A ready snapshot is billed for the storage it keeps until you delete it, even after its VM is deleted.
- `e2ectl tir vm snapshot update <snapshotId>`: Rename a snapshot. The name is a label only. The snapshot's VM must still exist.
- `e2ectl tir vm snapshot delete <snapshotId>`: Delete a snapshot, also after its VM is deleted; its storage billing stops. Always asks first.
- `e2ectl tir vm snapshot restore <snapshotId>`: Replace the VM's disk with the snapshot. Changes since it was taken are lost and the VM stays offline until it finishes; check `vm get` afterwards, because the restore may start it or leave it stopped. Always asks first.
- `e2ectl tir vm snapshot schedule get <vmId>`: Show the VM's automatic-snapshot schedule: on or off, cron (IST) and how many to keep.
- `e2ectl tir vm snapshot schedule update <vmId>`: Turn automatic snapshots on or change them (--cron and/or --retention), or off (--disable). A flag left out keeps its current value. Scheduled snapshots beyond the keep count are deleted, oldest first; manual ones are kept. A ready snapshot is billed for the storage it keeps until you delete it, even after its VM is deleted.

## tir sfs

- `e2ectl tir sfs list`: List the SFS in this project.
- `e2ectl tir sfs get <sfsId>`: Show one SFS.
- `e2ectl tir sfs create`: Create an SFS. It is ready at once; mount it on a container or training cluster.
- `e2ectl tir sfs resize <sfsId>`: Grow an SFS. It stays mounted and online; it cannot shrink.
- `e2ectl tir sfs delete <sfsId>`: Delete an SFS that nothing mounts, and its files.

## tir pfs

- `e2ectl tir pfs list`: List the PFS in this project.
- `e2ectl tir pfs get <pfsId>`: Show one PFS.
- `e2ectl tir pfs create`: Create a PFS. It takes a while to set up; pass --wait to wait until it is ok.
- `e2ectl tir pfs resize <pfsId>`: Grow a PFS that is ok. With --wait, also checks that the new size applied.
- `e2ectl tir pfs delete <pfsId>`: Delete a PFS that nothing mounts, and its files.

## tir dataset

- `e2ectl tir dataset list`: List the datasets in this project and location.
- `e2ectl tir dataset get <datasetId>`: Show one dataset. Keys are never shown; see credential get.
- `e2ectl tir dataset create`: Create a dataset: a new object storage bucket (--type eos) or a disk (--type disk).
- `e2ectl tir dataset resize <datasetId>`: Grow a disk dataset. It stays online; it cannot shrink.
- `e2ectl tir dataset delete <datasetId>`: Delete a dataset that nothing mounts. An eos dataset deletes its bucket and every object in it.
- `e2ectl tir dataset empty <datasetId>`: Empty an object storage dataset: delete every object and every older version. The bucket stays. Refused while something mounts it.
- `e2ectl tir dataset object list <datasetId>`: List the files and folders at the top of the bucket, or in one folder.
- `e2ectl tir dataset object upload <datasetId>`: Upload one file, up to 5 GB. A file with the same name is replaced. Storage is billed at the Object Storage rate.
- `e2ectl tir dataset object download <datasetId>`: Download one file (its latest version). An existing local file is kept unless --force.
- `e2ectl tir dataset object delete <datasetId>`: Delete one file from the bucket.
- `e2ectl tir dataset credential get <datasetId>`: Print the endpoint, bucket, access key and secret key of an eos dataset, for mc or s3 tools. This prints a secret.

## tir registry

- `e2ectl tir registry list`: List the registries in this project.
- `e2ectl tir registry get <registryId>`: Show one registry: host, username and size.
- `e2ectl tir registry create`: Create a registry and its push and pull user. Storage is billed per GB.
- `e2ectl tir registry delete <registryId>`: Delete a registry and every image in it. It runs in the background. Deleting and creating again is the only way to change the password.
- `e2ectl tir registry credential get <registryId>`: Print the host, username and password for docker login. This prints a secret.
- `e2ectl tir registry repository list <registryId>`: List every repository in a registry.
- `e2ectl tir registry repository delete <registryId>`: Delete a repository and every image and tag in it.
- `e2ectl tir registry tag list <registryId>`: List the newest tags of a repository with their digests and full image names. Older tags may be missing.
- `e2ectl tir registry tag delete <registryId>`: Delete the image a tag points to. Every other tag on the same image goes too.

## tir ssh-key

- `e2ectl tir ssh-key list`: List your TIR SSH keys.
- `e2ectl tir ssh-key get <sshKeyId>`: Show one SSH key and the containers, VMs and training clusters that use it.
- `e2ectl tir ssh-key create`: Add a public key. If the same key is already saved, that key is returned and nothing is added.
- `e2ectl tir ssh-key delete <sshKeyId>`: Delete a key that nothing uses.

## tir security-group

- `e2ectl tir security-group list`: List security groups. The default one allows SSH and is used when you give SSH keys without a group.
- `e2ectl tir security-group get <securityGroupId>`: Show one security group with its rules and attachments.
- `e2ectl tir security-group create`: Create a security group from a JSON rules file.
- `e2ectl tir security-group update <securityGroupId>`: Rename a security group, change its description, or replace all its rules. Attached resources pick up new rules in the background.
- `e2ectl tir security-group delete <securityGroupId>`: Delete a security group. The default SSH group cannot be deleted.

## tir reserved-ip

- `e2ectl tir reserved-ip list`: List reserved IPs, with your limit and how many are left. For one IP, use --json and jq, for example: jq '.items[] | select(.id == 77)'.
- `e2ectl tir reserved-ip create`: Reserve a new public IP. It charges one month now and is billed monthly while reserved; see the console for the price. Asks first.
- `e2ectl tir reserved-ip delete <reservedIpId>`: Release a reserved IP that is not attached to anything.
- `e2ectl tir reserved-ip reserve`: Keep the public IP a resource has now as a reserved IP. Charges one month now and is billed monthly while reserved. Asks first.

## tir vpc-ip

- `e2ectl tir vpc-ip list`: List the VPC IPs of the project and location, with their ids.
- `e2ectl tir vpc-ip create`: Reserve a VPC IP from an active MyAccount VPC that has an E2E address range and is in the same location.
- `e2ectl tir vpc-ip delete <vpcIpId>`: Release a VPC IP that is not attached to anything.

## tir vpc

- `e2ectl tir vpc list`: List the VPCs in the project and location.
- `e2ectl tir vpc get <vpcId>`: Show one VPC: its range, status, free IPs and how many resources use it.
- `e2ectl tir vpc create`: Create a VPC from a private IPv4 range. It is billed while it exists.
- `e2ectl tir vpc update <vpcId>`: Rename a VPC.
- `e2ectl tir vpc delete <vpcId>`: Delete a VPC that nothing uses. Always asks first.

## tir startup-script

- `e2ectl tir startup-script list`: List the startup scripts in the project.
- `e2ectl tir startup-script get <startupScriptId>`: Show one startup script with its text.
- `e2ectl tir startup-script create`: Save a Bash startup script. Give its text with --file or --script.
- `e2ectl tir startup-script update <startupScriptId>`: Rename a startup script or replace its text. New text reaches every container and VM that uses it and runs at their next start.
- `e2ectl tir startup-script delete <startupScriptId>`: Delete a startup script. Refused while a container or VM uses it.

## tir training-cluster

- `e2ectl tir training-cluster plan list`: List GPU plans for training clusters, with per-node prices and free nodes.
- `e2ectl tir training-cluster image list`: List the Slurm images and versions a cluster can run.
- `e2ectl tir training-cluster list`: List the training clusters in this project and location.
- `e2ectl tir training-cluster get <clusterId>`: Show one training cluster and how to connect to it.
- `e2ectl tir training-cluster create`: Create a training cluster. Needs an SSH key and at least one SFS, PFS or dataset mount. On a free-credit account, the cluster is deleted if your credits go negative.
- `e2ectl tir training-cluster delete <clusterId>`: Delete a training cluster. Returns when the record is gone; mounted storage is kept.
- `e2ectl tir training-cluster terminate <clusterId>`: Stop a training cluster for good: nodes are released and billing stops (a private cluster stays billed). The record stays until you delete it.
- `e2ectl tir training-cluster scale <clusterId>`: Change the node count of a running cluster on hourly billing or a private cluster. Always asks first; going up shows the price. Going down needs the nodes to remove (from node list).
- `e2ectl tir training-cluster restart <clusterId>`: Restart a running cluster: all of it, its workers, or its login service.
- `e2ectl tir training-cluster reconfigure <clusterId>`: Apply the cluster's saved settings to it again (the console's Reconfigure Cluster), from Creating until Running.
- `e2ectl tir training-cluster update <clusterId>`: Change the image of a running cluster, or convert a running hourly cluster to committed billing. One change per call.
- `e2ectl tir training-cluster ssh-key attach <clusterId>`: Add your SSH keys. Keys other members added stay.
- `e2ectl tir training-cluster ssh-key detach <clusterId>`: Remove SSH keys. At least one must stay.
- `e2ectl tir training-cluster node list <clusterId>`: List the nodes, their Slurm state and GPU (XID) errors.
- `e2ectl tir training-cluster node reboot <clusterId>`: Reboot a node that reports GPU (XID) errors.
- `e2ectl tir training-cluster job list <clusterId>`: List the Slurm queue (refreshed every 15 s). Platform GPU checks are labelled.
- `e2ectl tir training-cluster sfs list <clusterId>`: List the mounted SFS.
- `e2ectl tir training-cluster sfs attach <clusterId>`: Mount SFS.
- `e2ectl tir training-cluster sfs detach <clusterId>`: Unmount SFS. At least one storage must stay mounted.
- `e2ectl tir training-cluster pfs list <clusterId>`: List the mounted PFS (Delhi only).
- `e2ectl tir training-cluster pfs attach <clusterId>`: Mount PFS (Delhi only).
- `e2ectl tir training-cluster pfs detach <clusterId>`: Unmount PFS (Delhi only). At least one storage must stay mounted.
- `e2ectl tir training-cluster dataset list <clusterId>`: List the mounted datasets.
- `e2ectl tir training-cluster dataset attach <clusterId>`: Mount datasets (read-only).
- `e2ectl tir training-cluster dataset detach <clusterId>`: Unmount datasets. At least one storage must stay mounted.
- `e2ectl tir training-cluster slurm-config get <clusterId>`: Show the saved Slurm configuration.
- `e2ectl tir training-cluster slurm-config update <clusterId>`: Apply a Slurm configuration to a running cluster. Fields the file leaves out keep their value; partitions replace the saved list.
- `e2ectl tir training-cluster partition list <clusterId>`: List the partitions: Slurm's live ones, the platform's, and saved ones Slurm does not show.
- `e2ectl tir training-cluster partition add <clusterId>`: Add a partition (up to 20).
- `e2ectl tir training-cluster partition update <clusterId>`: Change a partition. A partition is renamed by removing it and adding it again.
- `e2ectl tir training-cluster partition remove <clusterId>`: Remove a partition. Queued jobs that name it will not be scheduled.
- `e2ectl tir training-cluster log list <clusterId>`: Print one replica's log, the first unless --replica-name names one.
- `e2ectl tir training-cluster metric list <clusterId>`: Show every figure of a cluster and its nodes. GPU figures are averages over the last 5 minutes; job and node counts are current.
- `e2ectl tir training-cluster metric get <clusterId>`: Show the latest value of one metric; --json has the series. A GPU metric has one series per node, the average of its GPUs.
- `e2ectl tir training-cluster security-group list <clusterId>`: List the security groups attached to a cluster.
- `e2ectl tir training-cluster security-group attach <clusterId>`: Attach up to five security groups. After a failure, reports which landed.
- `e2ectl tir training-cluster security-group detach <clusterId>`: Detach security groups. At least one must stay.
- `e2ectl tir training-cluster reserved-ip attach <clusterId>`: Attach an available reserved IP from this project and location.
- `e2ectl tir training-cluster reserved-ip detach <clusterId>`: Detach a reserved IP; it stays reserved and billed. The cluster must keep one public IP.
- `e2ectl tir training-cluster vpc get <clusterId>`: Show the cluster's VPC and the login node's address on it.
- `e2ectl tir training-cluster vpc attach <clusterId>`: Put the login node on a VPC, replacing the one it is on. Asks first: the login node restarts.
- `e2ectl tir training-cluster vpc detach <clusterId>`: Take the login node off its VPC. Asks first: the login node restarts.
- `e2ectl tir training-cluster vpc-ip list <clusterId>`: Show the VPC IP attached to a cluster and its connection.
- `e2ectl tir training-cluster vpc-ip detach <clusterId>`: Detach the VPC IP; the cluster loses its VPC connection and the IP stays reserved.
- `e2ectl tir training-cluster alert list <clusterId>`: List the alert rules attached to a cluster.
- `e2ectl tir training-cluster alert attach <clusterId>`: Attach alert rules. After a failure, reports which were attached.
- `e2ectl tir training-cluster alert detach <clusterId>`: Detach alert rules from a cluster; the rules are kept.
- `e2ectl tir training-cluster login get <clusterId>`: Show whether login users are on, and where home directories are.
- `e2ectl tir training-cluster login enable <clusterId>`: Turn login users on. Asks first: the cluster's login service and controller restart. Home directories go on a mounted SFS or PFS.
- `e2ectl tir training-cluster login disable <clusterId>`: Turn login users off on this cluster. Every group loses its access to it; users and groups are kept.
- `e2ectl tir training-cluster login user list <clusterId>`: List login users and their SSH keys.
- `e2ectl tir training-cluster login user create <clusterId>`: Create a login user. It can log in once a group it is in has access. Pass its SSH keys now: a user created without one cannot get one later.
- `e2ectl tir training-cluster login user delete <clusterId>`: Delete a login user from every training cluster in the project and location. Asks you to type its name.
- `e2ectl tir training-cluster login ssh-key attach <clusterId>`: Let your SSH keys log in as a login user.
- `e2ectl tir training-cluster login ssh-key detach <clusterId>`: Stop SSH keys from logging in as a login user.
- `e2ectl tir training-cluster login group list <clusterId>`: List login groups, their users, and whether they have access to this cluster.
- `e2ectl tir training-cluster login group create <clusterId>`: Create a login group.
- `e2ectl tir training-cluster login group delete <clusterId>`: Delete a login group from every training cluster; its users are kept. Asks you to type its name.
- `e2ectl tir training-cluster login group attach <clusterId>`: Let login groups log in to this cluster.
- `e2ectl tir training-cluster login group detach <clusterId>`: Stop login groups from logging in to this cluster.
- `e2ectl tir training-cluster login member attach <clusterId>`: Put login users in a group. They get the access the group has.
- `e2ectl tir training-cluster login member detach <clusterId>`: Take login users out of a group. They lose the access it gave.
- `e2ectl tir training-cluster health-check list`: List the checks you can run, the nodes and durations each takes, and the presets that group them.
- `e2ectl tir training-cluster health-check run list <clusterId>`: List the runs in progress and how far each is.
- `e2ectl tir training-cluster health-check run get <clusterId>`: Show a run and each node's results.
- `e2ectl tir training-cluster health-check run start <clusterId>`: Run health checks on idle nodes of a running cluster. Asks first. The checks drive every GPU to its power limit and run as low-priority jobs: a job you submit to a node stops the checks on it.
- `e2ectl tir training-cluster health-check run stop <clusterId>`: Cancel a run in progress. Asks first. Results already in are kept. Cancelling the checks of a new cluster makes it Running right away.
- `e2ectl tir training-cluster health-check node list <clusterId>`: List the nodes with each one's last result.
- `e2ectl tir training-cluster health-check node get <clusterId>`: Show every check of a node's last run.
- `e2ectl tir training-cluster health-check schedule get <clusterId>`: Show the schedule and its next run.
- `e2ectl tir training-cluster health-check schedule create <clusterId>`: Check nodes of a running cluster every day, week or month. Asks first. The checks drive every GPU to its power limit and run as low-priority jobs: a job you submit to a node stops the checks on it.
- `e2ectl tir training-cluster health-check schedule update <clusterId>`: Change the schedule. A flag left out keeps its current value. Asks first unless the schedule is paused.
- `e2ectl tir training-cluster health-check schedule enable <clusterId>`: Turn a paused schedule back on. Asks first.
- `e2ectl tir training-cluster health-check schedule disable <clusterId>`: Pause the schedule. A run already in progress carries on.
- `e2ectl tir training-cluster health-check schedule delete <clusterId>`: Delete the schedule. Asks first. A run already in progress carries on, and past results stay.

## tir alert

- `e2ectl tir alert group list`: List the notification groups in this project.
- `e2ectl tir alert group get <groupId>`: Show one notification group.
- `e2ectl tir alert group create`: Create a notification group.
- `e2ectl tir alert group update <groupId>`: Change a notification group. Only the flags given change; --member-email replaces the members.
- `e2ectl tir alert group test`: Send a sample alert to Slack to check a webhook URL or a bot token and channel before you save them in a group.
- `e2ectl tir alert list`: List the alert rules in this project and location.
- `e2ectl tir alert get <alertId>`: Show one alert rule and the resources it is attached to.
- `e2ectl tir alert create`: Create an alert rule for one resource type: container, vm, training-cluster, endpoint, load-balancer, autoscale-group, database. It watches nothing until you attach it, for example with `e2ectl tir container alert attach <containerId> --alert-id <id>`.
- `e2ectl tir alert update <alertId>`: Change an alert rule. Only the flags given change; --group-id replaces the groups.
- `e2ectl tir alert delete <alertId>`: Delete an alert rule. It is detached from every resource it watches.

## tir token

- `e2ectl tir token list`: List the API tokens you made in this project. Keys are masked.
- `e2ectl tir token create`: Create an E2E API key and token. They are shown once, here only.
- `e2ectl tir token delete <tokenId>`: Revoke an API token. Warns when it is the one e2ectl is using.

## tir kubernetes

- `e2ectl tir kubernetes version list`: List the versions offered for new clusters.
- `e2ectl tir kubernetes plan list`: List Kubernetes plans with their hourly and committed plan ids, price and free nodes, plus the storage price per GB-month.
- `e2ectl tir kubernetes list`: List the Kubernetes clusters in the project and location.
- `e2ectl tir kubernetes get <clusterId>`: Show one cluster: status, version, VPC, API endpoint, pools and nodes.
- `e2ectl tir kubernetes create`: Create a cluster with one worker pool. Asks first on a committed plan.
- `e2ectl tir kubernetes delete <clusterId>`: Delete a cluster, its pools, nodes and volumes. Asks first.
- `e2ectl tir kubernetes kubeconfig get <clusterId>`: Print the cluster kubeconfig (YAML) to stdout. It is a full admin credential and cannot be revoked.
- `e2ectl tir kubernetes kubeconfig update <clusterId>`: Merge the cluster kubeconfig into your kubeconfig file and switch to it. Never overwrites another entry without asking.
- `e2ectl tir kubernetes node-pool list <clusterId>`: List the cluster control plane and worker pools.
- `e2ectl tir kubernetes node-pool get <clusterId> <nodePoolId>`: Show one pool, its nodes and its size or autoscaling settings.
- `e2ectl tir kubernetes node-pool create <clusterId>`: Add a worker pool. Asks first on a committed plan, and before a GPU pool on a cluster without the GPU operator.
- `e2ectl tir kubernetes node-pool scale <clusterId> <nodePoolId>`: Set a fixed size with --nodes, or autoscale with --min-nodes/--max-nodes and a target. Worker pools only. Adding or removing nodes asks first.
- `e2ectl tir kubernetes node-pool update <clusterId> <nodePoolId>`: Replace labels/taints (worker pools), change a committed pool renewal, or move a pool to committed with --billing-type committed --committed-plan-id.
- `e2ectl tir kubernetes node-pool delete <clusterId> <nodePoolId>`: Delete a worker pool. Asks first.
- `e2ectl tir kubernetes reserved-ip list <clusterId>`: List the reserved IPs in the LoadBalancer pool.
- `e2ectl tir kubernetes reserved-ip attach <clusterId>`: Attach public reserved IPs to the LoadBalancer pool.
- `e2ectl tir kubernetes reserved-ip detach <clusterId>`: Detach reserved IPs, one call each, stopping at the first failure. Asks first.
- `e2ectl tir kubernetes metric list <clusterId>`: Show cluster health and one row per node.

## tir token-factory

- `e2ectl tir token-factory model list`: List the models this project can call, active only, with prices per million tokens.
- `e2ectl tir token-factory model get <model>`: Show one model: its facts, prices and API base URL. \<model> is the model ID from `e2ectl tir token-factory model list`.
- `e2ectl tir token-factory model metric list <model>`: Show one model's requests, tokens, latency and cost in this project. Cost is an estimate at the project's prices; the bill is final. Figures can be up to a minute old.
- `e2ectl tir token-factory api-key list`: List the project API keys, newest first. Revoked keys are not listed; the creator is not shown.
- `e2ectl tir token-factory api-key create`: Create an API key for this project. Creating it is free; requests made with it are billed per token to the account that owns the project until the key is revoked. The full key is shown once.
- `e2ectl tir token-factory api-key block <id>`: Block one API key. Requests with it are refused from the next request until it is unblocked; reversible and not billed.
- `e2ectl tir token-factory api-key unblock <id>`: Unblock a key this project blocked. A key blocked by Token Factory support stays blocked.
- `e2ectl tir token-factory api-key delete <id>`: Revoke one API key permanently. Requests with it fail at once; revoking does not refund charges already made. This cannot be undone.
- `e2ectl tir token-factory analytics get`: Show the project's requests and tokens over a window, the change from the window before, and a per-model table. Figures can be up to a minute old.
- `e2ectl tir token-factory account get`: Show whether Token Factory is blocked for this project and why: a negative balance, a suspension or a support block. This is what the console banner reads.

## tir vector-db

- `e2ectl tir vector-db plan list`: List the hourly CPU plans for vector databases, with price, size and free capacity.
- `e2ectl tir vector-db list`: List the vector databases in this project and location.
- `e2ectl tir vector-db get <vectorDbId>`: Show one vector database. It never prints the API keys.
- `e2ectl tir vector-db create`: Create a vector database with one default collection and a 30 GB disk per node. Compute bills from success, even while it deploys.
- `e2ectl tir vector-db resize <vectorDbId>`: Grow the disk of every node. A larger disk bills per GB-month on every node and cannot shrink.
- `e2ectl tir vector-db scale <vectorDbId>`: Add nodes. They bill now and cannot be removed. Asks first and shows the price.
- `e2ectl tir vector-db start <vectorDbId>`: Start a stopped vector database. Compute billing resumes.
- `e2ectl tir vector-db stop <vectorDbId>`: Stop a vector database. Compute billing stops; disks and snapshots stay and stay billed.
- `e2ectl tir vector-db delete <vectorDbId>`: Delete a vector database, every collection and every snapshot. All charges stop when the delete succeeds.
- `e2ectl tir vector-db snapshot list <vectorDbId>`: List snapshots, newest first.
- `e2ectl tir vector-db snapshot create <vectorDbId>`: Take a snapshot of every collection. It is billed by its size per month until deleted.
- `e2ectl tir vector-db snapshot restore <vectorDbId> <snapshotId>`: Restore a created snapshot onto the database. Data written since the snapshot is lost; scaling and the dashboard are blocked while it restores. A snapshot taken before a scale-up may fail to restore.
- `e2ectl tir vector-db snapshot delete <vectorDbId> <snapshotId>`: Delete a snapshot's stored copy and end its charge.
- `e2ectl tir vector-db metric list <vectorDbId>`: Show the overview counts: cluster peers, collections and vectors.
- `e2ectl tir vector-db metric get <vectorDbId>`: Show one metric series. Hardware metrics are per node; service metrics are one series. Use --json for the series.
- `e2ectl tir vector-db credential get <vectorDbId>`: Print the endpoint, dashboard URL and both API keys. Keep keys out of source code and shell history.

## tir parameter-group

- `e2ectl tir parameter-group template list`: List the parameter-group templates.
- `e2ectl tir parameter-group template get <templateId>`: Show one template with every tunable parameter.
- `e2ectl tir parameter-group list`: List the parameter groups you created in this project and location.
- `e2ectl tir parameter-group get <parameterGroupId>`: Show one parameter group with its overrides and attached databases.
- `e2ectl tir parameter-group create`: Create a parameter group from a template. Overrides are optional.
- `e2ectl tir parameter-group update <parameterGroupId>`: Edit a parameter group. --parameter merges into the current overrides and is applied to attached running databases now.
- `e2ectl tir parameter-group delete <parameterGroupId>`: Delete an unattached parameter group. Always asks first.

## tir database

- `e2ectl tir database plan list`: List the hourly database plans, cheapest first.
- `e2ectl tir database engine list`: List the launchable PostgreSQL versions.
- `e2ectl tir database extension list`: List the installable extensions.
- `e2ectl tir database extension add <databaseId>`: Install extensions on a running database. Additions only; it does not restart.
- `e2ectl tir database replica add <databaseId>`: Add one read replica on the primary plan and storage. It adds another node to the bill; storage is billed separately. Always asks first.
- `e2ectl tir database replica remove <databaseId>`: Remove a named read replica. Always asks first.
- `e2ectl tir database allowlist list <databaseId>`: Show the allowlist.
- `e2ectl tir database allowlist update <databaseId>`: Replace the whole allowlist with the given ranges. Entries left out lose access and the command asks first.
- `e2ectl tir database parameter-group attach <databaseId>`: Attach a parameter group. Without --restart some settings apply only after a restart.
- `e2ectl tir database parameter-group detach <databaseId>`: Detach the parameter group. The database keeps its current settings until another group is attached.
- `e2ectl tir database vpc attach <databaseId>`: Move the database onto a VPC subnet. Every node restarts and connections are dropped. Always asks first.
- `e2ectl tir database vpc detach <databaseId>`: Detach the customer VPC and fall back onto the project default. Every node restarts. Always asks first.
- `e2ectl tir database snapshot schedule get <databaseId>`: Show the schedule as stored.
- `e2ectl tir database snapshot schedule update <databaseId>`: Turn automatic snapshots on or edit them. A flag left out keeps its current value. --disable turns them off and keeps existing snapshots.
- `e2ectl tir database snapshot list <databaseId>`: List the snapshots, newest first.
- `e2ectl tir database snapshot create <databaseId>`: Take a snapshot of the primary. Snapshots consume storage, which is billed.
- `e2ectl tir database snapshot delete <databaseId> <snapshotId>`: Delete one snapshot. Always asks first.
- `e2ectl tir database snapshot restore <databaseId> <snapshotId>`: Create a new database from a completed snapshot. The source is untouched and the new database is billed.
- `e2ectl tir database user list <databaseId>`: List the live customer logins. Platform roles are hidden.
- `e2ectl tir database user reset-password <databaseId> <username>`: Set a new password for a login. The password is never printed.
- `e2ectl tir database metric list <databaseId>`: Show current, average, peak and minimum for every metric.
- `e2ectl tir database metric get <databaseId>`: Show one metric series.
- `e2ectl tir database node list <databaseId>`: List the primary and each replica with live usage.
- `e2ectl tir database activity list <databaseId>`: List the activity trail, newest first.
- `e2ectl tir database alert list <databaseId>`: List the alerts attached to the database.
- `e2ectl tir database alert attach <databaseId>`: Attach an existing database alert. The rule comes from `e2ectl tir alert list --resource-type database`.
- `e2ectl tir database alert detach <databaseId>`: Detach an alert. Always asks first.
- `e2ectl tir database list`: List the databases in the project and location, newest first.
- `e2ectl tir database get <databaseId>`: Show one database with its endpoints, VPC, allowlist, parameter group and launch progress.
- `e2ectl tir database create`: Create a single-node PostgreSQL database. It is billed from creation; a launch can take up to 25 minutes.
- `e2ectl tir database start <databaseId>`: Start a stopped database.
- `e2ectl tir database stop <databaseId>`: Stop a running database. Data and storage are kept; connections are dropped. Stopping does not end charges; charges run until you delete the database.
- `e2ectl tir database restart <databaseId>`: Restart every node of a running database.
- `e2ectl tir database resize <databaseId>`: Grow the disk. Storage never shrinks.
- `e2ectl tir database relaunch <databaseId>`: Re-run a launch that ended failed.
- `e2ectl tir database delete <databaseId>`: Delete a database, its nodes, storage and snapshots. Billing continues until the delete finishes. Always asks first.
- `e2ectl tir database connect <databaseId>`: Show how to connect: host, port, database, login and SSL. Never prints a password.

## tir model-library

- `e2ectl tir model-library list`: List the catalogue models visible to this account. --search matches name, provider and slug.
- `e2ectl tir model-library get <slug>`: Show one catalogue model: its HF id, whether it needs a Hugging Face external integration, and the GPU sizes it fits. Prints the framework/plan discovery steps, not a ready deploy command.

## tir model

- `e2ectl tir model list`: List the model repositories in this project and location.
- `e2ectl tir model get <modelId>`: Show one model repository. The bucket keys are never shown here; use credential get.
- `e2ectl tir model create`: Import a model repository. A new bucket is billed at the Object Storage rate. It does not print the secret.
- `e2ectl tir model delete <modelId>`: Delete a model repository. A new bucket is deleted with its files; an existing or external bucket is kept.
- `e2ectl tir model credential get <modelId>`: Print the bucket endpoint, bucket, access key and secret key, for mc or s3 tools. This prints a secret.
- `e2ectl tir model object list <modelId>`: List files and folders in the repository bucket.
- `e2ectl tir model object upload <modelId>`: Upload one file, up to 5 GB. A file with the same name is replaced. Storage is billed at the Object Storage rate.
- `e2ectl tir model object download <modelId>`: Download one file. An existing local file is kept unless --force.
- `e2ectl tir model object delete <modelId>`: Delete one object from the repository bucket.

## tir external-integration

- `e2ectl tir external-integration list`: List the project's external integrations of one type: id, name and type. The id of a Hugging Face one is what --hf-integration-id takes. The token is never shown.
- `e2ectl tir external-integration create`: Create an external integration from your Hugging Face token, GitHub access token or W&B key.
- `e2ectl tir external-integration update <integrationId>`: Rename a Hugging Face or Weights & Biases external integration, or replace its token.
- `e2ectl tir external-integration delete <integrationId>`: Delete an external integration. E2E does not check whether an endpoint or job still uses it.

## tir endpoint

- `e2ectl tir endpoint framework list`: List the frameworks and versions visible to this account. Marks which ones create can deploy.
- `e2ectl tir endpoint plan list`: List CPU and GPU plans for a framework-mode create, with hourly and committed ids.
- `e2ectl tir endpoint list`: List the model endpoints in this project and location.
- `e2ectl tir endpoint get <endpointId>`: Show one model endpoint: plan, workers, status, URL, committed term and env keys.
- `e2ectl tir endpoint create`: Create a framework-mode model endpoint on a plan, or on a private cluster with --private-cluster-id. Hourly create states its rate; committed create asks before the charge.
- `e2ectl tir endpoint delete <endpointId>`: Delete a model endpoint. Workers stop billing when the delete succeeds; a committed charge is not refunded.
- `e2ectl tir endpoint start <endpointId>`: Start a stopped model endpoint. Workers resume and billing restarts.
- `e2ectl tir endpoint stop <endpointId>`: Stop an hourly model endpoint; workers stop billing. Committed endpoints cannot be stopped.
- `e2ectl tir endpoint restart <endpointId>`: Restart the workers of a ready model endpoint. Always asks first.
- `e2ectl tir endpoint upgrade <endpointId>`: Change the plan of an hourly endpoint. Refused on a committed endpoint. Always asks first and shows the price; a running endpoint's workers restart.
- `e2ectl tir endpoint update <endpointId>`: Rename, change env vars, or change the custom container. Asks when the endpoint is running, because it restarts, and for --post-commit-behavior delete.
- `e2ectl tir endpoint autoscale update <endpointId>`: Set the autoscaling worker policy. Raising the minimum asks first and shows the price.
- `e2ectl tir endpoint autoscale disable <endpointId>`: Turn autoscaling off and fix the worker count. Always asks first.
- `e2ectl tir endpoint log list <endpointId>`: One worker's log lines.
- `e2ectl tir endpoint access-log list <endpointId>`: List the request-log files available for this endpoint.
- `e2ectl tir endpoint access-log get <endpointId>`: Print one request-log file.
- `e2ectl tir endpoint worker list <endpointId>`: List the workers with status and node.
- `e2ectl tir endpoint worker get <endpointId> <workerName>`: Show one worker, including its events.
- `e2ectl tir endpoint worker restart <endpointId> <workerName>`: Remove one worker so a new one takes its place. Always asks first.
- `e2ectl tir endpoint metric list <endpointId>`: Current or summary value of every metric. For the series, run metric get.
- `e2ectl tir endpoint metric get <endpointId>`: One metric's series.
- `e2ectl tir endpoint alert list <endpointId>`: List the alerts attached.
- `e2ectl tir endpoint alert attach <endpointId>`: Attach alerts. The endpoint must be ready.
- `e2ectl tir endpoint alert detach <endpointId>`: Detach alerts. Always asks first.
- `e2ectl tir endpoint security-group list <endpointId>`: List the security groups attached.
- `e2ectl tir endpoint security-group attach <endpointId>`: Attach security groups to a model endpoint.
- `e2ectl tir endpoint security-group detach <endpointId>`: Detach security groups. Always asks first.
- `e2ectl tir endpoint vpc-ip attach <endpointId>`: Connect a reserved VPC IP so the endpoint is reachable on your VPC.
- `e2ectl tir endpoint vpc-ip detach <endpointId>`: Disconnect the VPC IP. Always asks first.
- `e2ectl tir endpoint async get <endpointId>`: Show the async configuration.
- `e2ectl tir endpoint async update <endpointId>`: Enable or disable async queues and their dataset destination. While async stays enabled, settings you do not pass are kept; disabling clears them.
- `e2ectl tir endpoint async request list <endpointId>`: List async request statuses.

## tir autoscale-group

- `e2ectl tir autoscale-group plan list`: List the hourly CPU VM plans, with the plan id --plan-id takes and the hourly price per VM.
- `e2ectl tir autoscale-group list`: List the Auto Scaling Groups in the project and location.
- `e2ectl tir autoscale-group get <groupId>`: Show one group: status, capacity, scaling, health, cost, schedules and VMs. Readings can be up to a minute old.
- `e2ectl tir autoscale-group create`: Create a group from a snapshot or a running VM. Every running VM is billed by the hour at the plan price; the first 30 GB of each disk is free and every GB above it is billed. Scaling out adds billed VMs.
- `e2ectl tir autoscale-group update <groupId>`: Change the standing band, scaling, speed and health check. The plan, disk and source are fixed. A group must be running, stopped or failed. Raising the band can add billed VMs; a higher minimum asks first.
- `e2ectl tir autoscale-group delete <groupId>`: Delete a group with every VM and disk in it. Asks first. A source snapshot is kept, and billed until you delete it.
- `e2ectl tir autoscale-group start <groupId>`: Start a stopped group; it returns to its minimum. Its VMs are billed again.
- `e2ectl tir autoscale-group stop <groupId>`: Stop a running group. Compute billing stops; disks above the free 30 GB keep billing.
- `e2ectl tir autoscale-group relaunch <groupId>`: Retry a stuck Creating launch or a failed launch of a group that never ran. Its VMs are billed once they start.
- `e2ectl tir autoscale-group scale <groupId>`: Hold a running group at a VM count for a few minutes, inside its band. To keep it, raise --min-vms with update. Scaling out adds billed VMs and asks first.
- `e2ectl tir autoscale-group vm list <groupId>`: List the VMs with status, addresses and their latest CPU and memory. Readings can be up to a minute old.
- `e2ectl tir autoscale-group vm metric list <groupId>`: One VM's CPU, load, memory, storage, disk and network over a window, and the VM roster. The series is in --json.
- `e2ectl tir autoscale-group metric list <groupId>`: The group's average CPU, memory and network and its VM count over a window. The series is in --json.
- `e2ectl tir autoscale-group activity list <groupId>`: Scale events and setting changes, newest first.
- `e2ectl tir autoscale-group schedule list <groupId>`: The group's schedules.
- `e2ectl tir autoscale-group schedule create <groupId>`: Add a rule to a scheduled group. Times are UTC. VMs a schedule adds are billed.
- `e2ectl tir autoscale-group schedule update <groupId> <scheduleId>`: Change a rule's cron, VM count, hold or name. Times are UTC. VMs a schedule adds are billed.
- `e2ectl tir autoscale-group schedule delete <groupId> <scheduleId>`: Remove a rule. Asks first. A scheduled group keeps at least one.
- `e2ectl tir autoscale-group ssh-key list <groupId>`: The keys on the group.
- `e2ectl tir autoscale-group ssh-key attach <groupId>`: Add saved SSH keys to every VM. The group must be running or stopped and have a security group.
- `e2ectl tir autoscale-group ssh-key detach <groupId>`: Remove SSH keys from every VM. Asks first.
- `e2ectl tir autoscale-group security-group list <groupId>`: The security groups on the group.
- `e2ectl tir autoscale-group security-group attach <groupId>`: Attach up to 5 security groups.
- `e2ectl tir autoscale-group security-group detach <groupId>`: Detach up to 5 security groups. Asks first. A group with SSH keys keeps at least one.
- `e2ectl tir autoscale-group vpc get <groupId>`: The group's VPC and each VM's address on it; the project's default network shows as none.
- `e2ectl tir autoscale-group vpc attach <groupId>`: Move a running or stopped group to a VPC. Every VM restarts; asks first when the group is running.
- `e2ectl tir autoscale-group vpc detach <groupId>`: Move the group back to the project's default network. Every VM restarts. Asks first.
- `e2ectl tir autoscale-group alert list <groupId>`: The alerts attached to the group, and whether they fire.
- `e2ectl tir autoscale-group alert attach <groupId>`: Attach alert rules to a running group. The rule id comes from e2ectl tir alert list --resource-type autoscale-group.
- `e2ectl tir autoscale-group alert detach <groupId>`: Detach alert rules. Asks first.
- `e2ectl tir autoscale-group load-balancer list <groupId>`: The load balancers and backend groups that send traffic to this group. Add the group to a load balancer with e2ectl tir load-balancer backend-group create \<loadBalancerId> --name \<name> --autoscale-group-id \<groupId>.

## tir load-balancer

- `e2ectl tir load-balancer list`: List the load balancers in the project and location.
- `e2ectl tir load-balancer get <loadBalancerId>`: Show a load balancer: status, address, plan, capacity, protocols, timeouts, backend groups and rules.
- `e2ectl tir load-balancer create`: Create a web (HTTP/HTTPS) load balancer on a plan. It is billed by the hour from when it first runs until it is deleted; HA (2 copies) doubles the rate. A committed plan charges its whole term once, when it first serves, and asks first. Add backend groups and rules after.
- `e2ectl tir load-balancer update <loadBalancerId>`: Rename a load balancer. Never asks; nothing about billing changes.
- `e2ectl tir load-balancer upgrade <loadBalancerId>`: Change the plan or HA of a running hourly load balancer. It is billed at the new rate from now. Always asks first; an HA change also moves traffic.
- `e2ectl tir load-balancer delete <loadBalancerId>`: Delete a load balancer with its listeners, backend groups and rules. Always asks. It keeps billing until deletion finishes.
- `e2ectl tir load-balancer plan list`: List the plans with their capacity and hourly and committed prices per instance; the plan id is what --plan-id takes.
- `e2ectl tir load-balancer backend-group list <loadBalancerId>`: List the backend groups of a load balancer.
- `e2ectl tir load-balancer backend-group get <loadBalancerId> <backendGroupId>`: Show a backend group and its backends.
- `e2ectl tir load-balancer backend-group create <loadBalancerId>`: Create a backend group of one kind: VMs, model endpoints or Auto Scaling Groups. A load balancer that is still starting takes groups too.
- `e2ectl tir load-balancer backend-group update <loadBalancerId> <backendGroupId>`: Change a backend group. A member flag replaces every member; health check flags left out keep their current values.
- `e2ectl tir load-balancer backend-group delete <loadBalancerId> <backendGroupId>`: Delete a backend group no rule forwards to. Always asks.
- `e2ectl tir load-balancer rule list <loadBalancerId>`: List the rules of a load balancer.
- `e2ectl tir load-balancer rule get <loadBalancerId> <ruleId>`: Show a rule.
- `e2ectl tir load-balancer rule create <loadBalancerId>`: Create a rule on a running load balancer. With no conditions it matches every request.
- `e2ectl tir load-balancer rule update <loadBalancerId> <ruleId>`: Change a rule. Each condition kind given replaces that kind; everything left out is kept.
- `e2ectl tir load-balancer rule delete <loadBalancerId> <ruleId>`: Delete a rule. Always asks.
- `e2ectl tir load-balancer domain get <loadBalancerId>`: Show the custom domain and its status. Each check is what requests a free certificate once your CNAME points here.
- `e2ectl tir load-balancer domain add <loadBalancerId>`: Add or replace the custom domain. A free certificate (Chennai only) turns HTTP on and asks first; elsewhere upload one with certificate create.
- `e2ectl tir load-balancer domain remove <loadBalancerId>`: Remove the custom domain; the E2E address keeps working. Always asks.
- `e2ectl tir load-balancer certificate list`: List the project certificates with their domains, expiry and the load balancers using them.
- `e2ectl tir load-balancer certificate create`: Upload a PEM certificate chain and its unencrypted private key. The key is never shown again.
- `e2ectl tir load-balancer certificate delete <certificateId>`: Delete a certificate no load balancer uses. Always asks.
- `e2ectl tir load-balancer metric list <loadBalancerId>`: Show the current value of every metric.
- `e2ectl tir load-balancer metric get <loadBalancerId>`: Show one metric over time; --json has the series.
- `e2ectl tir load-balancer log list <loadBalancerId>`: Show a snapshot of the latest lines (not a live tail).
- `e2ectl tir load-balancer security-group list <loadBalancerId>`: List the security groups attached to a load balancer.
- `e2ectl tir load-balancer security-group attach <loadBalancerId>`: Attach security groups. Make sure they allow ports 80 and 443 in, or public traffic stops.
- `e2ectl tir load-balancer security-group detach <loadBalancerId>`: Detach security groups. Always asks.
- `e2ectl tir load-balancer alert list <loadBalancerId>`: List the alerts attached to a load balancer. A new one already carries a few default alerts.
- `e2ectl tir load-balancer alert attach <loadBalancerId>`: Attach alerts to a running load balancer.
- `e2ectl tir load-balancer alert detach <loadBalancerId>`: Detach alerts; the alerts themselves are kept. Always asks.

## tir firewall

- `e2ectl tir firewall plan list`: List the plans with their size, the protection their licence includes and the hourly price; the plan id is what --plan-id takes.
- `e2ectl tir firewall list`: List the firewalls in this project and location.
- `e2ectl tir firewall get <firewallId>`: Show a firewall: status, plan, public and egress IPs, the FortiGate UI address and who may open it, and the published ports. Never the password.
- `e2ectl tir firewall create`: Create a firewall for an active VPC that has no firewall yet. It protects every active subnet of the VPC and answers on an available reserved IP. A firewall is billed by the hour while it runs: from when it first runs until you stop or delete it. Its reserved IP is billed on its own.
- `e2ectl tir firewall update <firewallId>`: Replace who may open the FortiGate UI. Closing it to everyone (--no-admin-source) asks first.
- `e2ectl tir firewall start <firewallId>`: Start a stopped firewall with its FortiGate configuration as you left it. Billing by the hour starts again.
- `e2ectl tir firewall stop <firewallId>`: Stop a running firewall. Everything that passes through it (the VPC's internet access, port forwards, VPN) stops until you start it; the configuration is kept and billing stops. Asks first.
- `e2ectl tir firewall rebuild <firewallId>`: Reset a running or failed firewall to factory settings: its FortiGate configuration is erased and a new one-time admin password is made. Traffic stops for a few minutes. Asks first.
- `e2ectl tir firewall delete <firewallId>`: Delete a firewall and its FortiGate configuration; VMs in the VPC reach the internet directly again. It is billed until the delete finishes; the reserved IP is kept. Always asks.
- `e2ectl tir firewall port add <firewallId>`: Publish one port on the public IP.
- `e2ectl tir firewall port remove <firewallId>`: Close one port on the public IP; traffic your FortiGate forwards on it stops. Asks first.
- `e2ectl tir firewall credential get <firewallId>`: Show the FortiGate UI address, username and admin password of a running firewall, once: TIR deletes its copy as it answers, so save it. After a rebuild a new password can be shown once. Always asks.

## tir private-cluster

- `e2ectl tir private-cluster plan list`: List the GPU plans a private cluster can use in this location, with free nodes. Committed plan ids and prices are in --json.
- `e2ectl tir private-cluster list`: List the private clusters of the account in this location.
- `e2ectl tir private-cluster get <clusterId>`: Show one private cluster: plan, billing, nodes and how they are allocated to projects.
- `e2ectl tir private-cluster create`: Create a private cluster of dedicated GPU nodes. Billing starts at once for every node, used or not, until you delete it; nodes cannot be removed later. Asks first; --force skips.
- `e2ectl tir private-cluster node list <clusterId>`: List the project's nodes of a private cluster: free GPUs, CPU and memory, and each node's local storage for training-cluster create --local-storage-id.
- `e2ectl tir private-cluster allocation add <clusterId>`: Allocate more of the cluster's unallocated nodes to the project. No extra charge: the cluster's nodes are already billed.
- `e2ectl tir private-cluster allocation remove <clusterId>`: Return some of the project's free nodes to the cluster. Nodes running services cannot be removed. Billing does not change.
- `e2ectl tir private-cluster delete <clusterId>`: Delete a private cluster once nothing runs on it. Its nodes go back to E2E and billing stops; a committed charge is not refunded.
