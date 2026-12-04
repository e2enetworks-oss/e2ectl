# Config

## What This Command Group Does

`e2ectl config` manages saved profiles in `~/.e2e/config.json`: importing a downloaded credential
file, listing profiles, choosing the default, and removing one. To set up from scratch, use
`e2ectl configure`; to change where a platform runs, use `e2ectl tir configure` or
`e2ectl myaccount configure` (see [Quickstart](./quickstart.md)).

## Before You Start

- Download a credential JSON file from MyAccount before running `config import`.
- Decide whether you want an interactive setup flow or a fully explicit `--no-input` path.
- Treat saved profiles as secrets. Do not commit them or paste them into shared logs.

## Common Tasks

### Import A Downloaded Credential File

```bash
e2ectl config import --file ~/Downloads/myaccount-config.json
```

Use this when you want `e2ectl` to offer default profile and default context prompts in an interactive terminal.

### Import Without Prompts

```bash
e2ectl config import \
  --file ~/Downloads/myaccount-config.json \
  --default <profile> \
  --default-project-id <project-id> \
  --default-location <location> \
  --no-input
```

### Review Saved Profiles

```bash
e2ectl config list
```

Each profile shows its key and token (masked) and what `myaccount configure` and `tir configure`
saved: the MyAccount Context and TIR Context columns, or `myaccount` and `tir` in `--json`. In the
config file they are the `myaccount` (`project_id`, `location`) and `tir` (`account_id`,
`project_id`, `location`) blocks of each profile. In `--json`, `is_default` marks the default
profile.

### Choose The Default Saved Profile

```bash
e2ectl config set-default <profile>
```

### Remove A Saved Profile

```bash
e2ectl config remove <profile>
```

### Which Value Wins

Every value is picked in the same order: the command's flag, then its environment variable,
then the saved profile. The first one that is set wins.

| Value                          | Flag                                                           | Environment variable                                           | Saved profile                                  |
| ------------------------------ | -------------------------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------- |
| Profile                        | `--profile`                                                    | `E2E_PROFILE`                                                  | the default profile                            |
| API key and token              | `--profile` (the profile it names)                             | `E2E_API_KEY`, `E2E_AUTH_TOKEN`                                | the default profile                            |
| MyAccount project              | `--project-id`                                                 | `E2E_MYACCOUNT_PROJECT_ID`                                     | `myaccount.project_id` on the profile          |
| MyAccount location             | `--location`                                                   | `E2E_MYACCOUNT_LOCATION`                                       | `myaccount.location` on the profile            |
| TIR account, project, location | `--account-id`, `--project-id`, `--location` on `tir` commands | `E2E_TIR_ACCOUNT_ID`, `E2E_TIR_PROJECT_ID`, `E2E_TIR_LOCATION` | saved by `tir configure` (see [TIR](./tir.md)) |

Two things follow from this:

- `--profile prod` (or `E2E_PROFILE=prod`) uses the `prod` key and token even when
  `E2E_API_KEY` and `E2E_AUTH_TOKEN` are set: naming a profile is an explicit choice. Without
  `--profile` or `E2E_PROFILE`, those environment variables win over the default profile.
- `--profile` beats `E2E_PROFILE`. A blank `E2E_PROFILE` counts as unset; one that names a
  missing profile is an error.
- `--profile` and `E2E_PROFILE` only choose the key and token. If `E2E_MYACCOUNT_PROJECT_ID`
  or `E2E_MYACCOUNT_LOCATION` is set, it still wins over the project and location saved on that
  profile. Unset them, or pass `--project-id` and `--location`, when you switch profiles.

Account-scoped `project` commands use the same key and token, but they do not need a project or
location.

## Examples

List profiles in machine-readable form:

```bash
e2ectl --json config list
```

Import a file and overwrite an existing profile without another prompt:

```bash
e2ectl config import \
  --file ~/Downloads/myaccount-config.json \
  --default <profile> \
  --force \
  --no-input
```

## Automation Notes

- Prefer `config import --no-input` in CI.
- Set shared project defaults during import so later commands can stay shorter.
- Avoid inline shell-history patterns that expose secrets. Use a private credential file or CI secret store instead.

## Related Guides

- [Quickstart](./quickstart.md)
- [Project](./project.md)
- [Automation cookbook](./automation.md)

## Troubleshooting Pointers

- [Authentication and import problems](./troubleshooting.md#authentication-and-import-problems)
- [Missing project or location context](./troubleshooting.md#missing-project-or-location-context)
- [Non-interactive and automation failures](./troubleshooting.md#non-interactive-and-automation-failures)
