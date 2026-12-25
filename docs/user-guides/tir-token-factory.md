# TIR Token Factory

## What Token Factory Is

Token Factory offers OpenAI-compatible open-weight models that are billed by the token. API keys
belong to a TIR project: anyone with access to the project's keys can call the models, and the
project owner pays for the tokens used.

Token Factory API keys are **not** Personal Access Tokens. Manage Personal Access Tokens with
[`e2ectl token`](./tir-token.md).

## Before You Start

- Choose the TIR account, project and location with `e2ectl configure`.
- Token Factory is offered in Delhi, Chennai and Chennai3. The model list is the same in every
  location.
- Creating and revoking keys is free. Only the requests made with a key are billed.

## Find A Model

```bash
e2ectl token-factory model list
e2ectl token-factory model list --search qwen
e2ectl token-factory model list --sort input-price --order asc
```

`model list` shows the models the project can call, active only, with the input, cached input and
output prices per million tokens. `--search` matches the display name, model ID and creator;
`--author` filters by one creator. `--sort context-window|input-price` and `--order asc|desc` change
the order. The default is the smallest context window first.

```bash
e2ectl token-factory model get google/gemma-4-31b-it
```

`model get` shows one model's facts, capabilities, serving precision, the three prices and the API
base URL. The value you pass is the **model ID**, not a numeric id. It is the string shown as
`MODEL ID` in the list.

## Create A Key

```bash
e2ectl token-factory api-key create --name production --expires-in 90d
```

The full key is printed once, with the model API base URL. Copy it then; Token Factory does not
keep a copy. Store it on the server, not in a repository.

- `--name` is required: 1-100 characters, trimmed.
- `--expires-in` is optional: `30d`, `90d` or `365d`. Leave it out for a key that never expires.
- A project can have up to 25 active keys.
- A prepaid account needs a positive balance to create a key.

Creating the key is free. Every request made with it is billed per token to the account that owns
the project, in that account's currency, until the key is revoked.

## Call A Model

Use the model's base URL (`base_url` from `e2ectl token-factory model get <model-id>`) with the
OpenAI SDK or with `curl`, in place of `<base-url>`. Put the model ID in the request:

```bash
curl <base-url>/chat/completions \
  -H "Authorization: Bearer $TOKEN_FACTORY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model": "google/gemma-4-31b-it", "messages": [{"role": "user", "content": "Hello"}]}'
```

## Manage Keys

```bash
e2ectl token-factory api-key list
e2ectl token-factory api-key block <id> --reason "leaked in a public repo"
e2ectl token-factory api-key unblock <id>
e2ectl token-factory api-key delete <id>
```

`api-key list` shows the key ID first, so it can be copied straight into a key command. The full
key is never listed again; only the masked form is shown. Revoked keys are not listed.

- `block` stops the key from its next request and is reversible. `--reason` is optional (at most
  200 characters).
- `unblock` restores a key this project blocked. A key blocked by Token Factory support stays
  blocked; contact support.
- `delete` revokes the key permanently. It asks you to type the key name, as the console does;
  any other answer cancels and `--force` skips the question. Requests with
  the key fail at once, and revoking does not refund charges already made.

`<id>` is the 64-character key ID shown by `api-key list`.

## See Usage And Cost

```bash
e2ectl token-factory analytics get --interval 7d
e2ectl token-factory model metric list google/gemma-4-31b-it --interval 1d
```

`analytics get` shows the project's requests and tokens over the window, the change from the window
before, and a per-model table. It does not show cost.

`model metric list` adds one model's cost at this project's prices, its latency and its outcome
counts. Cost is an estimate: the bill is the final word.

The windows are `1d`, `7d` and `30d` for analytics, and `1h`, `1d`, `7d` and `30d` for a model's
metrics. Figures can be up to a minute old. Each `model metric list` row covers a period that starts
at its TIME; `--json` gives the period's length in seconds as `bucket_seconds`.

## If Keys Stop Working

```bash
e2ectl token-factory account get
```

This shows whether Token Factory is blocked for the project and why:

- `negative_balance`: add credit. Keys work again within about 5 minutes of the balance clearing.
- `customer_suspended`: contact support.
- `support`: contact support.

This is what the console banner shows. After you add credit, it can take a few minutes to clear.

## Examples

```bash
e2ectl --json token-factory model list --search qwen
e2ectl --json token-factory api-key create --name production --expires-in 90d
e2ectl --json token-factory api-key list
e2ectl --json token-factory analytics get --interval 7d
```

`api-key list --json` returns one document:

```json
{
  "action": "api-key-list",
  "items": [
    {
      "id": "9f2c...<64 hex>",
      "name": "production",
      "display": "blz_...4e1a",
      "status": "active",
      "blocked_by": null,
      "block_reason": "",
      "created_at": "2026-12-01T09:12:00Z",
      "expires_at": "2027-03-01T09:12:00Z"
    }
  ]
}
```

`api-key create --json` is the only output that carries the full key: it is at `items[0].key`, and
the base URL at `items[0].base_url`. Save it as you create it, in a file only you can read:

```bash
(umask 077; e2ectl --json token-factory api-key create --name ci | jq -r '.items[0].key' > tf-key.txt)
```

Then move it to your secret store and keep the file out of your repository.

## Errors And What To Do

| Message                                                             | Code                                    | What to do                                                                  |
| ------------------------------------------------------------------- | --------------------------------------- | --------------------------------------------------------------------------- |
| `This project already has 25 active API keys...`                    | `TIR_TOKEN_FACTORY_KEY_LIMIT`           | List the keys and revoke one you no longer need.                            |
| `This API key was blocked by Token Factory support...`              | `TIR_TOKEN_FACTORY_KEY_SUPPORT_BLOCKED` | Contact support.                                                            |
| `Token Factory is blocked for this project...`                      | `TIR_TOKEN_FACTORY_BLOCKED`             | Run `e2ectl token-factory account get`, then add credit or contact support. |
| `Add credit to your account to create an API key.`                  | `TIR_INSUFFICIENT_CREDIT`               | Add credit in the TIR console, then retry.                                  |
| `This model is not in Token Factory.`                               | `TIR_NOT_FOUND`                         | Check `e2ectl token-factory model list`.                                    |
| `Token Factory is unavailable right now...` (a read)                | `API_REQUEST_FAILED`                    | Try again in a few minutes.                                                 |
| `Token Factory is busy right now...` (a write)                      | `TIR_TOKEN_FACTORY_BUSY`                | Try again in a minute.                                                      |
| The key may have been created but its secret cannot be shown again. | `TIR_WRITE_UNCERTAIN`                   | List the keys, revoke any you did not receive, then create another.         |

## Related Guides

- [TIR](./tir.md)
- [TIR API Tokens](./tir-token.md)
- [Profiles](./profile.md)
