# Deployment & Operations Guide

Audience: **Administrators and system installers**.

## Prerequisites

On the machine running the daily scheduled build (for example, a Synology NAS or Linux server):

- **Node.js** `>= 22.0.0` and **npm**
- **rsync** and an **OpenSSH** client (`ssh`)
- Network access to `https://raw.githubusercontent.com/dp247/Freeview-EPG/master/epg.xml`
- SSH key-based access to the destination static web host

## Configuration (`.env`)

Copy `.env.example` to `.env` in the repository root and set your values:

```dotenv
# Site configuration
SITE_URL=https://whatsonwhere.pomeroy.me
SITE_BASE=/

# EPG data source
EPG_URL=https://raw.githubusercontent.com/dp247/Freeview-EPG/master/epg.xml

# Deployment (rsync over SSH)
DEPLOY_HOST=your-web-host.example.com
DEPLOY_USER=deploy
DEPLOY_PATH=/var/www/whatsonwhere/
DEPLOY_SSH_KEY=/var/services/homes/admin/.ssh/id_ed25519
DEPLOY_SSH_PORT=22
```

> **Note:** `.env` is gitignored so credentials and host details are never committed.

Ensure your SSH key has strict permissions (`chmod 600 /path/to/id_ed25519`) and that the destination host key is already trusted in `~/.ssh/known_hosts` (run a one-time `ssh` connection as the task user to accept the host key).

## Synology NAS Task Scheduler Setup

1. Clone the repository onto the NAS (e.g. `/volume1/docker/whatsonwhere` or `/volume1/homes/admin/whatsonwhere`) and run `npm install`.
2. Create and populate `.env` in that directory.
3. Open **Control Panel → Task Scheduler → Create → Scheduled Task → User-defined script**.
4. **General:** Give it a name (e.g. `What's On Where Daily Update`) and select the user whose `~/.ssh/known_hosts` and SSH key are configured.
5. **Schedule:** Run **Daily** at a convenient time (for example, `05:30` UTC/local, after the overnight Freeview-EPG refresh).
6. **Task Settings → Run command:**

   ```sh
   export PATH="/usr/local/bin:$PATH"
   /bin/sh /volume1/path/to/whatsonwhere/scripts/daily-update.sh >> /volume1/path/to/whatsonwhere/daily-update.log 2>&1
   ```

   _(Adjust `/usr/local/bin` if your Node.js binary is installed elsewhere, e.g. `/var/packages/Node.js_v22/target/usr/local/bin`.)_

## Standard Linux Cron Example

```cron
30 5 * * * /bin/sh /opt/whatsonwhere/scripts/daily-update.sh >> /var/log/whatsonwhere.log 2>&1
```

## Windows PowerShell

For local testing or Windows Task Scheduler (requires `rsync` on `PATH`, e.g. via cwRsync or WSL):

```powershell
powershell -ExecutionPolicy Bypass -File C:\dev\whatsonwhere\scripts\daily-update.ps1
```

## Failure Behaviour & Troubleshooting

- **Download or XML failure:** `scripts/fetch-epg.mjs` writes to a temporary directory first and only swaps `public/data/` on success. If downloading or parsing fails, `daily-update.sh` exits non-zero **before** `astro build` or `rsync` runs, leaving the live website untouched.
- **Permission denied on `rsync`:** Verify `DEPLOY_USER` has write access to `DEPLOY_PATH` on the remote web server and `DEPLOY_SSH_KEY` has `0600` permissions.
- **Stale schedule notice on site:** If a daily run fails for more than a day, the website automatically falls back to the earliest available date in the existing data and displays a notice showing when the schedule was last updated.
