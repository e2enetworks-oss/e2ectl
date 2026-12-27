# MyAccount databases, load balancers and storage

## Databases

MySQL, MariaDB and PostgreSQL. `--type` is `sql` for MySQL, `maria` or `postgres`.

```bash
e2ectl myaccount dbaas list
e2ectl myaccount dbaas engine list --type sql
e2ectl myaccount dbaas plan list --type sql --db-version <version>
```

Show the price and wait for a yes. The user saves the first password to a file only they can read. It
needs 16 to 30 characters, with a capital letter, a small letter, a digit and one of `#?!@$%^&|,.:<>{}()`.

```bash
e2ectl myaccount dbaas create --name app-db --type sql --db-version <version> --plan "<plan>" \
  --database-name app --password-file ./db-password
```

- App on a node in the same private network? Add `--vpc-id <vpc-id> --no-public-ip`. This is the safest.
- Otherwise allow only the addresses that need it, one at a time:

```bash
e2ectl myaccount dbaas whitelist list <dbaas-id>
e2ectl myaccount dbaas whitelist add <dbaas-id> --ip 203.0.113.10
```

`e2ectl myaccount dbaas get <dbaas-id>` shows the address and port. The user connects with their usual
client and types the password. Test with `select 1`.

| The user wants                         | Do                                                                                                                          |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| A new password                         | `e2ectl myaccount dbaas reset-password <dbaas-id> --password-file ./new-password`. Apps lose access until they are updated. |
| No public access                       | `e2ectl myaccount dbaas public-ip detach <dbaas-id>`. Check first that nothing connects from outside.                       |
| Backups, stop, a bigger plan, replicas | Console only. Steps: `https://docs.e2enetworks.com/myaccount/database.md`                                                   |
| To delete it                           | `e2ectl myaccount dbaas delete <dbaas-id>`. Offer a copy of the data first.                                                 |

**Stopping a database does not stop its charge**, and nor does it for its replicas. Only deleting does.

**Cannot connect:** check the status, then the whitelist (the user's address may have changed), then the
address, port, user and password.

## Load balancers

`HTTP`, `HTTPS` or `BOTH` for websites and APIs. `TCP` for anything else. A powered-off load balancer is still
billed until it is deleted.

```bash
e2ectl myaccount lb list
e2ectl myaccount lb plan list
e2ectl myaccount node list
```

Servers are written `name:ip:port`, with the node's private address:

```bash
e2ectl myaccount lb create --name web-lb --plan <plan> --frontend-protocol HTTP \
  --backend-group-name web --backend-group-protocol HTTP \
  --backend-group-server web-1:192.168.1.1:8080 \
  --backend-group-server web-2:192.168.1.2:8080
```

- HTTPS needs a certificate that is already in MyAccount: `e2ectl myaccount ssl list`, then
  `--ssl-certificate-id <certificate-id>`.
- `TCP` also needs `--port`.
- For a private one: `--lb-type internal --vpc-id <vpc-id>`.
- It checks each web server by opening `/`. If a server is up but gets no traffic, open that path on it
  first.

Swap a server without downtime. Add the new one, test it, then remove the old one:

```bash
e2ectl myaccount lb backend server add <load-balancer-id> --backend-group-name web \
  --backend-group-server web-3:192.168.1.3:8080
e2ectl myaccount lb backend server remove <load-balancer-id> --backend-group-name web \
  --backend-group-server-name web-1
```

Add HTTPS to one that has only HTTP:

```bash
e2ectl myaccount lb update <load-balancer-id> --frontend-protocol BOTH \
  --ssl-certificate-id <certificate-id> --redirect-http-to-https
```

**Attaching a VPC to an existing public load balancer makes it private.** Never do this to a live one
without a clear yes.

## Object storage (EOS)

```bash
e2ectl myaccount eos bucket list
e2ectl myaccount eos bucket create my-bucket
```

An app needs an access key. The secret is shown only once, so save it to a private file:

```bash
(umask 077; e2ectl --json myaccount eos key create --name myapp > eos-key.json)
e2ectl myaccount eos key list
e2ectl myaccount eos access grant my-bucket --access-key <access-key> --role writer
```

Give the smallest role that works: `reader`, `writer` or `admin`. Take the access key, which is not
secret, from `key list`. Files are copied with an S3 tool such as `mc`; the user enters the secret when
the tool asks for it.

Deleting a bucket deletes every file in it.
