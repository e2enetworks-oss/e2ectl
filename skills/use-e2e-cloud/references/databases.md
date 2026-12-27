# Databases on TIR

| The user needs                                          | Use                                                                              |
| ------------------------------------------------------- | -------------------------------------------------------------------------------- |
| A normal app database                                   | PostgreSQL                                                                       |
| Search by meaning over documents (RAG), recommendations | Vector database (Qdrant)                                                         |
| MySQL or MariaDB                                        | TIR does not have it. [MyAccount](myaccount-services.md#databases) does. Say so. |

Both are in Delhi and Chennai. TIR PostgreSQL comes with pgvector, so it can also search by meaning. For
a trial, or a few thousand documents, suggest that first: a vector database has at least three nodes.

## PostgreSQL

```bash
e2ectl tir database engine list
e2ectl tir database plan list
```

Work out the price: the plan per node per hour, plus storage per GB per month. Tell the user that
**stopping it does not stop the charge; only deleting it does**. Wait for a yes.

The user makes a password and saves it to a file only they can read. It needs 12 to 64 characters, with a
capital letter, a small letter, a digit and a symbol. You never see it:

```bash
e2ectl tir database create --name orders --db-version <db-version> --plan-id <plan-id> --disk 30 \
  --cidr <their-address> --admin-username admin --admin-password-file ./db-password --wait
```

- `--cidr` says which addresses may connect. Use the app server's and the user's own. Never `0.0.0.0/0`
  unless the user asks for it and knows that it means everyone.
- It can take up to 25 minutes. The disk can grow but not shrink.

Prove it works. `connect` shows the host, port and user, but no password:

```bash
e2ectl tir database connect <database-id>
```

The user runs `psql` with it and types the password. Test with `select 1`.

Change who may connect:

```bash
e2ectl tir database allowlist list <database-id>
e2ectl tir database allowlist update <database-id> --cidr 203.0.113.42 --cidr 198.51.100.0/24:office
```

`update` **replaces the whole list**. Include every address that should keep access.

Backups: take one before any risky change, and set a daily one for real data:

```bash
e2ectl tir database snapshot create <database-id> --name before-change --wait
e2ectl tir database snapshot schedule update <database-id> --cron "0 2 * * *" --retention 7
```

The time is Indian time. A restore makes a new database, which also bills, with an empty address list.

## Vector database

```bash
e2ectl tir vector-db plan list
```

It has at least 3 nodes, and **the price is per node**: show the total. Set the vector size to match the
embedding model, because it cannot be changed later. Find it in the model's documentation.

```bash
e2ectl tir vector-db create --name docs-index --plan-id <plan-id> --nodes 3 \
  --collection-name docs --vector-size 1024 --distance cosine --wait
```

The user gets the address and keys in their own terminal, or you save them to a private file:

```bash
(umask 077; e2ectl --json tir vector-db credential get <vector-db-id> > qdrant.json)
```

Use the read-only key in anything that only searches. Then use any Qdrant client over HTTPS on port 6333. Prove it: add one point, then search for it.

- Adding nodes cannot be undone, and old data does not move onto them by itself.
- Before a bulk change: `e2ectl tir vector-db snapshot create <vector-db-id> --wait`.
- A snapshot is deleted together with its database.

## Search over documents, end to end

1. Split the documents into parts of a few hundred words. Keep the source and page with each part.
2. Turn each part into a vector. Check [Token Factory](token-factory.md) for an embedding model first; else run one on an
   endpoint.
3. Store them. To answer a question, turn it into a vector, find the closest parts, and give those to a
   chat model with an instruction to answer only from them.
4. Test with ten real questions before adding everything.
