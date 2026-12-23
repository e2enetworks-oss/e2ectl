# TIR Load Balancers

## What This Command Group Does

`e2ectl load-balancer` creates a web (HTTP/HTTPS) load balancer that spreads traffic across
backend pools: VMs, model endpoints or Auto Scaling Groups. Every load balancer gets an HTTPS address
on an E2E domain and a public IP. You can add your own domain, read its logs and metrics, attach
security groups and alerts, and run it on two instances (HA) so one can fail.

A load balancer is billed by the hour per instance from the moment it first runs until it is deleted.
HA runs two instances, so it doubles the rate. Certificates, custom domains, backend groups, rules,
security groups, logs, metrics and alerts add no charge of their own.

## Before You Start

- Load balancers are offered in Delhi and Chennai.
- Set the TIR context once with `e2ectl account list`, `e2ectl project list` and
  `e2ectl configure`, or pass `--account-id`, `--project-id` and `--location` on each command.
- Your TIR role needs permission to create load balancers in the project.
- Pick a plan from `e2ectl load-balancer plan list`.
- For VM backends, have a ready VM id from `e2ectl vm list`. For model endpoints, a ready
  endpoint id from `e2ectl endpoint list`. For an Auto Scaling Group, a running group id from
  `e2ectl autoscale-group list`.
- For your own domain outside Chennai, have a certificate for it (see Use Your Own Domain).

## Choose A Plan

```bash
e2ectl load-balancer plan list
```

Each plan is a capacity tier: the requests per second and the simultaneous connections it serves.
The `Plan ID` column is the hourly price id that `--plan-id` takes. The committed column lists each
committed price with its id and term. Prices are per instance; with HA you pay for two.

## Create A Load Balancer

```bash
e2ectl load-balancer create --name web --plan-id <plan-id> --wait
```

- `--name` is lowercase letters, digits and hyphens, starting with a letter, up to 50 characters,
  and unique in the project.
- HA (two instances) is the default; `--no-ha` runs one.
- Clients connect over HTTPS by default. Pass `--protocol http --protocol https` for both; HTTP then
  redirects to HTTPS unless you add `--no-redirect-http`.
- `--connection-timeout`, `--client-timeout`, `--server-timeout` and `--keep-alive-timeout` are in
  seconds and default to 60.
- `--security-group-id` attaches a security group at create. A new load balancer accepts traffic
  from anyone; the first security group closes that, so make sure the group lets in the ports the
  load balancer listens on (443, and 80 when HTTP is on); the command warns about each one it does
  not.

A new load balancer is `initializing` while it gets its address. `--wait` waits until it is
`running` and prints each stage on stderr; the default `--wait-timeout` is 15m. A first launch that
fails is not billed: delete it and create a new one.

An hourly create does not ask first. A committed plan charges its whole term once, when the load
balancer first serves, and is not refunded, so it asks first (`--force` skips the question):

```bash
e2ectl load-balancer create --name web --plan-id <plan-id> --billing-type committed \
  --committed-plan-id <committed-plan-id> --post-commit-behavior auto-renew
```

`--plan-id` is always the plan's hourly price id; `--committed-plan-id` is a committed price of the
same plan. `--post-commit-behavior` says what happens when the term ends: `auto-renew` (the
default), `hourly` or `delete`.

## Add Backend Groups

A backend group is a named pool of one kind of backend. A new load balancer takes groups while it is
still starting.

```bash
e2ectl load-balancer backend-group create 9001 --name default-pool --protocol http --port 8080 \
  --vm-id 501 --vm-id 502
e2ectl load-balancer backend-group create 9001 --name llm --endpoint-id 61
e2ectl load-balancer backend-group create 9001 --name pool --port 80 --autoscale-group-id 21
```

- `--vm-id`, `--endpoint-id` and `--autoscale-group-id` take `<id>[:port[:weight]]` and repeat. The
  port defaults to the group's `--port` and the weight to 1. A group holds one kind only, and the
  same backend on the same port only once.
- An Auto Scaling Group is followed as it scales; you do not list its VMs.
- `--protocol` is `http` (the default), `https` or `grpc`. `--algorithm` is `round-robin` (the
  default), `least-connection` or `source-ip-hash`.
- The health check defaults to an HTTP request to `/` every 10 seconds that expects 200. Change it
  with `--health-check-protocol` (`tcp` or `http`; `tcp` or `grpc` for a gRPC group),
  `--health-check-path`, `--health-check-status-codes`, `--health-check-interval`,
  `--health-check-timeout`, `--healthy-threshold` and `--unhealthy-threshold`.
- `--request-timeout` defaults to 300 seconds, long enough for inference; `--retry-attempts`
  defaults to 0.

`backend-group update` changes only what you pass; health check settings you leave out keep their
current values. A member flag replaces every member. A new `--port` moves the members that used the
group port with it. A VM that is deleted after it was added makes that backend answer 503, and a
group change can show as applied before the load balancer picks it up; check `backend-group get`.

`backend-group delete` asks first and refuses a group that a rule still forwards to.

In `--json`, each backend in `targets` names its source with `vm_id`, `endpoint_id` or
`autoscale_group_id`; script against those. `resource_ref` is the load balancer's own name for the
backend, kept so a backend whose VM or group no longer exists can still be told apart; it is not an
id that other commands take.

## Route Traffic

Rules send matching requests to one or more backend groups. Add rules once the load balancer is
`running`.

```bash
e2ectl load-balancer rule create 9001 --name catch-all --forward 7001
e2ectl load-balancer rule create 9001 --name api-v2 --path /api/v2 --path-type prefix \
  --forward 7002:90 --forward 7003:10
```

- A rule with no conditions matches every request.
- `--path` with `--path-type prefix|exact|regex`, `--method` (any of the listed methods),
  `--header name=value`, `--header-regex name=value`, `--header-present name`, `--query-param name=value`
  and `--query-param-regex name=value` are conditions. Conditions of different kinds must all match.
- `--forward <group-id>[:weight]` repeats. Weights are relative (90 and 10 send about 90% and 10%);
  give every `--forward` a weight or none for an even split.
- All groups in one rule use the same protocol.
- `--priority` breaks ties between equally specific rules; lower wins.

`rule update` keeps what you leave out; each condition kind you pass replaces that kind, and
`--clear-conditions` makes the rule match everything. `rule delete` asks first.

## Use Your Own Domain

The E2E address keeps working. Add your own domain after the load balancer has been running:

```bash
e2ectl load-balancer domain add 9001 --domain api.example.com
e2ectl load-balancer domain get 9001 --wait
```

Point your domain at the load balancer with a CNAME record to the `cname_target` that
`domain add` and `domain get` show.

- In Chennai a free certificate is the default. It needs HTTP on port 80, so a load balancer that
  serves only HTTPS turns HTTP on (redirected to HTTPS); `domain add` asks first.
- The free certificate is requested only when `domain get` sees your CNAME. A domain that waits on
  DNS does not move on by itself: run `domain get`, or `domain get --wait`, after the CNAME is live.
- Elsewhere, upload a certificate and attach it:

```bash
e2ectl load-balancer certificate create --name star-example --cert-file ./chain.pem \
  --private-key-file ./key.pem
e2ectl load-balancer domain add 9001 --domain api.example.com --cert-mode upload \
  --certificate-id 41
```

The status is `pending_dns` (waiting for your CNAME), `issuing` (the certificate is on its way),
`active` or `failed` (with the reason). A second `domain add` replaces the first and asks first.
`domain remove` removes the domain and asks first.

Certificates are shared by the whole project. The private key is read from `--private-key-file`
(or `-` for stdin), or asked for without echo in a terminal, and is never shown again.
`certificate list` shows each certificate's domains, expiry and the load balancers using it;
`certificate delete` refuses one that is in use.

## Keep It Healthy

```bash
e2ectl load-balancer metric list 9001 --interval 1h
e2ectl --json load-balancer metric get 9001 --metric request_count --interval 3h
e2ectl load-balancer log list 9001 --lines 200 --filter 503
```

- `metric list` prints the current value of every metric: requests and rate-limited requests per
  second, connections, data in and out, latency, error, success and throttle rates, CPU and healthy
  backends. `metric get` prints the latest value; `--json` has the series.
- `--interval` is `5m`, `15m`, `30m`, `1h`, `3h`, `6h` or `12h`.
- `log list` is a snapshot of the load balancer's own output, not a live tail. Use `--lines` or
  `--seconds`, and `--filter` to keep matching lines.

Alerts are created with `e2ectl alert create --resource-type load-balancer`. Attach them with:

```bash
e2ectl load-balancer alert attach 9001 --alert-id 301
e2ectl load-balancer alert list 9001
```

A new load balancer already carries a few default alerts once it is running.

## Scale Capacity And HA

```bash
e2ectl load-balancer upgrade 9001 --plan-id <plan-id>
e2ectl load-balancer upgrade 9001 --no-ha
```

The load balancer must be `running` and hourly. It is billed at the new rate from now; the time so
far is billed at the old rate. It asks first and shows the new rate (`--force` skips the question);
an HA change also moves traffic as instances change. The plan of a committed load balancer is fixed until its term
ends. `update --name` renames a load balancer.

## Lock It Down

```bash
e2ectl load-balancer security-group attach 9001 --security-group-id 12
e2ectl load-balancer security-group list 9001
```

A load balancer starts open to anyone on its ports. The first security group closes that, so it must
let in the ports the load balancer listens on (443, and 80 when HTTP is on), or public traffic
stops; the command warns about each one it does not. Detaching the
last group opens the load balancer to anyone again, and `security-group detach` says so when it asks.

## Delete

```bash
e2ectl load-balancer delete 9001 --wait
```

`delete` asks you to type the load balancer name, as the console does (any other answer cancels),
and removes the listeners, backend groups and rules. The load balancer keeps
billing until deletion finishes, which `--wait` waits for (default 10m). Its status does not change
while it is being deleted. Running `delete` again while it is deleting is reported as possibly
already deleting; check `get` in a minute. Deleting one that is still starting can still bill if it
reaches `running` first, so check `get` and your usage.

## Troubleshooting

- `TIR_FORBIDDEN`: your role does not allow this in the project; ask a project Owner or Admin.
- `TIR_NOT_FOUND`: the id is not in this project and location; check `--project-id` and
  `--location`, and `e2ectl load-balancer list`.
- `TIR_LOAD_BALANCER_NAME_TAKEN`: pick another name.
- `TIR_LOAD_BALANCER_PLAN_NOT_OFFERED`: pass an hourly plan id from `plan list` for this location.
- `TIR_NOT_RUNNING`: rules and alerts need a running load balancer; most other changes need one that
  has been running.
- `TIR_LOAD_BALANCER_IN_USE`: a rule still forwards to that backend group.
- `TIR_LOAD_BALANCER_DOMAIN_TAKEN`: another load balancer serves that domain.
- `TIR_LOAD_BALANCER_CERT_IN_USE`: remove the custom domain that uses the certificate first.
- `TIR_WAIT_TIMEOUT`: the load balancer is still starting or deleting; check it with `get`.
- `TIR_LOAD_BALANCER_NOT_SUPPORTED`: the row is a legacy load balancer or a network (TCP) load balancer,
  which these commands only read.
- `TIR_LOAD_BALANCER_COMMITTED`: the plan of a committed load balancer is fixed until its term ends.
- `TIR_LOAD_BALANCER_INVALID`: E2E refused a value, for example an unchanged plan and instance count,
  or a committed plan and end-of-term choice that do not match; the message says which.
- `TIR_LOAD_BALANCER_PROTOCOL_MIX`: every group a rule forwards to must use the same protocol.
- `TIR_LOAD_BALANCER_SECURITY_GROUP_FAILED`: the security group change did not complete; list the
  groups again, as some may be attached.
- `TIR_LOAD_BALANCER_ALERT_MISMATCH`: pick an alert from `alert list --resource-type load-balancer`.
- `TIR_LOAD_BALANCER_DOMAIN_FAILED`: the certificate for the domain could not be issued; the message
  gives the reason.
- `TIR_LOAD_BALANCER_FAILED`: the load balancer failed to start; a failed first launch is not billed.
- `TIR_INSUFFICIENT_CREDIT`: add credit in the TIR console, then run the command again.
- `TIR_WRITE_UNCERTAIN`: the change may have gone through; check `get` before running it again.
