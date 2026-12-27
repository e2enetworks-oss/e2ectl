# Setup

Get the user signed in and pointed at one project, on the platform they use. The user signs in themselves, in their own
terminal. You never see the key or the token.

## 1. Is the CLI there?

```bash
e2ectl --version
```

If it is missing, give the user this command. It installs the CLI, this skill and the two MCPs, and
asks before each change:

```bash
curl -fsSL https://raw.githubusercontent.com/e2enetworks-oss/e2enetworks-skills/main/scripts/install.sh | bash
```

It needs Node.js 24 or later. If `node --version` is older, the user updates Node first, from
https://nodejs.org or with the version manager they already use.

## 2. Sign in

Ask the user to run this in their own terminal, not through you, because it asks for secrets:

```bash
e2ectl configure
```

It asks for an API key and an auth token (typing is hidden), then which platform to set up: TIR,
MyAccount or both. Tell the user which one the job needs. One key and token works for both. To get them:
`https://docs.e2enetworks.com/tir/personal-access-tokens/how-to/create-a-personal-access-token.md`

No account yet: `https://docs.e2enetworks.com/tir/tir-portal/how-to/sign-up-and-set-up-your-account.md`

## 3. Check it worked

```bash
e2ectl tir project list
e2ectl myaccount project list
```

Run only the line for the platform in use. Tell the user which project and location you will use. If the wrong one is saved, change it. For TIR, take the ids from
`e2ectl tir account list` and `e2ectl tir project list`:

```bash
e2ectl configure --platform tir --tir-account-id <account-id> --tir-project-id <project-id> --tir-location Delhi
```

Run that one yourself only if the user is already signed in. It does not need the key again.

## Which location

- Where the user already runs things. Otherwise **Delhi**: it has the most products, and PFS is Delhi only.
- PostgreSQL and vector databases are in Delhi and Chennai, not Chennai3.
- If a GPU is out of stock in one location, look at the same `plan list` with `--location Chennai`.
- Data and compute must be in the same location. Pick it before uploading a large dataset.

## MyAccount

If the user is signed in but has no MyAccount project chosen, this is all it takes. It does not ask for
the key again:

```bash
e2ectl myaccount project list
e2ectl myaccount configure --project-id <project-id> --location Delhi
```

## In scripts and CI

No saved sign-in is needed. Put these in the CI system's secret store: `E2E_API_KEY`,
`E2E_AUTH_TOKEN`, then `E2E_TIR_ACCOUNT_ID`, `E2E_TIR_PROJECT_ID` and `E2E_TIR_LOCATION` for TIR, or
`E2E_MYACCOUNT_PROJECT_ID` and `E2E_MYACCOUNT_LOCATION` for MyAccount. Use `--json`, which never stops to
ask a question.

## Problems

| What you see                         | Do                                                                                                     |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| Exit 3, key or token refused         | The user runs `e2ectl configure` again with a new key and token.                                       |
| Exit 4, no account or project chosen | Step 3.                                                                                                |
| `TIR_FORBIDDEN`                      | Their role in this project does not allow it. A project lead changes it.                               |
| `TIR_ACCOUNT_STATE`                  | Email, identity check or account status. Read the message; the user finishes that step in the console. |
| `TIR_INSUFFICIENT_CREDIT`            | The user adds credit in the TIR console.                                                               |
| The docs or pricing MCP is missing   | Carry on with the docs site's `.md` pages and `plan list`. Running the installer again adds them.      |
