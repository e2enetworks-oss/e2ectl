# TIR Registry

## What This Command Group Does

`e2ectl tir registry` manages private container registries in the current TIR project and
location. You push images to a registry with Docker, then run them on TIR containers. Public
images need no registry. Registry storage is billed per GB.

## Common Tasks

### Create A Registry And Push An Image

```bash
e2ectl tir registry create --name teamimages1 --username ci
e2ectl --json tir registry credential get <registry-id> | jq -r .item.password \
  | docker login <registry-host> -u '<username>' --password-stdin
docker tag trainer:1.4 <registry-host>/teamimages1/trainer:1.4
docker push <registry-host>/teamimages1/trainer:1.4
```

Registry names are 5 to 40 lowercase letters and digits with at least one of each; a single `-` or
`_` may join them. Names are unique per location across all accounts, and a deleted name stays
taken until cleanup ends.

`registry credential get` prints the host, the username and the password, and the
`docker login` line to use. It is the only command that prints the password. The host comes
from the registry; read it from `registry get` or `credential get`. The platform adds a prefix to
`--username`; read the final username from `registry credential get`.

### See Repositories And Tags

```bash
e2ectl tir registry repository list <registry-id>
e2ectl tir registry tag list <registry-id> --repository trainer
```

`tag list` shows each tag with its digest and the full image name pinned by digest,
`<host>/<namespace>/<repo>@sha256:...`. That name pins the image by digest, so it does not change
when the tag is pushed again.

E2E lists only the newest images of a repository. When older ones are left out, the command says how
many, and `--json` has `total_images` and `missing_images`.

### Delete Images

```bash
e2ectl tir registry tag delete <registry-id> --repository trainer --tag 1.4
e2ectl tir registry repository delete <registry-id> --repository trainer
```

A tag names an image; deleting the tag deletes the image, and every other tag on the same image
goes too. The question lists them. Containers started from an image by tag (not by digest) cannot
restart after it is deleted. Each delete asks you to type a name, as the console does: the tag for
`tag delete`, the full repository name (`<registry-name>/<repository>`) for `repository delete`,
and the registry name for `registry delete`. Any other answer cancels. Pass `--force` in scripts. With `--force`,
the other tags that went too are printed on stderr, and in `--json` the result carries `digest`
and, when there were other tags, `warnings`.

`repository delete` first checks that the registry lists the repository, and stops with
`TIR_NOT_FOUND` if it does not.

### Change The Password

There is no password change. Delete the registry and create it again:

```bash
e2ectl tir registry delete <registry-id>
```

Delete runs in the background and returns `"message": "Deletion started"`. Everything in the
registry is deleted.

## JSON

A registry item:

```json
{
  "host": "<registry-host>",
  "id": 12,
  "location": "Delhi",
  "name": "teamimages1",
  "size_gb": 1.25,
  "username": "<username>"
}
```

`size_gb` is `null` when the registry cannot say. `repository list` items have `name`, `image`,
`tag_count`, `pull_count` and `updated_at`, beside `registry_id`. `tag list` items have `tag`
(`null` for an untagged image), `digest`, `image`, `size_mb` and `pushed_at`, beside
`registry_id`, `repository`, `total_images` and `missing_images` (`null` when E2E gives no total).

## Errors And What To Do

| Code                             | What to do                                                                     |
| -------------------------------- | ------------------------------------------------------------------------------ |
| `TIR_REGISTRY_NAME_TAKEN`        | Choose another `--name`.                                                       |
| `TIR_REGISTRY_IN_USE`            | Delete or change the resources the message names first.                        |
| `TIR_REGISTRY_REGION`            | The registry is not offered in this location.                                  |
| `TIR_REGISTRY_SECRET_UNREADABLE` | Try again in a minute (exit 5).                                                |
| `TIR_WRITE_UNCERTAIN`            | Check `registry list` before retrying. Use letters and digits in `--username`. |
| `TIR_NOT_FOUND`                  | Check the registry id, repository or tag with the list commands.               |

## Related Guides

- [TIR](./tir.md)
- [TIR storage](./tir-storage.md)
