# Quickstart

This guide is the safest path from install to your first successful operator task.

Next, run your first container with [TIR containers](./tir-containers.md). Existing MyAccount
customers continue with [Create your first node](./workflows/first-node.md).

## 1. Install The CLI

```bash
npm install -g @e2enetworks-oss/e2ectl
e2ectl --help
```

## 2. Create An API Key And Token

Create an API key and token in TIR: open **Account settings > Project Management**, choose your
project, and use the **Personal Access Tokens** tab (existing
MyAccount customers can also use [MyAccount > API & IAM](https://myaccount.e2enetworks.com/services/apiiam)).
Either one works for both TIR (`e2ectl`) and `e2ectl myaccount`. Keep them private. Do not paste
them into tickets, chat threads, or screenshots.

## 3. Set Up e2ectl

```bash
e2ectl configure
```

It asks for the key and token (they are not shown as you type), checks them, and saves them in a
profile. Then it asks for your TIR account, project and location, checks them, and saves them.
Existing MyAccount customers run `e2ectl configure --platform myaccount` to be asked for the
MyAccount project and location instead, or `--platform tir myaccount` to set up both. Run it again
at any time: each question offers the saved value (or the value of its environment variable) as
the default answer, and the prompt says which one Enter keeps.

To change it later, run `e2ectl configure` again (existing MyAccount customers:
`e2ectl myaccount configure`).

In scripts and agents there is no terminal to ask in. Put the key and token in `E2E_API_KEY` and
`E2E_AUTH_TOKEN` (they are never taken as flags) and the values in flags. Giving a platform's flags
sets that platform up, so one command can set up both:

```bash
e2ectl configure --tir-account-id <account-id> --tir-project-id <project-id> --tir-location Chennai \
  --myaccount-project-id <project-id> --myaccount-location Delhi
```

Leave out the `--myaccount-*` flags unless you are an existing MyAccount customer.

`--platform tir` or `--platform myaccount` sets a platform up from its environment variables or
saved values instead. Missing values fail with one message that names every flag to add. If you
already have a downloaded credential file, `e2ectl profile import --file <path>` saves it as a
profile instead.

If setup fails, start with [Authentication and import problems](./troubleshooting.md#authentication-and-import-problems).

## 4. Confirm What Was Saved

```bash
e2ectl profile list
```

TIR commands use the saved account, project and location. Pass `--account-id`, `--project-id` and
`--location` to run one command somewhere else.

## 5. Find An Image And A Plan

```bash
e2ectl container image list
e2ectl container plan list --image-version-id <version-id>
```

## 6. Launch Your First Container

```bash
e2ectl ssh-key create --name laptop --public-key-file ~/.ssh/id_ed25519.pub
e2ectl container create \
  --name <container-name> \
  --image-version-id <version-id> \
  --plan-id <plan-id> \
  --ssh-key-id <ssh-key-id> \
  --wait
e2ectl container get <container-id>
```

`container get` shows the container's app URL and SSH command. See [TIR containers](./tir-containers.md)
for storage, billing, and stopping or deleting it.

## Existing MyAccount Customers

Set up MyAccount, then create a node.

```bash
e2ectl configure --platform myaccount
```

`e2ectl myaccount project` commands need the key and token but no project or location; see the
[project guide](./myaccount-project.md).

### Discover Valid Node Inputs

Start with OS discovery:

```bash
e2ectl myaccount node os list
```

Then ask for exact plans and images:

```bash
e2ectl myaccount node plan list \
  --display-category "<display-category>" \
  --category "<category>" \
  --os "<os>" \
  --os-version "<os-version>" \
  --billing-type hourly
```

Use the exact `plan`, `image`, and committed-plan identifiers returned by the catalog output. If the create command rejects your input, see [Catalog and plan validation errors](./troubleshooting.md#catalog-and-plan-validation-errors).

### Create Your First Node

```bash
e2ectl myaccount node create \
  --name <node-name> \
  --plan <plan> \
  --image <image>
```

For committed billing, add `--billing-type committed --committed-plan-id <committed-plan-id>`.

For `E1` and `E1WC` plans, also pass `--disk <size-gb>`.

## Next Steps

- Continue with [TIR containers](./tir-containers.md) and the [TIR guide](./tir.md)
- Existing MyAccount customers: [Create your first node](./workflows/first-node.md), then the
  [Networking and storage workflow](./workflows/networking-and-storage.md)
- Keep [Troubleshooting](./troubleshooting.md) nearby for auth, context, and non-interactive errors
