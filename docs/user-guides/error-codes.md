# Error Codes

With `--json`, a failed command prints this on stderr, and nothing on stdout:

```json
{
  "error": {
    "code": "TIR_NOT_FOUND",
    "message": "...",
    "details": [],
    "next_step": "...",
    "exit_code": 1
  }
}
```

In a script, look at the exit code first. It says what to do:

| Exit | What happened                                                                    | What to do                                                                                                |
| ---- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| 0    | It worked                                                                        | -                                                                                                         |
| 1    | E2E refused it, the resource is not in the right state, or a change may have run | Read the message; check before retrying                                                                   |
| 2    | The command is wrong. The CLI stopped before changing anything                   | Fix the command                                                                                           |
| 3    | The key or token is missing or was refused                                       | Fix the key or token                                                                                      |
| 4    | The profile, account, project or location is missing                             | Follow the next step it prints: usually `e2ectl configure`, or `e2ectl myaccount configure` for MyAccount |
| 5    | A read failed because of the network or a busy server                            | Run it again                                                                                              |

A command that changes something never exits 5 once the change may have started.

Use the `code` when you need to know the exact reason. Codes may be added in later versions.
`done_ids` in the error lists the ids the command had already changed or created before it failed.

This page lists every code.

## Any command

| Code                    | Exit   | Meaning                                                                                                                                                          |
| ----------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `USAGE`                 | 2      | A flag or argument is missing or wrong. The message names it.                                                                                                    |
| `INVALID_USAGE`         | 2      | The command line could not be read: an unknown option, a missing argument or a missing required flag.                                                            |
| `UNKNOWN_COMMAND`       | 2      | There is no such command. The message suggests the closest one.                                                                                                  |
| `COMMAND_REQUIRED`      | 2      | With `--json`, only a group was given, for example `e2ectl --json vm`. The next step lists its commands. Without `--json` the group prints its help and exits 0. |
| `CONFIRMATION_REQUIRED` | 2      | The command asks first and cannot ask here. Add the flag it names, usually `--force`.                                                                            |
| `CANCELLED`             | 1      | You pressed Ctrl+C or Ctrl+D at a question, and the command stopped there. `configure` may already have saved the key and token.                                 |
| `INVALID_NUMERIC_ID`    | 2      | An id is not a whole number above 0.                                                                                                                             |
| `DUPLICATE_ID`          | 2      | The same id is given more than once.                                                                                                                             |
| `INVALID_WAIT_TIMEOUT`  | 2      | `--wait-timeout` is not a duration such as `30s`, `10m` or `1h30m`.                                                                                              |
| `EMPTY_REQUIRED_VALUE`  | 2      | A required value is empty.                                                                                                                                       |
| `API_REQUEST_FAILED`    | 1 or 3 | E2E refused the request. Exit 3 when it refused the key or token.                                                                                                |
| `API_NETWORK_ERROR`     | 5 or 1 | E2E could not be reached. Exit 5 for a read, 1 for a change.                                                                                                     |
| `API_TIMEOUT`           | 5 or 1 | E2E did not answer in time. Exit 5 for a read, 1 for a change.                                                                                                   |
| `INVALID_API_RESPONSE`  | 1 or 5 | The reply was not in the expected shape. Exit 5 when a read failed in a way worth retrying.                                                                      |
| `WAIT_CHECK_FAILED`     | 1      | `--wait` could not read the status. The change was made; check it before running again.                                                                          |
| `UNEXPECTED_ERROR`      | 1      | A failure the CLI did not expect. Update e2ectl, then report it if it stays.                                                                                     |

## Setup and configuration

| Code                             | Exit | Meaning                                                            |
| -------------------------------- | ---- | ------------------------------------------------------------------ |
| `INVALID_CREDENTIALS`            | 3    | The API key and token were not accepted.                           |
| `MISSING_CREDENTIALS`            | 3    | `configure` got no API key or token.                               |
| `MISSING_AUTH_CREDENTIALS`       | 3    | No API key and token were found in the profile or the environment. |
| `INVALID_IMPORTED_CREDENTIALS`   | 3    | A key and token in the import file were not accepted.              |
| `PROFILE_NOT_FOUND`              | 4    | The named profile does not exist.                                  |
| `INVALID_DEFAULT_PROFILE`        | 4    | The default profile is not saved any more.                         |
| `MISSING_REQUEST_CONTEXT`        | 4    | No MyAccount project or location is chosen.                        |
| `MISSING_TIR_ACCOUNT`            | 4    | No TIR account is chosen.                                          |
| `MISSING_TIR_PROJECT`            | 4    | No TIR project or location is chosen.                              |
| `CONFIG_INSECURE_PERMISSIONS`    | 4    | Other users can read the configuration file.                       |
| `CONFIG_INVALID_SHAPE`           | 4    | The configuration file is not an e2ectl configuration.             |
| `CONFIG_PARSE_ERROR`             | 4    | The configuration file is not valid JSON.                          |
| `DUPLICATE_IMPORT_PROFILE`       | 4    | The import file has the same profile name twice.                   |
| `EMPTY_IMPORT_FILE`              | 4    | The import file has no profiles.                                   |
| `IMPORT_CANCELLED`               | 4    | You answered no to overwriting saved profiles.                     |
| `IMPORT_FILE_NOT_FOUND`          | 4    | The import file does not exist.                                    |
| `IMPORT_FILE_READ_FAILED`        | 4    | The import file could not be read.                                 |
| `IMPORT_OVERWRITE_REQUIRED`      | 4    | The import would replace saved profiles. Add `--force`.            |
| `INVALID_IMPORT_AUTH_TOKEN`      | 4    | A profile in the import file has no auth token.                    |
| `INVALID_IMPORT_FIELD`           | 4    | A profile in the import file misses a field.                       |
| `INVALID_IMPORT_FILE_JSON`       | 4    | The import file is not valid JSON.                                 |
| `INVALID_IMPORT_FILE_SHAPE`      | 4    | The import file is not an object keyed by profile name.            |
| `INVALID_IMPORT_PROFILE`         | 4    | A profile in the import file has no name or is not valid.          |
| `INVALID_IMPORT_DEFAULT_PROFILE` | 2    | `--default` names a profile that is not in the import.             |
| `INVALID_LOCATION`               | 2    | The location is not one MyAccount, or TIR, has.                    |
| `INVALID_PROFILE_NAME`           | 2    | That name cannot be used for a profile.                            |
| `INVALID_PROJECT_ID`             | 2    | A project id is not a number.                                      |
| `MISSING_SETUP_VALUE`            | 2    | `configure` needs one more flag. The next step names it.           |
| `SETUP_ACCOUNT_DISABLED`         | 2    | TIR (or MyAccount) is not turned on for that account.              |
| `SETUP_ACCOUNT_NOT_FOUND`        | 2    | Your key cannot use that account.                                  |
| `SETUP_NO_PROJECTS`              | 2    | There are no projects to choose from.                              |
| `SETUP_PROJECT_NOT_FOUND`        | 2    | That project does not exist in the account.                        |

## TIR: any product

| Code                          | Exit   | Meaning                                                                                                   |
| ----------------------------- | ------ | --------------------------------------------------------------------------------------------------------- |
| `TIR_CREDIT_CHECK_FAILED`     | 1      | Your credit could not be checked. Try again in a few minutes.                                             |
| `TIR_DISK_RESIZE_FAILED`      | 1      | E2E could not change the disk size. The size and price stay the same.                                     |
| `TIR_NOT_FOUND`               | 1      | The id does not exist in this project and location.                                                       |
| `TIR_WRITE_UNCERTAIN`         | 1      | The change may or may not have gone through. Check before running it again.                               |
| `TIR_WAIT_TIMEOUT`            | 1      | `--wait` ran out of time. The resource exists and is billed.                                              |
| `TIR_NOT_RUNNING`             | 1      | The resource must be running for this command.                                                            |
| `TIR_FORBIDDEN`               | 1      | Your TIR role, policy or location does not allow this.                                                    |
| `TIR_FREE_LIMIT`              | 1      | The free resource limit is reached.                                                                       |
| `TIR_BLOCKED`                 | 1      | The resource is blocked by E2E; only stop works on it.                                                    |
| `TIR_LOCKED`                  | 1      | E2E has locked actions on this resource.                                                                  |
| `TIR_ACCOUNT_STATE`           | 1      | The account needs attention first, such as email or KYC verification.                                     |
| `TIR_INSUFFICIENT_CREDIT`     | 1      | The account does not have enough credit.                                                                  |
| `TIR_NO_CAPACITY`             | 1      | There is no capacity for that plan right now.                                                             |
| `TIR_PLAN_PRICE_UNAVAILABLE`  | 1      | The plan has no price right now, so the CLI will not use it.                                              |
| `TIR_IMAGE_VERSION_NOT_FOUND` | 2      | That image version does not exist for this product.                                                       |
| `TIR_IS_CONTAINER`            | 1      | The id is a container; use `e2ectl container`.                                                            |
| `TIR_IS_VM`                   | 1      | The id is a VM; use `e2ectl vm`.                                                                          |
| `DUPLICATE_MOUNT_PATH`        | 2      | Two mounts use the same path.                                                                             |
| `INVALID_MOUNT_PATH`          | 2      | The mount path is not allowed.                                                                            |
| `MOUNT_PATH_REQUIRED`         | 2      | A mount needs a path, as `<id>:/mnt/data`.                                                                |
| `TIR_FILE_EXISTS`             | 2      | The file already exists. Add `--force` to replace it.                                                     |
| `TIR_FILE_TOO_LARGE`          | 2      | The file is larger than 5 GB.                                                                             |
| `TIR_FOLDER_NOT_FOUND`        | 2      | The destination folder does not exist.                                                                    |
| `TIR_OBJECT_NOT_DELETED`      | 1      | The delete was accepted but the object is still there.                                                    |
| `TIR_TRANSFER_FAILED`         | 1 or 5 | E2E Object Storage refused the upload or download. Exit 5 when a download gets a server error (HTTP 5xx). |

## TIR: projects and access

| Code                                      | Exit | Meaning                                                                 |
| ----------------------------------------- | ---- | ----------------------------------------------------------------------- |
| `TIR_PROJECT_MEMBER_EXISTS`               | 2    | That person is already a member.                                        |
| `TIR_PROJECT_MEMBER_NOT_EDITABLE`         | 2    | That member's access comes from their account role.                     |
| `TIR_PROJECT_POLICY_AMBIGUOUS`            | 2    | More than one policy has that name.                                     |
| `TIR_PROJECT_POLICY_NOT_FOUND`            | 2    | The project has no policy with that name.                               |
| `TIR_PROJECT_SETUP_FAILED`                | 1    | TIR could not set the project up in that location. Nothing was created. |
| `TIR_EXTERNAL_INTEGRATION_NAME_TAKEN`     | 1    | An external integration already has that name.                          |
| `TIR_EXTERNAL_INTEGRATION_TOKEN_REJECTED` | 1    | The other service refused the token.                                    |
| `TIR_TOKEN_NAME_TAKEN`                    | 1    | An API token already has that name; revoked ones count.                 |
| `TIR_TOKEN_SETUP_FAILED`                  | 1    | The token could not be set up; nothing was created.                     |
| `TIR_SSH_KEY_INVALID`                     | 1    | That is not a valid SSH public key.                                     |
| `TIR_SSH_KEY_IN_USE`                      | 1    | The SSH key is still used by a resource.                                |
| `TIR_SSH_KEY_NAME_TAKEN`                  | 1    | An SSH key already has that name.                                       |
| `TIR_SSH_KEY_NOT_APPLIED`                 | 1    | The SSH key was saved but did not reach the machine.                    |
| `TIR_SSH_KEY_DROPPED`                     | 1    | Another SSH key that was on the machine is gone after the change.       |
| `TIR_STARTUP_SCRIPT_NAME_TAKEN`           | 1    | A startup script already has that name.                                 |

## TIR: alerts

| Code                          | Exit | Meaning                                             |
| ----------------------------- | ---- | --------------------------------------------------- |
| `TIR_ALERT_GROUP_INVALID`     | 1    | A notification group is not valid for this project. |
| `TIR_ALERT_NAME_TAKEN`        | 1    | An alert or group already has that name.            |
| `TIR_ALERT_SLACK_TEST_FAILED` | 1    | Slack refused the test message.                     |

## TIR: networking

| Code                            | Exit | Meaning                                                          |
| ------------------------------- | ---- | ---------------------------------------------------------------- |
| `TIR_FIREWALL_FAILED`           | 1    | The firewall failed.                                             |
| `TIR_FIREWALL_NO_PUBLIC_IP`     | 1    | The firewall has no public IP to publish ports on.               |
| `TIR_FIREWALL_PASSWORD_SHOWN`   | 1    | The admin password was already shown once.                       |
| `TIR_RESERVED_IP_IN_USE`        | 1    | The reserved IP is already attached.                             |
| `TIR_RESERVED_IP_LIMIT`         | 1    | The reserved IP limit for this location is reached.              |
| `TIR_RESERVED_IP_NOT_ATTACHED`  | 1    | The reserved IP is not attached to that resource.                |
| `TIR_RESERVED_IP_NO_PUBLIC_IP`  | 1    | The resource has no public IP to keep.                           |
| `TIR_SECURITY_GROUP_DEFAULT`    | 1    | The project's default security group cannot be changed this way. |
| `TIR_SECURITY_GROUP_IN_USE`     | 1    | It is the only group on a resource with SSH on.                  |
| `TIR_SECURITY_GROUP_NAME_TAKEN` | 1    | A security group already has that name.                          |
| `TIR_VPC_CIDR_UNAVAILABLE`      | 1    | That address range is not available.                             |
| `TIR_VPC_IN_USE`                | 1    | The VPC still has attached resources.                            |
| `TIR_VPC_IP_CREATE_FAILED`      | 1    | No VPC IP could be reserved from that MyAccount VPC.             |
| `TIR_VPC_IP_IN_USE`             | 1    | The VPC IP is attached to a resource.                            |
| `TIR_VPC_IP_NOT_ATTACHED`       | 1    | The VPC IP is not attached to that resource.                     |
| `TIR_VPC_IP_VPC_NOT_ACTIVE`     | 1    | The MyAccount VPC is not active yet.                             |
| `TIR_VPC_IP_VPC_UNSUPPORTED`    | 1    | The MyAccount VPC does not use an E2E address range.             |
| `TIR_VPC_LIMIT`                 | 1    | The VPC limit is reached.                                        |
| `TIR_VPC_NAME_TAKEN`            | 1    | A VPC already has that name.                                     |
| `TIR_VPC_PROJECT_NOT_READY`     | 1    | The project is not ready for a VPC yet.                          |
| `TIR_VPC_REGION`                | 1    | VPC is not offered in this location.                             |

## TIR: containers

| Code                                  | Exit | Meaning                                                                                                                                  |
| ------------------------------------- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `TIR_CONTAINER_COMMITTED`             | 1    | A committed container cannot be stopped or started.                                                                                      |
| `TIR_CONTAINER_FAILED`                | 1    | The container failed.                                                                                                                    |
| `TIR_CONTAINER_NAME_TAKEN`            | 1    | A container or VM already has that name.                                                                                                 |
| `TIR_CONTAINER_NOT_CONVERTIBLE`       | 1    | This container cannot move to committed billing.                                                                                         |
| `TIR_CONTAINER_NOT_STOPPED`           | 1    | The container must be stopped first.                                                                                                     |
| `TIR_CONTAINER_NO_PUBLIC_IP`          | 1    | The container has no public IP to give back.                                                                                             |
| `TIR_CONTAINER_NO_SECURITY_GROUP`     | 1    | Attach a security group before adding SSH keys.                                                                                          |
| `TIR_CONTAINER_PLAN_NOT_OFFERED`      | 1    | The container's plan is not offered any more.                                                                                            |
| `TIR_CONTAINER_SAVED_IMAGE_FAILED`    | 1    | Saving the image failed.                                                                                                                 |
| `TIR_CONTAINER_SAVED_IMAGE_IN_USE`    | 1    | The saved image is still in use.                                                                                                         |
| `TIR_CONTAINER_SAVED_IMAGE_NOT_READY` | 1    | The saved image is not finished yet.                                                                                                     |
| `TIR_CONTAINER_SAVING_IMAGE`          | 1    | The container is saving an image; try when it is done.                                                                                   |
| `TIR_CONTAINER_SPOT_PREEMPTED`        | 1    | The spot container was reclaimed and cannot start again on a spot plan; move it to a CPU or GPU plan with `container upgrade --plan-id`. |
| `TIR_CONTAINER_SSH_IMAGE`             | 1    | This image needs SSH, so add-ons are not available.                                                                                      |
| `TIR_CONTAINER_SSH_UPDATE_FAILED`     | 1    | The SSH keys could not be updated.                                                                                                       |
| `TIR_CONTAINER_STOPPING`              | 1    | The container is stopping; try when it has stopped.                                                                                      |
| `TIR_CONTAINER_VPC_ALREADY_ATTACHED`  | 1    | The container already has a VPC IP.                                                                                                      |
| `TIR_CONTAINER_VPC_IP_FAILED`         | 1    | The VPC IP did not connect.                                                                                                              |

## TIR: VMs and VM snapshots

| Code                                   | Exit | Meaning                                                                 |
| -------------------------------------- | ---- | ----------------------------------------------------------------------- |
| `TIR_VM_ACTION_IN_PROGRESS`            | 1    | Another action is still running on the VM.                              |
| `TIR_VM_BUSY`                          | 1    | The VM is in a state where this cannot change.                          |
| `TIR_VM_COMMITTED`                     | 1    | The VM is on a committed plan.                                          |
| `TIR_VM_DATASET_AT_CREATE`             | 1    | This location attaches datasets only after the VM exists.               |
| `TIR_VM_FAILED`                        | 1    | The VM failed.                                                          |
| `TIR_VM_LAST_IP`                       | 1    | That is the VM's only IP.                                               |
| `TIR_VM_NAME_TAKEN`                    | 1    | A VM or container already has that name.                                |
| `TIR_VM_NOT_RELAUNCHABLE`              | 1    | The VM is not in a state that can be relaunched.                        |
| `TIR_VM_NOT_STOPPED`                   | 1    | The VM must be stopped first.                                           |
| `TIR_VM_NO_SECURITY_GROUP`             | 1    | Attach a security group before adding SSH keys.                         |
| `TIR_VM_PARTIAL_CREATE`                | 1    | Some of the VMs were not launched. `done_ids` holds the ones that were. |
| `TIR_VM_PLAN_NOT_OFFERED`              | 1    | The VM's plan is not offered any more.                                  |
| `TIR_VM_PRIVATE_NETWORK`               | 1    | The private network could not be set up; nothing was launched.          |
| `TIR_VM_RECOVERY_MODE`                 | 1    | The VM is in recovery mode. Turn that off first.                        |
| `TIR_VM_VPC_NOT_ATTACHED`              | 1    | The VM is not on that VPC.                                              |
| `TIR_VM_VPC_UNAVAILABLE`               | 1    | VM private networks are not offered in this location.                   |
| `TIR_VM_SNAPSHOT_BUSY`                 | 1    | The snapshot is still being saved.                                      |
| `TIR_VM_SNAPSHOT_FAILED`               | 1    | The snapshot failed.                                                    |
| `TIR_VM_SNAPSHOT_GONE`                 | 1    | The snapshot no longer exists on the platform.                          |
| `TIR_VM_SNAPSHOT_NAME_TAKEN`           | 1    | A snapshot already has that name.                                       |
| `TIR_VM_SNAPSHOT_NOT_READY`            | 1    | The snapshot is not ready to restore.                                   |
| `TIR_VM_SNAPSHOT_NO_IMAGE`             | 1    | The snapshot's image is not available any more.                         |
| `TIR_VM_SNAPSHOT_PLAN_UNSUPPORTED`     | 1    | The VM's plan does not support snapshots.                               |
| `TIR_VM_SNAPSHOT_RESTORE_FAILED`       | 1    | The restore failed.                                                     |
| `TIR_VM_SNAPSHOT_RESTORE_IN_PROGRESS`  | 1    | A restore is already running for this VM.                               |
| `TIR_VM_SNAPSHOT_SCHEDULE_UNAVAILABLE` | 1    | The snapshot schedule could not be saved.                               |
| `TIR_VM_SNAPSHOT_UNAVAILABLE`          | 1    | Snapshots are not available for this VM.                                |
| `TIR_VM_SNAPSHOT_VM_GONE`              | 1    | The snapshot's VM no longer exists.                                     |
| `TIR_VM_SNAPSHOT_VM_NOT_STOPPED`       | 1    | This restore needs the VM stopped.                                      |
| `TIR_VM_SNAPSHOT_VM_STATE`             | 1    | The VM must be running or stopped.                                      |

## TIR: Auto Scaling Groups

| Code                                   | Exit | Meaning                                                       |
| -------------------------------------- | ---- | ------------------------------------------------------------- |
| `TIR_AUTOSCALE_GROUP_ALERT`            | 1    | The alert is not valid for this group or is already attached. |
| `TIR_AUTOSCALE_GROUP_DELETE_PENDING`   | 1    | The delete did not start. Run it again.                       |
| `TIR_AUTOSCALE_GROUP_DISK`             | 1    | The disk size was refused.                                    |
| `TIR_AUTOSCALE_GROUP_FAILED`           | 1    | The group failed.                                             |
| `TIR_AUTOSCALE_GROUP_GPU_SOURCE`       | 1    | The source is a GPU VM; groups take CPU-only sources.         |
| `TIR_AUTOSCALE_GROUP_INVALID`          | 1    | E2E refused a value in the request.                           |
| `TIR_AUTOSCALE_GROUP_NAME_TAKEN`       | 1    | A group already has that name.                                |
| `TIR_AUTOSCALE_GROUP_NOT_RELAUNCHABLE` | 1    | The group cannot be relaunched.                               |
| `TIR_AUTOSCALE_GROUP_PLAN`             | 1    | The plan is not an hourly CPU VM plan.                        |
| `TIR_AUTOSCALE_GROUP_SCHEDULE`         | 1    | The schedule was refused.                                     |
| `TIR_AUTOSCALE_GROUP_SCHEDULE_FAILED`  | 1    | The schedule was sent but did not come back.                  |
| `TIR_AUTOSCALE_GROUP_SG`               | 1    | The security group change was refused.                        |
| `TIR_AUTOSCALE_GROUP_SOURCE`           | 1    | The source VM or snapshot cannot be used.                     |
| `TIR_AUTOSCALE_GROUP_SSH`              | 1    | The SSH key change was refused.                               |
| `TIR_AUTOSCALE_GROUP_STATE`            | 1    | The group or its source VM is in the wrong state.             |
| `TIR_AUTOSCALE_GROUP_VPC`              | 1    | The VPC change was refused.                                   |

## TIR: databases

| Code                                       | Exit | Meaning                                                    |
| ------------------------------------------ | ---- | ---------------------------------------------------------- |
| `TIR_DATABASE_ALERT_ALREADY_ATTACHED`      | 1    | The alert is already attached.                             |
| `TIR_DATABASE_ALERT_FAILED`                | 1    | The alert change failed.                                   |
| `TIR_DATABASE_ALERT_INVALID`               | 1    | That is not a database alert of this project.              |
| `TIR_DATABASE_ALERT_NOT_FOUND`             | 1    | The alert is not attached to this database.                |
| `TIR_DATABASE_ALLOWLIST_INVALID`           | 1    | The allowlist was refused.                                 |
| `TIR_DATABASE_CREATE_FAILED`               | 1    | The database could not be created; nothing was kept.       |
| `TIR_DATABASE_DELETE_FAILED`               | 1    | The delete failed. Billing continues until it finishes.    |
| `TIR_DATABASE_DELETE_IN_PROGRESS`          | 1    | The database is already being deleted.                     |
| `TIR_DATABASE_DELETION_PROTECTED`          | 1    | Deletion protection is on.                                 |
| `TIR_DATABASE_DISK_NOT_ALLOWED`            | 1    | The disk size was refused.                                 |
| `TIR_DATABASE_EXTENSION_ALREADY_INSTALLED` | 1    | The extensions are already installed.                      |
| `TIR_DATABASE_EXTENSION_FAILED`            | 1    | Some extensions were not installed.                        |
| `TIR_DATABASE_EXTENSION_INVALID`           | 1    | An extension is not available for this database.           |
| `TIR_DATABASE_FAILED`                      | 1    | The database failed.                                       |
| `TIR_DATABASE_NAME_INVALID`                | 1    | The name was refused.                                      |
| `TIR_DATABASE_NAME_TAKEN`                  | 1    | A database already has that name.                          |
| `TIR_DATABASE_NOT_FAILED`                  | 1    | Relaunch works only after a failed launch.                 |
| `TIR_DATABASE_NO_REPLICA`                  | 1    | The database has no read replica.                          |
| `TIR_DATABASE_PARAMETER_GROUP_ATTACHED`    | 1    | The parameter group is already attached.                   |
| `TIR_DATABASE_PARAMETER_GROUP_INVALID`     | 1    | The parameter group does not fit this database.            |
| `TIR_DATABASE_PARAMETER_GROUP_IN_USE`      | 1    | The parameter group is attached to a database.             |
| `TIR_DATABASE_PASSWORD_INVALID`            | 1    | The password was refused.                                  |
| `TIR_DATABASE_PLAN_INVALID`                | 1    | The plan was refused.                                      |
| `TIR_DATABASE_REPLICA_INVALID`             | 1    | That node cannot be removed.                               |
| `TIR_DATABASE_SCALE_FAILED`                | 1    | Adding or removing a node failed.                          |
| `TIR_DATABASE_SCHEDULE_APPLY_FAILED`       | 1    | The snapshot schedule could not be saved; nothing changed. |
| `TIR_DATABASE_SCHEDULE_INVALID`            | 1    | The snapshot schedule was refused.                         |
| `TIR_DATABASE_SNAPSHOT_FAILED`             | 1    | The snapshot failed.                                       |
| `TIR_DATABASE_SNAPSHOT_NAME_INVALID`       | 1    | The snapshot name was refused.                             |
| `TIR_DATABASE_SNAPSHOT_NAME_TAKEN`         | 1    | A snapshot already has that name.                          |
| `TIR_DATABASE_SNAPSHOT_NOT_COMPLETED`      | 1    | The snapshot is not finished yet.                          |
| `TIR_DATABASE_SNAPSHOT_NOT_FOUND`          | 1    | The snapshot is not in the list any more.                  |
| `TIR_DATABASE_USERNAME_INVALID`            | 1    | The username was refused.                                  |
| `TIR_DATABASE_USER_NOT_FOUND`              | 1    | The database has no login with that name.                  |
| `TIR_DATABASE_USER_PROTECTED`              | 1    | That login is a system role and cannot be changed.         |
| `TIR_DATABASE_VERSION_NOT_AVAILABLE`       | 1    | The PostgreSQL version is not offered.                     |
| `TIR_DATABASE_VPC_INVALID`                 | 1    | The VPC was refused, or the database is on another one.    |
| `TIR_DATABASE_VPC_REQUIRED`                | 1    | The database needs a VPC before it can have replicas.      |
| `TIR_DATABASE_WRONG_STATE`                 | 1    | The database is failed or being deleted.                   |

## TIR: vector databases

| Code                                 | Exit | Meaning                                                              |
| ------------------------------------ | ---- | -------------------------------------------------------------------- |
| `TIR_VECTOR_DB_DISK_PRICING`         | 1    | Disk pricing is not available right now.                             |
| `TIR_VECTOR_DB_FAILED`               | 1    | The vector database failed.                                          |
| `TIR_VECTOR_DB_NAME_TAKEN`           | 1    | A vector database already has that name.                             |
| `TIR_VECTOR_DB_NOT_STOPPED`          | 1    | It can be started only when stopped.                                 |
| `TIR_VECTOR_DB_NO_COLLECTIONS`       | 1    | There are no collections to snapshot.                                |
| `TIR_VECTOR_DB_RESIZE_FAILED`        | 1    | E2E refused the disk change. The size and price stay the same.       |
| `TIR_VECTOR_DB_RESTORE_FAILED`       | 1    | The restore failed. The nodes keep billing.                          |
| `TIR_VECTOR_DB_SCALE_FAILED`         | 1    | E2E could not add the nodes. The node count and price stay the same. |
| `TIR_VECTOR_DB_SNAPSHOT_FAILED`      | 1    | The snapshot failed.                                                 |
| `TIR_VECTOR_DB_SNAPSHOT_IN_PROGRESS` | 1    | A snapshot is being created.                                         |
| `TIR_VECTOR_DB_SNAPSHOT_NOT_READY`   | 1    | Only a finished snapshot can be restored.                            |

## TIR: inference, models and Token Factory

| Code                                    | Exit | Meaning                                                                            |
| --------------------------------------- | ---- | ---------------------------------------------------------------------------------- |
| `TIR_ENDPOINT_ALERT_NOT_ATTACHED`       | 1    | The alert is not attached to the endpoint.                                         |
| `TIR_ENDPOINT_ARGS_INVALID`             | 1    | E2E could not read `--command` or `--args`.                                        |
| `TIR_ENDPOINT_COMMITTED`                | 1    | A committed endpoint cannot be stopped or scaled below its committed worker count. |
| `TIR_ENDPOINT_FAILED`                   | 1    | The endpoint failed.                                                               |
| `TIR_ENDPOINT_NAME_TAKEN`               | 1    | An endpoint already has that name.                                                 |
| `TIR_ENDPOINT_NOT_READY`                | 1    | The endpoint must be ready first.                                                  |
| `TIR_ENDPOINT_NOT_RUNNING`              | 1    | Start the endpoint first.                                                          |
| `TIR_ENDPOINT_NOT_STOPPED`              | 1    | The endpoint is not stopped yet.                                                   |
| `TIR_ENDPOINT_UPDATE_UNSUPPORTED`       | 1    | E2E did not return a setting, so the endpoint cannot be updated safely.            |
| `TIR_ENDPOINT_VPC_ALREADY_ATTACHED`     | 1    | The endpoint already has a VPC IP.                                                 |
| `TIR_ENDPOINT_VPC_CONNECTING`           | 1    | The VPC IP is still connecting.                                                    |
| `TIR_ENDPOINT_VPC_IP_NOT_ATTACHED`      | 1    | The VPC IP is not attached to the endpoint.                                        |
| `TIR_ENDPOINT_VPC_SECURITY_GROUP`       | 1    | Attach a security group before adding a VPC IP.                                    |
| `TIR_MODEL_IN_USE`                      | 1    | A model endpoint uses the repository.                                              |
| `TIR_MODEL_KEY_UNREADABLE`              | 1    | The repository's storage key could not be read.                                    |
| `TIR_MODEL_LIST_TOO_LARGE`              | 1    | There are too many objects to list at once. Use `--prefix`.                        |
| `TIR_MODEL_NAME_TAKEN`                  | 1    | A repository already has that name; deleted ones count.                            |
| `TIR_TOKEN_FACTORY_BLOCKED`             | 1    | Token Factory is blocked for this project.                                         |
| `TIR_TOKEN_FACTORY_BUSY`                | 1    | Token Factory is busy; nothing was changed.                                        |
| `TIR_TOKEN_FACTORY_CREDIT_CHECK`        | 1    | Your credit could not be checked.                                                  |
| `TIR_TOKEN_FACTORY_KEY_LIMIT`           | 1    | The API key limit is reached.                                                      |
| `TIR_TOKEN_FACTORY_KEY_REVOKED`         | 1    | The API key is revoked.                                                            |
| `TIR_TOKEN_FACTORY_KEY_SUPPORT_BLOCKED` | 1    | Support has blocked the API key.                                                   |
| `TIR_TOKEN_FACTORY_PRICING_UNAVAILABLE` | 1    | Pricing is not available right now.                                                |

## TIR: Kubernetes

| Code                                     | Exit | Meaning                                                          |
| ---------------------------------------- | ---- | ---------------------------------------------------------------- |
| `TIR_KUBERNETES_ADDON_UNSUPPORTED`       | 1    | The add-on is not supported here.                                |
| `TIR_KUBERNETES_AUTOSCALE_UNAVAILABLE`   | 1    | The pool cannot autoscale right now.                             |
| `TIR_KUBERNETES_CONTROL_PLANE_POOL`      | 1    | The control plane pool cannot be changed this way.               |
| `TIR_KUBERNETES_FAILED`                  | 1    | The cluster or pool failed.                                      |
| `TIR_KUBERNETES_IP_IN_USE`               | 1    | A Service in the cluster still uses the reserved IP.             |
| `TIR_KUBERNETES_IP_UNUSABLE`             | 1    | The reserved IP cannot be a LoadBalancer IP here.                |
| `TIR_KUBERNETES_KUBECONFIG_INVALID`      | 1    | The kubeconfig is not valid.                                     |
| `TIR_KUBERNETES_KUBECONFIG_LOCKED`       | 1    | Another program has locked your kubeconfig file.                 |
| `TIR_KUBERNETES_KUBECONFIG_WRITE_FAILED` | 1    | The kubeconfig file could not be written.                        |
| `TIR_KUBERNETES_LAST_POOL`               | 1    | The last worker pool cannot be deleted.                          |
| `TIR_KUBERNETES_LB_POOL_FAILED`          | 1    | The LoadBalancer IPs could not be updated; nothing was attached. |
| `TIR_KUBERNETES_NAME_TAKEN`              | 1    | A cluster already has that name.                                 |
| `TIR_KUBERNETES_NOT_SETTLED`             | 1    | The cluster is still changing.                                   |
| `TIR_KUBERNETES_POOL_BUSY`               | 1    | The node pool is still changing.                                 |
| `TIR_KUBERNETES_POOL_NAME_TAKEN`         | 1    | A node pool already has that name.                               |
| `TIR_KUBERNETES_PRECHECK_FAILED`         | 1    | Credit and capacity could not be checked.                        |
| `TIR_KUBERNETES_UNAVAILABLE`             | 1    | Kubernetes is not available in this location.                    |
| `TIR_KUBERNETES_VERSION_UNAVAILABLE`     | 1    | That Kubernetes version is not offered.                          |
| `TIR_KUBERNETES_VPC_NOT_READY`           | 1    | The VPC is not ready for a cluster.                              |

## TIR: load balancers

| Code                                      | Exit | Meaning                                                                |
| ----------------------------------------- | ---- | ---------------------------------------------------------------------- |
| `TIR_LOAD_BALANCER_ALERT_MISMATCH`        | 1    | The alert does not fit this load balancer or is already attached.      |
| `TIR_LOAD_BALANCER_CERT_IN_USE`           | 1    | The certificate is still used.                                         |
| `TIR_LOAD_BALANCER_COMMITTED`             | 1    | A committed plan cannot change until its term ends.                    |
| `TIR_LOAD_BALANCER_DOMAIN_FAILED`         | 1    | The certificate for the domain could not be issued.                    |
| `TIR_LOAD_BALANCER_DOMAIN_TAKEN`          | 1    | Another load balancer serves that domain.                              |
| `TIR_LOAD_BALANCER_FAILED`                | 1    | The load balancer failed.                                              |
| `TIR_LOAD_BALANCER_INVALID`               | 1    | E2E refused a value in the request.                                    |
| `TIR_LOAD_BALANCER_IN_USE`                | 1    | A rule still uses the backend group.                                   |
| `TIR_LOAD_BALANCER_NAME_TAKEN`            | 1    | That name is already used.                                             |
| `TIR_LOAD_BALANCER_NOT_SUPPORTED`         | 1    | It is a legacy or network (TCP) load balancer, which can only be read. |
| `TIR_LOAD_BALANCER_PLAN_NOT_OFFERED`      | 1    | The plan is not offered for load balancers here.                       |
| `TIR_LOAD_BALANCER_PROTOCOL_MIX`          | 1    | The backend groups of one rule must share a protocol.                  |
| `TIR_LOAD_BALANCER_SECURITY_GROUP_FAILED` | 1    | The security group change did not finish.                              |

## TIR: private clusters

| Code                                 | Exit | Meaning                                    |
| ------------------------------------ | ---- | ------------------------------------------ |
| `TIR_PRIVATE_CLUSTER_FULL`           | 1    | The cluster has no room for this workload. |
| `TIR_PRIVATE_CLUSTER_IN_USE`         | 1    | The cluster is still in use.               |
| `TIR_PRIVATE_CLUSTER_NAME_TAKEN`     | 1    | A private cluster already has that name.   |
| `TIR_PRIVATE_CLUSTER_NODES_IN_USE`   | 1    | Nodes that run services cannot be removed. |
| `TIR_PRIVATE_CLUSTER_NOT_IN_PROJECT` | 1    | The cluster has no nodes in this project.  |

## TIR: container registry

| Code                             | Exit | Meaning                                                            |
| -------------------------------- | ---- | ------------------------------------------------------------------ |
| `TIR_REGISTRY_IMAGE_APP_MISSING` | 1    | The image application is not listed.                               |
| `TIR_REGISTRY_IN_USE`            | 1    | The registry or image is in use.                                   |
| `TIR_REGISTRY_NAME_TAKEN`        | 1    | The name is taken; names are shared by all accounts in a location. |
| `TIR_REGISTRY_REGION`            | 1    | The registry is not offered in this location.                      |
| `TIR_REGISTRY_SECRET_UNREADABLE` | 5    | The registry login is not ready yet. Try again in a minute.        |

## TIR: storage

| Code                         | Exit | Meaning                                                     |
| ---------------------------- | ---- | ----------------------------------------------------------- |
| `TIR_DATASET_BUSY`           | 1    | The dataset could not be deleted yet.                       |
| `TIR_DATASET_FAILED`         | 1    | The dataset failed.                                         |
| `TIR_DATASET_IN_USE`         | 1    | The dataset is in use.                                      |
| `TIR_DATASET_KEY_UNREADABLE` | 1    | The dataset's storage key could not be read.                |
| `TIR_DATASET_LIST_TOO_LARGE` | 1    | There are too many objects to list at once. Use `--prefix`. |
| `TIR_DATASET_NAME_TAKEN`     | 1    | The bucket name is taken.                                   |
| `TIR_DATASET_NOT_DISK`       | 1    | Only disk datasets can be resized.                          |
| `TIR_DATASET_NOT_EOS`        | 1    | Only object storage datasets support this.                  |
| `TIR_DATASET_NOT_READY`      | 1    | The dataset is not ready.                                   |
| `TIR_DATASET_NO_KEY`         | 1    | The dataset has no storage key the CLI can use.             |
| `TIR_PFS_FAILED`             | 1    | The PFS failed.                                             |
| `TIR_PFS_IN_USE`             | 1    | The PFS is mounted. Unmount it first.                       |
| `TIR_PFS_NAME_TAKEN`         | 1    | A PFS already has that name.                                |
| `TIR_PFS_NOT_READY`          | 1    | The PFS can be resized only when it is ok.                  |
| `TIR_PFS_PENDING`            | 1    | The PFS is still being created.                             |
| `TIR_PFS_RESIZE_NOT_APPLIED` | 1    | The resize did not apply; the size is the same.             |
| `TIR_PFS_SERVICE_FAILED`     | 1    | The PFS service could not complete the request.             |
| `TIR_SFS_IN_USE`             | 1    | The SFS is mounted. Unmount it first.                       |
| `TIR_SFS_NAME_TAKEN`         | 1    | An SFS already has that name.                               |

## TIR: training clusters

| Code                                         | Exit | Meaning                                                         |
| -------------------------------------------- | ---- | --------------------------------------------------------------- |
| `TIR_TRAINING_CLUSTER_ALERT_UNUSABLE`        | 1    | The alert cannot be attached to this cluster.                   |
| `TIR_TRAINING_CLUSTER_BUSY`                  | 1    | The cluster is busy. Try again in a minute.                     |
| `TIR_TRAINING_CLUSTER_COMMITTED`             | 1    | The cluster is on committed billing.                            |
| `TIR_TRAINING_CLUSTER_CREATE_FAILED`         | 1    | The nodes could not be reserved; nothing was created.           |
| `TIR_TRAINING_CLUSTER_FAILED`                | 1    | The cluster failed to start, or ended Failed while terminating. |
| `TIR_TRAINING_CLUSTER_HEALTH_NODE_BUSY`      | 1    | A node to check is in use, or is being checked.                 |
| `TIR_TRAINING_CLUSTER_HEALTH_SCHEDULED`      | 1    | The cluster already has a health check schedule.                |
| `TIR_TRAINING_CLUSTER_HEALTH_UNAVAILABLE`    | 1    | The cluster, or a check, cannot run health checks.              |
| `TIR_TRAINING_CLUSTER_IMAGE_UNAVAILABLE`     | 1    | That image version is not available.                            |
| `TIR_TRAINING_CLUSTER_LAST_IP`               | 1    | It is the only way to reach the cluster's login node.           |
| `TIR_TRAINING_CLUSTER_LOGIN_FAILED`          | 1    | E2E could not change the login users or groups.                 |
| `TIR_TRAINING_CLUSTER_LOGIN_HOME_VOLUME`     | 1    | The volume holds the login users' home folders.                 |
| `TIR_TRAINING_CLUSTER_LOGIN_NAME_TAKEN`      | 1    | The login name was used before, or the group name is taken.     |
| `TIR_TRAINING_CLUSTER_LOGIN_NOT_READY`       | 1    | Login User Management is off, or still being set up.            |
| `TIR_TRAINING_CLUSTER_LOGIN_PARTIAL`         | 1    | Only part of a change to login users or groups was made.        |
| `TIR_TRAINING_CLUSTER_LOGIN_UNAVAILABLE`     | 1    | Login User Management could not be set up.                      |
| `TIR_TRAINING_CLUSTER_LOGIN_USER_LIMIT`      | 1    | The project has the most login users it can have.               |
| `TIR_TRAINING_CLUSTER_LOGS_UNAVAILABLE`      | 1    | The logs could not be read.                                     |
| `TIR_TRAINING_CLUSTER_METRICS_UNAVAILABLE`   | 1    | The GPU metrics could not be read.                              |
| `TIR_TRAINING_CLUSTER_NAME_TAKEN`            | 1    | A training cluster already has that name.                       |
| `TIR_TRAINING_CLUSTER_NODE_NOT_REBOOTABLE`   | 1    | The node cannot be rebooted now.                                |
| `TIR_TRAINING_CLUSTER_NOT_CONVERTIBLE`       | 1    | A CPU or private cluster cannot move to committed billing.      |
| `TIR_TRAINING_CLUSTER_NO_WORKERS`            | 1    | The cluster has no workers to scale.                            |
| `TIR_TRAINING_CLUSTER_PLAN_UNAVAILABLE`      | 1    | That plan is not available for this cluster.                    |
| `TIR_TRAINING_CLUSTER_RETIRED_VERSION`       | 1    | The cluster's Slurm version takes no more changes.              |
| `TIR_TRAINING_CLUSTER_SCHEDULER_UNAVAILABLE` | 1    | The scheduler did not answer, or shows no nodes to check.       |
| `TIR_TRAINING_CLUSTER_SLURM_CONFIG_FAILED`   | 1    | The Slurm configuration failed; the previous one was restored.  |
| `TIR_TRAINING_CLUSTER_STORAGE_UNUSABLE`      | 1    | That storage cannot be mounted.                                 |
| `TIR_TRAINING_CLUSTER_UNAVAILABLE`           | 1    | Training clusters cannot be created here right now.             |
| `TIR_TRAINING_CLUSTER_VPC_IP_ATTACHED`       | 1    | The cluster has a VPC IP, so it cannot join a VPC.              |
| `TIR_TRAINING_CLUSTER_VPC_NOT_ATTACHED`      | 1    | The cluster is not on that VPC.                                 |

## MyAccount: nodes

| Code                                 | Exit | Meaning                                                |
| ------------------------------------ | ---- | ------------------------------------------------------ |
| `INVALID_NODE_ID`                    | 2    | The node id is not a number.                           |
| `INVALID_NODE_DETAILS`               | 1    | E2E did not return the node's VM id.                   |
| `INVALID_DISK_SIZE`                  | 2    | The disk size is not a whole number above 0.           |
| `MISSING_DISK_SIZE`                  | 2    | This plan needs `--disk`.                              |
| `UNEXPECTED_DISK_SIZE`               | 2    | This plan does not take `--disk`.                      |
| `MISSING_IMAGE_FLAG`                 | 2    | `--image` is required.                                 |
| `MISSING_REQUIRED_VALUE`             | 2    | At least one value is required.                        |
| `NODE_IMAGE_UNKNOWN`                 | 2    | That image is not offered.                             |
| `NODE_CREATE_FAILED`                 | 1    | The node failed to start. Its id is in `details`.      |
| `NODE_WAIT_FAILED`                   | 1    | The node was created but `--wait` could not follow it. |
| `NODE_WAIT_TIMEOUT`                  | 1    | The node exists but is not running yet.                |
| `NODE_DELETE_PROTECTED`              | 2    | Deletion protection is on.                             |
| `NODE_PUBLIC_IP_UNAVAILABLE`         | 1    | The node has no public IP.                             |
| `LAST_SECURITY_GROUP_DETACH_BLOCKED` | 2    | A node must keep at least one security group.          |
| `SSH_KEY_NOT_FOUND`                  | 1    | That SSH key does not exist.                           |
| `SNAPSHOT_NOT_FOUND`                 | 2    | The snapshot is not on that node.                      |
| `INVALID_SNAPSHOT_ID`                | 2    | The snapshot id is not valid.                          |
| `EMPTY_IMAGE_ID`                     | 2    | The image id is empty.                                 |

## MyAccount: billing flags

| Code                           | Exit | Meaning                                                   |
| ------------------------------ | ---- | --------------------------------------------------------- |
| `INVALID_BILLING_TYPE`         | 2    | `--billing-type` is not one of the listed values.         |
| `INVALID_POST_COMMIT_BEHAVIOR` | 2    | `--post-commit-behavior` is not one of the listed values. |
| `MISSING_COMMITTED_PLAN_ID`    | 2    | Committed billing needs `--committed-plan-id`.            |
| `UNEXPECTED_COMMITTED_PLAN_ID` | 2    | `--committed-plan-id` works only with committed billing.  |
| `INVALID_COMMITTED_PLAN_ID`    | 2    | The committed plan does not fit the size.                 |

## MyAccount: volumes and VPCs

| Code                        | Exit | Meaning                                          |
| --------------------------- | ---- | ------------------------------------------------ |
| `INVALID_VOLUME_ID`         | 2    | The volume id is not a number.                   |
| `INVALID_VOLUME_SIZE`       | 2    | E2E does not offer that volume size.             |
| `INVALID_NUMERIC_VALUE`     | 2    | The value is not a whole number above 0.         |
| `AMBIGUOUS_VOLUME_PLAN`     | 2    | More than one plan matches the size.             |
| `UNAVAILABLE_VOLUME_PLAN`   | 2    | That size is not available right now.            |
| `VOLUME_PLAN_NOT_FOUND`     | 2    | No plan matches the size.                        |
| `VOLUME_NOT_ATTACHED`       | 2    | The volume is not attached to a node.            |
| `VOLUME_SIZE_NOT_LARGER`    | 2    | A volume can only grow.                          |
| `PAGINATION_LIMIT_EXCEEDED` | 1    | The list is longer than the CLI reads.           |
| `INVALID_VPC_ID`            | 2    | The VPC id is not a number.                      |
| `INVALID_CIDR`              | 2    | The CIDR is not a valid IPv4 block.              |
| `INVALID_CIDR_SOURCE`       | 2    | `--cidr-source` is not one of the listed values. |
| `MISSING_CUSTOM_CIDR`       | 2    | A custom range needs `--cidr`.                   |
| `UNEXPECTED_CIDR`           | 2    | `--cidr` works only with a custom range.         |

## MyAccount: reserved IPs, security groups, SSH keys and projects

| Code                              | Exit | Meaning                                                 |
| --------------------------------- | ---- | ------------------------------------------------------- |
| `INVALID_RESERVED_IP_ADDRESS`     | 2    | The address is not a valid IPv4 address.                |
| `RESERVED_IP_NOT_FOUND`           | 1    | That reserved IP does not exist.                        |
| `RESERVED_IP_INVENTORY_TIMEOUT`   | 1    | The new reserved IP did not appear in the list in time. |
| `RESERVED_IP_READ_FAILED`         | 1    | The reserved IP was created but could not be read back. |
| `INVALID_SECURITY_GROUP_ID`       | 2    | The security group id is not a number.                  |
| `SECURITY_GROUP_ID_LOOKUP_FAILED` | 1    | The group was created but its id could not be found.    |
| `EMPTY_RULES_FILE`                | 2    | The rules file is empty.                                |
| `INVALID_RULES_FILE`              | 2    | The rules file is not a JSON list of rules.             |
| `RULES_FILE_READ_FAILED`          | 2    | The rules file could not be read.                       |
| `INVALID_SSH_KEY_ID`              | 2    | The SSH key id is not a number.                         |
| `EMPTY_PUBLIC_KEY`                | 2    | The public key is empty.                                |
| `PRIVATE_KEY_REJECTED`            | 2    | That is a private key or not an OpenSSH public key.     |
| `PUBLIC_KEY_READ_FAILED`          | 2    | The public key file could not be read.                  |
| `PROJECT_NOT_FOUND`               | 1    | That project does not exist.                            |

## MyAccount: object storage

| Code                      | Exit | Meaning                                                                            |
| ------------------------- | ---- | ---------------------------------------------------------------------------------- |
| `EOS_ACCESS_NOT_FOUND`    | 2    | The access key has no access to that bucket.                                       |
| `EOS_KEY_NOT_FOUND`       | 2    | That access key does not exist.                                                    |
| `EOS_KEY_SECRET_MISSING`  | 1    | The key was created but its secret was not returned. Delete it and create another. |
| `INVALID_EOS_BUCKET_NAME` | 2    | The bucket name is not valid.                                                      |
| `INVALID_EOS_KEY_NAME`    | 2    | The access key name is not valid.                                                  |

## MyAccount: databases

| Code                                           | Exit | Meaning                                                  |
| ---------------------------------------------- | ---- | -------------------------------------------------------- |
| `CONFLICTING_DBAAS_PASSWORD_FLAGS`             | 2    | Pass the password in one way only.                       |
| `DBAAS_DELETE_CONFIRMATION_REQUIRED`           | 2    | The delete asks first. Add `--force`.                    |
| `DBAAS_PUBLIC_IP_DETACH_CONFIRMATION_REQUIRED` | 2    | The detach asks first. Add `--force`.                    |
| `DBAAS_LIST_PAGINATION_LIMIT`                  | 1    | The database list is longer than the CLI reads.          |
| `DBAAS_WHITELIST_PAGINATION_LIMIT`             | 1    | The allowlist is longer than the CLI reads.              |
| `DBAAS_PASSWORD_READ_FAILED`                   | 2    | The password could not be read.                          |
| `DBAAS_PLAN_AMBIGUOUS`                         | 2    | More than one plan matches.                              |
| `DBAAS_PLAN_NOT_FOUND`                         | 2    | No plan matches.                                         |
| `DBAAS_PLAN_UNAVAILABLE`                       | 2    | The plan is not available right now.                     |
| `DBAAS_VERSION_NOT_FOUND`                      | 2    | That version is not offered.                             |
| `INVALID_DBAAS_BILLING_TYPE`                   | 2    | The billing type is not one of the listed values.        |
| `INVALID_DBAAS_CREATE_RESPONSE`                | 1    | The create reply had no database id. Check `dbaas list`. |
| `INVALID_DBAAS_DATABASE_NAME`                  | 2    | The database name is not valid.                          |
| `INVALID_DBAAS_NAME`                           | 2    | The name is not valid.                                   |
| `INVALID_DBAAS_PASSWORD`                       | 2    | The password does not meet the rules.                    |
| `INVALID_DBAAS_POST_COMMIT_BEHAVIOR`           | 2    | The end-of-term choice is not one of the listed values.  |
| `INVALID_DBAAS_RESET_PASSWORD_TARGET`          | 2    | The database has no admin user to reset.                 |
| `INVALID_DBAAS_USERNAME`                       | 2    | The username is not valid.                               |
| `INVALID_DBAAS_WHITELIST_IP`                   | 2    | The address is not a valid IPv4 address.                 |
| `MISSING_DBAAS_PASSWORD`                       | 2    | A password is required.                                  |
| `UNEXPECTED_DBAAS_PUBLIC_IP_FLAG`              | 2    | The public IP flags work only with `--vpc-id`.           |
| `UNEXPECTED_DBAAS_SUBNET_ID`                   | 2    | `--subnet-id` works only with `--vpc-id`.                |
| `UNSUPPORTED_DBAAS_ENGINE`                     | 2    | The id is not a MariaDB, MySQL or PostgreSQL database.   |
| `UNSUPPORTED_DBAAS_TYPE`                       | 2    | The database type is not supported.                      |

## MyAccount: load balancers

| Code                                         | Exit | Meaning                                                     |
| -------------------------------------------- | ---- | ----------------------------------------------------------- |
| `BACKEND_GROUP_EXISTS`                       | 2    | A backend group already has that name.                      |
| `BACKEND_GROUP_NOT_FOUND`                    | 2    | The backend group does not exist.                           |
| `BACKEND_SERVER_AMBIGUOUS`                   | 2    | More than one server has that name.                         |
| `BACKEND_SERVER_DUPLICATE_NAME`              | 2    | A server already has that name.                             |
| `BACKEND_SERVER_NOT_FOUND`                   | 2    | The server is not in that backend group.                    |
| `BACKEND_SERVER_REQUIRED`                    | 2    | At least one backend server is required.                    |
| `BILLING_TYPE_CONFLICT`                      | 2    | The billing type and the committed plan do not go together. |
| `COMMITTED_PLAN_SELECTOR_REQUIRED`           | 2    | Committed billing needs a committed plan.                   |
| `INTERNAL_LB_NO_RESERVE_IP`                  | 2    | An internal load balancer takes no reserved IP.             |
| `INTERNAL_LB_REQUIRES_VPC`                   | 2    | An internal load balancer needs `--vpc-id`.                 |
| `INVALID_BACKEND_GROUP_NAME`                 | 2    | The backend group name is empty.                            |
| `INVALID_BACKEND_SERVER_SPEC`                | 2    | A server must be written as `name:ip:port`.                 |
| `INVALID_LB_ALGORITHM`                       | 2    | The algorithm is not one of the listed values.              |
| `INVALID_LB_BACKEND_PROTOCOL`                | 2    | The backend protocol is not one of the listed values.       |
| `INVALID_LB_FRONTEND_PROTOCOL`               | 2    | The frontend protocol is not one of the listed values.      |
| `INVALID_LB_TYPE`                            | 2    | The load balancer type is not one of the listed values.     |
| `INVALID_LOAD_BALANCER_POST_COMMIT_BEHAVIOR` | 2    | The end-of-term choice is not one of the listed values.     |
| `INVALID_PORT`                               | 2    | A port must be from 1 to 65535.                             |
| `INVALID_SERVER_IP`                          | 2    | The server address is not a valid IPv4 address.             |
| `LAST_BACKEND_GROUP_NOT_DELETABLE`           | 2    | The last backend group cannot be deleted.                   |
| `LAST_BACKEND_SERVER_NOT_DELETABLE`          | 2    | The last server of a group cannot be removed.               |
| `LOAD_BALANCER_COMMITTED_PLAN_NOT_FOUND`     | 2    | The committed plan does not exist for that plan.            |
| `LOAD_BALANCER_COMMITTED_PLAN_UNAVAILABLE`   | 2    | The committed plan is not available.                        |
| `LOAD_BALANCER_CONTEXT_MISSING`              | 1    | E2E returned no configuration for the load balancer.        |
| `LOAD_BALANCER_PLAN_NOT_FOUND`               | 2    | That plan does not exist.                                   |
| `LOAD_BALANCER_PROTOCOL_FAMILY_CHANGE`       | 2    | A load balancer cannot change between HTTP and TCP.         |
| `LOAD_BALANCER_PUBLIC_IP_ALREADY_RESERVED`   | 2    | Its public IP is already reserved.                          |
| `LOAD_BALANCER_PUBLIC_IP_MISSING`            | 2    | It has no public IP to reserve.                             |
| `LOAD_BALANCER_VM_ID_MISSING`                | 1    | E2E did not return what is needed to reserve its public IP. |
| `MISSING_PORT`                               | 2    | A TCP load balancer needs `--port`.                         |
| `MISSING_REQUIRED_OPTION`                    | 2    | A required flag is missing.                                 |
| `MISSING_SERVER_IP`                          | 2    | The server address is missing.                              |
| `MISSING_SSL_CERTIFICATE_ID`                 | 2    | HTTPS needs `--ssl-certificate-id`.                         |
| `NLB_BACKEND_PROTOCOL_NOT_SUPPORTED`         | 2    | A TCP load balancer takes no backend protocol.              |
| `NLB_SINGLE_BACKEND_GROUP`                   | 2    | A TCP load balancer has one backend group only.             |
| `REDIRECT_REQUIRES_BOTH_PROTOCOL`            | 2    | The redirect needs both HTTP and HTTPS.                     |
| `RESERVE_IP_NOT_AVAILABLE`                   | 2    | The reserved IP is already attached.                        |
| `RESERVE_IP_NOT_FOUND`                       | 2    | The reserved IP does not exist.                             |
| `RESERVE_IP_REQUIRES_EXTERNAL_LB`            | 2    | Only an external load balancer takes a reserved IP.         |
| `SSL_UPDATE_REQUIRES_ALB`                    | 2    | Only an HTTP load balancer takes a certificate.             |
| `VPC_NOT_ATTACHED`                           | 2    | The VPC is not attached to the load balancer.               |

## MyAccount: support tickets

| Code                          | Exit | Meaning                                                      |
| ----------------------------- | ---- | ------------------------------------------------------------ |
| `ATTACHMENT_READ_FAILED`      | 2    | The attachment could not be read.                            |
| `ATTACHMENT_TOO_LARGE`        | 2    | The attachment is larger than 5 MB.                          |
| `EMPTY_STRING_INPUT`          | 2    | A text value is empty.                                       |
| `INVALID_EMAIL_INPUT`         | 2    | The value is not an email address.                           |
| `INVALID_ENUM_INPUT`          | 2    | The value is not one of the listed ones.                     |
| `INVALID_INPUT_COMBINATION`   | 2    | These flags do not go together.                              |
| `INVALID_INTEGER_INPUT`       | 2    | The value is not a whole number above 0.                     |
| `INVALID_RESOURCE_INPUT`      | 2    | A resource is not written in the expected form.              |
| `MISSING_REQUIRED_INPUT`      | 2    | This category needs one more flag.                           |
| `NON_ASCII_INPUT`             | 2    | The text has characters that are not allowed, such as emoji. |
| `STRING_INPUT_TOO_LONG`       | 2    | The text is too long.                                        |
| `TOO_MANY_ATTACHMENTS`        | 2    | There are too many attachments.                              |
| `UNSUPPORTED_ATTACHMENT_TYPE` | 2    | That file type cannot be attached.                           |
