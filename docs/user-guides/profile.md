# Profiles

## What This Command Group Does

`e2ectl profile` manages saved profiles in `~/.e2e/config.json`: importing a downloaded credential
file, listing profiles, choosing the default, and removing one. To set up from scratch, or to
change the TIR account, project or location, run `e2ectl configure` (existing MyAccount
customers: `e2ectl myaccount configure`; see [Quickstart](./quickstart.md)).

## Before You Start

- Download a credential JSON file from MyAccount before running `profile import`.
- Decide whether you want an interactive setup flow or a fully explicit `--no-input` path.
- Treat saved profiles as secrets. Do not commit them or paste them into shared logs.

## Common Tasks

### Import A Downloaded Credential File

```bash
e2ectl profile import --file ~/Downloads/myaccount-config.json
```

Use this when you want `e2ectl` to offer default profile and default context prompts in an interactive terminal.

### Import Without Prompts

```bash
e2ectl profile import \
  --file ~/Downloads/myaccount-config.json \
  --default <profile> \
  --myaccount-project-id <project-id> \
  --myaccount-location <location> \
  --no-input
```

### Review Saved Profiles

```bash
e2ectl profile list
```

Each profile shows its key and token (masked) and what `e2ectl configure` and `myaccount configure`
saved: the MyAccount Context and TIR Context columns, or `myaccount` and `tir` in `--json`. In the
config file they are the `myaccount` (`project_id`, `location`) and `tir` (`account_id`,
`project_id`, `location`) blocks of each profile. In `--json`, `is_default` marks the default
profile.

### Choose The Default Saved Profile

```bash
e2ectl profile set-default <profile>
```

### Remove A Saved Profile

```bash
e2ectl profile remove <profile>
```

### Which Value Wins

Every value is picked in the same order: the command's flag, then its environment variable,
then the saved profile. The first one that is set wins.

| Value                          | Flag                                                         | Environment variable                                           | Saved profile                                     |
| ------------------------------ | ------------------------------------------------------------ | -------------------------------------------------------------- | ------------------------------------------------- |
| Profile                        | `--profile`                                                  | `E2E_PROFILE`                                                  | the default profile                               |
| API key and token              | `--profile` (the profile it names)                           | `E2E_API_KEY`, `E2E_AUTH_TOKEN`                                | the `E2E_PROFILE` profile, else the default       |
| MyAccount project              | `--project-id`                                               | `E2E_MYACCOUNT_PROJECT_ID`                                     | `myaccount.project_id` on the profile             |
| MyAccount location             | `--location`                                                 | `E2E_MYACCOUNT_LOCATION`                                       | `myaccount.location` on the profile               |
| TIR account, project, location | `--account-id`, `--project-id`, `--location` on TIR commands | `E2E_TIR_ACCOUNT_ID`, `E2E_TIR_PROJECT_ID`, `E2E_TIR_LOCATION` | saved by `e2ectl configure` (see [TIR](./tir.md)) |

A few things follow from this:

- Only the `--profile` flag beats `E2E_API_KEY` and `E2E_AUTH_TOKEN`: `--profile prod` uses the
  `prod` key and token even when those variables are set. A profile picked with `E2E_PROFILE`
  ranks like the saved default, so the variables win over its key and token (as
  `AWS_ACCESS_KEY_ID` beats `AWS_PROFILE`).
- `--profile` beats `E2E_PROFILE`, and `E2E_PROFILE` beats the saved default. A blank
  `E2E_PROFILE` counts as unset. One that names a missing profile is ignored while the
  environment and flags supply every value the command needs (like a saved default that no
  longer exists); otherwise it fails with `PROFILE_NOT_FOUND`. `--profile` naming a missing
  profile always fails.
- The chosen profile still supplies its saved project and location, but
  `E2E_MYACCOUNT_PROJECT_ID` or `E2E_MYACCOUNT_LOCATION`, when set, wins over them. Unset them,
  or pass `--project-id` and `--location`, when you switch profiles.
- `configure` and `myaccount configure` save into the `--profile` profile, else
  the `E2E_PROFILE` profile, else the default.

`e2ectl myaccount project` commands use the same key and token but need no project or location.
`e2ectl project` (TIR) needs a TIR account: `--account-id`, `E2E_TIR_ACCOUNT_ID` or
`e2ectl configure`.

## Examples

List profiles in machine-readable form:

```bash
e2ectl --json profile list
```

Import a file and overwrite an existing profile without another prompt:

```bash
e2ectl profile import \
  --file ~/Downloads/myaccount-config.json \
  --default <profile> \
  --force \
  --no-input
```

## Automation Notes

- Prefer `profile import --no-input` in CI.
- Set shared project defaults during import so later commands can stay shorter.
- Avoid inline shell-history patterns that expose secrets. Use a private credential file or CI secret store instead.

## Related Guides

- [Quickstart](./quickstart.md)
- [Project](./myaccount-project.md)
- [Automation cookbook](./automation.md)

## Troubleshooting Pointers

- [Authentication and import problems](./troubleshooting.md#authentication-and-import-problems)
- [Missing project or location context](./troubleshooting.md#missing-project-or-location-context)
- [Non-interactive and automation failures](./troubleshooting.md#non-interactive-and-automation-failures)
