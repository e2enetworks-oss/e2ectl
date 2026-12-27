---
name: use-e2e-cloud
description: Run AI and cloud work on E2E Networks (TIR and MyAccount) with the e2ectl CLI and the E2E docs and pricing MCPs. Use when the user wants to call an open model through an API (Token Factory, OpenAI-compatible, paid by the token), wants a GPU, wants to serve, fine-tune or train a model, or needs a server, Kubernetes cluster, database, storage or load balancer on E2E; when they manage existing MyAccount nodes, volumes, VPCs, databases, load balancers or support tickets; when they want to put an app on an E2E server; when they ask what E2E costs or what they are being billed for; or when something on E2E is failing. Also use when they mention e2ectl, TIR, MyAccount, Token Factory or e2enetworks.com. Do not use for other clouds, for running a model on the user's own machine, or for general ML or coding questions that do not involve E2E.
license: MIT
compatibility: Needs the e2ectl CLI (Node.js 24 or later) and internet access.
metadata:
  version: "0.3.0"
---

# E2E Cloud

TIR is E2E's AI platform: Token Factory (open models, paid by the token), GPUs, model endpoints and
training, and also ordinary servers, Kubernetes, databases and storage. MyAccount is where many customers
already run their servers, databases and networks. You run both with `e2ectl`, and you help with both
equally well.

## Which platform

1. **The user already has it on MyAccount: work there.** Fix it, resize it, back it up, connect it. Do
   not ask whether they want TIR. The same goes for a new thing that belongs with what they have, such
   as a disk for their node or a database in the same private network. MyAccount calls a server a
   "node"; TIR calls it a "VM".
2. **It is new and stands alone: suggest TIR**, including for a plain server, and say why in one
   sentence. If they prefer MyAccount, do it there and do not raise it again.
3. **You cannot tell:** ask once, "Is this for something you already run on MyAccount, or new?"
4. **TIR does not have it: say so.** MySQL, MariaDB, CDN, DNS and serverless functions are on MyAccount
   only. Use MyAccount for that piece.
5. Never move, stop or delete anything on MyAccount to push TIR.

**New, on TIR:**

**For anything that calls an AI model, start with Token Factory.** It works with OpenAI code, needs no GPU,
and has no hourly charge. Suggest a GPU only when Token Factory does not fit.

| The user needs                               | TIR product                     | Guide                                                |
| -------------------------------------------- | ------------------------------- | ---------------------------------------------------- |
| To use an AI model in an app or agent        | **Token Factory**, pay by token | [token-factory](references/token-factory.md)         |
| Their own model, or a dedicated GPU API      | Model endpoint                  | [serve-model](references/serve-model.md)             |
| A GPU to work on: notebook, SSH, experiments | Container                       | [gpu-container](references/gpu-container.md)         |
| To fine-tune or train                        | Container, then a cluster       | [train](references/train.md)                         |
| A server or a website                        | VM, load balancer               | [vm-and-kubernetes](references/vm-and-kubernetes.md) |
| Kubernetes                                   | Kubernetes                      | [vm-and-kubernetes](references/vm-and-kubernetes.md) |
| PostgreSQL, or search over embeddings        | Database, vector database       | [databases](references/databases.md)                 |
| Somewhere for data or model files            | Dataset, SFS, PFS, models       | [data-and-models](references/data-and-models.md)     |

**On MyAccount:**

| The user has or needs                                         | Guide                                                  |
| ------------------------------------------------------------- | ------------------------------------------------------ |
| Nodes, disks, SSH keys, images, networks, addresses, firewall | [myaccount-nodes](references/myaccount-nodes.md)       |
| Databases, load balancers, certificates, object storage       | [myaccount-services](references/myaccount-services.md) |
| "What am I paying for?", DNS, CDN, or a move to TIR           | [myaccount](references/myaccount.md)                   |

**On either:**

| The job                                                 | Guide                                              |
| ------------------------------------------------------- | -------------------------------------------------- |
| Put an app or website on a server                       | [deploy-app](references/deploy-app.md)             |
| First use, not signed in, wrong project, CLI is missing | [setup](references/setup.md)                       |
| Something failed, hangs or will not start               | [fix](references/fix.md)                           |
| "What am I paying for?", saving money, cleaning up: TIR | [cost-and-cleanup](references/cost-and-cleanup.md) |
| Open, read or answer a support ticket                   | [support-tickets](references/support-tickets.md)   |

Open the one guide that fits the job. Open a second one only when the job reaches it.

## Before the first command

Run `e2ectl tir project list` for TIR work, or `e2ectl myaccount project list` for MyAccount work. If it
lists projects, you are signed in: start the job. If it fails, open [setup](references/setup.md). Do not
set up a platform the user is not using, check versions, or list resources "to warm up".

Every command runs in one project and location. TIR has Delhi, Chennai and Chennai3; MyAccount has Delhi
and Chennai. Say which one you are using before you create anything. For one command somewhere else, add
`--project-id` or `--location`.

## Work with the user, not around them

- **Ask when the answer changes what you build**, such as which model, how much traffic or how
  long. Ask one short question at a time, offer two or three choices, and put your suggestion first.
  Use your question tool if you have one.
- Do not ask what you can look up. Do not ask for a name: suggest one.
- For a long wait, say what is happening and about how long it takes. Never end silently.
- Talk in plain words. The user should not need to know the CLI.

## Where answers come from

Your own memory of E2E is out of date. Look things up.

| Question                            | Look here, in this order                                                                                                                                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| What a command takes                | `e2ectl <command> --help`. If it disagrees with this skill, the help is right.                                                                                                                               |
| Ids, plans, stock                   | The matching `list` command. Ids differ by product, project and location: never reuse or guess one.                                                                                                          |
| How E2E works, limits, how-to steps | The page itself if you know it: `https://docs.e2enetworks.com/<page>.md`. Else `search_docs` from the `e2e-docs` MCP. No MCP: find the page in `https://docs.e2enetworks.com/llms.txt`, then read its `.md`. |
| Prices                              | `get_prices` and `estimate_cost` from the `e2e-pricing` MCP, else the `plan list` command. Never quote a price from memory.                                                                                  |

**In the pricing MCP, only products named `tir_…` and `token_factory` are TIR prices.** `node`, `gpu_node`,
`kubernetes`, `database`, `load_balancer`, `vpc` and the rest are MyAccount prices: never quote them for
TIR. For a TIR product it does not have, use that product's `plan list`.

Use `--json` when you need to read a result, such as an id. Leave it out when the user reads it.

## Rules that always hold

**Money**

1. Reading is free: `list`, `get`, `log`, `metric`, `--help`. Run these without asking.
2. Before anything that costs money, show this and **wait for a yes**:

   > **Create** model endpoint `qwen-chat` · Delhi · project `research`
   > Plan and count, price per hour, price if left on for a month (720 hours), before GST
   > Bills until you stop it

   `e2ectl` does not ask before it creates something billed by the hour, so you must.
   A yes covers that one action. A bigger plan, more workers or a retry on another plan needs a
   new yes.

3. Suggest hourly billing first. A committed plan is charged up front and is not refunded: offer it
   only for steady use, and show the full amount.

**Deleting and stopping**

4. Name the exact resource, say what is lost, and wait for a yes. A disk, workspace, bucket or
   database cannot be brought back.
5. The CLI asks again before a delete, and you usually cannot answer it. After the user's yes, add
   the flag that `--help` names for skipping that question. Never add it before the yes, and never
   to get past a question you did not expect: show the user that question instead.
6. Touch only what you made in this chat or what the user named.

**Secrets**

7. Never ask for a key, token or password in chat, and never put one on a command line. The user
   types it into `e2ectl` in their own terminal, or it goes in a file only they can read. If they paste
   one, do not use it: tell them to delete it and make a new one.
8. These commands print secrets: `token create`, `token-factory api-key create`, `eos key create`, and
   every `credential get`. Send the output to a private file and never read that file into the chat:
   `(umask 077; e2ectl --json tir token create --name my-app-<random> > my-app-token.json)`.
   Keep such files out of git.

**Finishing**

9. "Running" is not finished. Prove it with a real use: a model reply, an SSH login, a query.
10. After a timeout or a lost connection, `list` before you create again, or you may pay twice.
11. End every job with: what was made, how to use it, **what is still billing**, and how to stop it.

## When a command fails

The exit code says what to do. With `--json` the error also has a `code` and a `next_step`: follow it.

| Exit | Meaning                                        | Do                                            |
| ---- | ---------------------------------------------- | --------------------------------------------- |
| 1    | E2E refused it, or the change **may have run** | Check with `list` or `get`. Do not run again. |
| 2    | The command is wrong. Nothing was sent.        | Read `--help` and correct it.                 |
| 3, 4 | Not signed in, or no project chosen            | [setup](references/setup.md)                  |
| 5    | A read failed because of the network           | Try again.                                    |

If `e2ectl` says a command or option from this skill is unknown, the skill and the CLI are from
different releases. Read `--help`, finish the job, then tell the user to run the installer again:
`curl -fsSL https://raw.githubusercontent.com/e2enetworks-oss/skills/main/scripts/install.sh | bash`

After two failed tries at the same step, stop and open [fix](references/fix.md). Do not keep trying
new plans or settings that cost money.
