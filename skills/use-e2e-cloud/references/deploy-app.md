# Put an app on a server

The same steps work on a TIR VM and on a MyAccount node. You need the address, SSH access as `root`, and
ports 80 and 443 open: [TIR](vm-and-kubernetes.md#vm), [MyAccount](myaccount-nodes.md#network).

## 1. Look before you change anything

On the user's computer, read the project: `package.json`, `requirements.txt`, `go.mod`, `Dockerfile`.
On the server:

```bash
ssh root@<address> 'cat /etc/os-release; ss -tlnp; ls /etc/nginx/sites-enabled /var/www; docker ps'
```

If something already runs there, tell the user and leave it alone. Do not remove another site's
configuration or take its port.

| The project                             | How to run it                                          |
| --------------------------------------- | ------------------------------------------------------ |
| Has a `Dockerfile` or a compose file    | Docker, with `restart: unless-stopped`                 |
| React, Vue, Svelte, or any static site  | Build on the user's computer, upload the result, nginx |
| Next.js with a server, Express, Fastify | Node.js as a system service, nginx in front            |
| FastAPI, Django, Flask                  | Virtual environment, system service, nginx in front    |
| Go, Rust                                | Build for Linux, upload one file, system service       |

Say your plan in two or three lines and get a yes.

## 2. Copy the code

```bash
rsync -az --exclude .git --exclude node_modules --exclude .env ./ root@<address>:/var/www/<app>/
```

Do not copy `.env` along with the code, and do not delete files on the server to make the two match.
Settings and passwords go in their own file, readable by root only:

```bash
scp ./production.env root@<address>:/etc/<app>.env
ssh root@<address> 'chmod 600 /etc/<app>.env'
```

## 3. Run it as a service

It must start again after a crash and after a reboot. Write this file locally, then copy it to
`/etc/systemd/system/<app>.service`:

```ini
[Unit]
Description=<app>
After=network-online.target
Wants=network-online.target

[Service]
User=<app>
WorkingDirectory=/var/www/<app>
EnvironmentFile=/etc/<app>.env
ExecStart=<full path and command>
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

Make a user for the app with `useradd --system <app>`, and do not run the app as root. It listens on
`127.0.0.1`; only nginx is open to the internet.

```bash
ssh root@<address> 'systemctl daemon-reload && systemctl enable --now <app>'
ssh root@<address> 'systemctl status <app> --no-pager'
```

If it does not start, `journalctl -u <app> -n 50 --no-pager` shows why.

## 4. nginx and HTTPS

Put the site in its own file, `/etc/nginx/sites-available/<app>`, and link it from `sites-enabled`. Always
run `nginx -t` before `systemctl reload nginx`. For an app, pass requests on to its port and send the
`Host`, `X-Forwarded-For` and `X-Forwarded-Proto` headers. For a static site, set `root`, and send unknown
paths to `index.html` if the app does its own routing.

For HTTPS the domain must already point to this server. Check, then ask for the user's email address, which
goes to Let's Encrypt:

```bash
dig +short <domain>
ssh root@<address> 'certbot --nginx -d <domain> --non-interactive --agree-tos -m <email> --redirect'
```

If certbot fails, say why. Do not swap in a self-signed certificate: visitors would see a warning.

## 5. Prove it, then finish

```bash
curl -sS -o /dev/null -w '%{http_code}\n' https://<domain>/
```

Test from the user's computer, not from the server. Open the real page, not only the status code. Then tell
the user the address, where the files, logs and settings are, how to update it, and what the server costs.

**Updating a live app:** keep the old version in a second folder, switch, test, and switch back if it
fails.
