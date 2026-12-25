# TIR API Tokens

## What This Command Group Does

`e2ectl token` creates and revokes E2E API keys and tokens from a TIR project. `create` makes
an E2E API key and token; `delete` revokes it.

These Personal Access Tokens are not Token Factory model API keys; manage those with
[`e2ectl token-factory`](./tir-token-factory.md).

## Before You Start

- Choose the TIR account, project and location with `e2ectl configure`.
- `e2ectl token list` shows only the tokens you made in this project. Tokens made in MyAccount or in
  other projects are not listed.

## Common Tasks

### Create A Token

```bash
e2ectl token create --name ci-runner
```

The API key and token are printed once, here only. Save them then; `e2ectl token list` shows the key
masked and never the token. To use them with `e2ectl`, run `e2ectl configure` and paste them, or
set `E2E_API_KEY` and `E2E_AUTH_TOKEN`.

Token names are unique across E2E, revoked tokens included, so a name used once cannot be used
again.

To call a model endpoint, send the auth token (`Auth token:` in the output, `auth_token` in
`--json`) as `Authorization: Bearer <auth-token>`.

### Revoke A Token

```bash
e2ectl token list
e2ectl token delete <token-id>
```

`delete` asks you to type the token name, as the console does; any other answer cancels. `--force`
skips the question. If the token is the one `e2ectl` is using now,
the question says so, and with `--force` the same warning goes to stderr (and to `warnings` in
`--json`). Later commands then fail until you configure another key and token.

## Examples

```bash
e2ectl --json token list
e2ectl --json token delete <token-id> --force
```

`e2ectl token list --json` returns:

```json
{
  "action": "list",
  "items": [
    {
      "api_key": "****wxyz",
      "expires_on": "2027-12-04",
      "id": 3,
      "name": "laptop"
    }
  ]
}
```

`e2ectl token create --json` returns the same item with the full `api_key` and `auth_token`.

## Errors And What To Do

| Message                                                                      | Code                     | What to do                                                                                   |
| ---------------------------------------------------------------------------- | ------------------------ | -------------------------------------------------------------------------------------------- |
| `Token With Same Name Already Exist - <name>`                                | `TIR_TOKEN_NAME_TAKEN`   | Pick another name.                                                                           |
| `Token <id> was not found among your tokens in this project.`                | `TIR_NOT_FOUND`          | Pick an id from `e2ectl token list`.                                                         |
| The API's own message after `token delete`                                   | `API_REQUEST_FAILED`     | The token may still work. Check the API tokens in MyAccount, then try again.                 |
| `E2E could not set up API access for this project, so no token was created.` | `TIR_TOKEN_SETUP_FAILED` | Nothing was saved. Try again later with a new name; contact E2E support if it keeps failing. |

## Related Guides

- [TIR](./tir.md)
- [TIR alerts](./tir-alerts.md)
- [TIR Token Factory](./tir-token-factory.md)
- [Profiles](./profile.md)
