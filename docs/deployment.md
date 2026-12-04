# Deployment & Operations Guide

Audience: **Administrators and system installers**.

## Deployment Model

**What's On Where** splits deployment into two independent steps so the daily automated job on a Synology NAS never needs to compile or run native Astro build binaries (`sharp`, `rolldown`, `lightningcss`):

1. **Static site shell (run from your development PC when code/UI changes):**
   Builds the Astro HTML, CSS, and JS into `dist/` and syncs it to your web host (excluding `data/`).
2. **Daily EPG data updates (run daily on your Synology NAS):**
   Installs only the pure-JavaScript runtime dependency (`fast-xml-parser`) via `npm ci --omit=dev`, fetches `epg.xml`, generates `public/data/`, and syncs **only** `data/` to your web host via `rsync`.

## Configuration (`.env`)

Copy `.env.example` to `.env` in the repository root on **both** your development PC and your Synology NAS:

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
DEPLOY_SSH_KEY=/path/to/id_ed25519
DEPLOY_SSH_PORT=22

# Analytics (optional)
# PLAUSIBLE_SCRIPT_URL=https://plausible.pomeroy.me/js/pa-your-site-id.js
```

> **Note:** `.env` is gitignored so credentials and host details are never committed. Set `PLAUSIBLE_SCRIPT_URL` to an `https://` script URL on your development PC when you want Plausible Analytics included in the static build; omit or leave it blank to disable analytics.

Ensure your SSH key has strict permissions (`chmod 600 /path/to/id_ed25519`) and that the destination host key is already trusted in `~/.ssh/known_hosts` (run a one-time `ssh` connection as the task user to accept the host key).

---

## Step 1: Deploy the Static Site (from Windows / Dev PC)

Run this once on initial setup and whenever you make UI or code changes:

- **Windows PowerShell** (requires `rsync` on `PATH`, e.g. via cwRsync, Git for Windows, or WSL):
  ```powershell
  powershell -ExecutionPolicy Bypass -File .\scripts\deploy-site.ps1
  ```
- **Linux / macOS:**
  ```sh
  ./scripts/deploy-site.sh
  ```

This runs `npm run build` and `rsync -az --delete --exclude='data/' dist/ ...` so the live `data/` directory on your web server is preserved.

---

## Step 2: Daily EPG Data Updates (on Synology NAS)

### Prerequisites on the NAS

- **Node.js** `>= 22.18.0` (required for native `.ts` import in `fetch-epg.mjs`; the bundled `npm 10.9.9` works cleanly with `npm ci --omit=dev`)
- **rsync** and **OpenSSH** (`ssh`)
- Outbound HTTPS access to `https://raw.githubusercontent.com/dp247/Freeview-EPG/master/epg.xml`

### Initial NAS Setup

```sh
git clone <repository-url> /volume1/deployments/whatsonwhere
cd /volume1/deployments/whatsonwhere
npm ci --omit=dev
cp .env.example .env
# Edit .env with your DEPLOY_* settings and NAS path to your SSH key
```

> **Important:** Always use `npm ci --omit=dev` on the NAS. This installs only `fast-xml-parser` (pure JavaScript, zero native binaries, zero `Illegal instruction` errors on older NAS CPUs).

### Synology DSM Task Scheduler Setup

1. Open **Control Panel → Task Scheduler → Create → Scheduled Task → User-defined script**.
2. **General:** Name it (e.g. `What's On Where Daily Data`) and select the user whose `~/.ssh/known_hosts` and SSH key are configured.
3. **Schedule:** Run **Daily** at a convenient time (e.g. `05:30` local time, after the overnight Freeview-EPG refresh).
4. **Task Settings → Run command:**

   ```sh
   export PATH="/usr/local/bin:$PATH"
   /volume1/deployments/whatsonwhere/scripts/daily-update.sh >> /volume1/deployments/whatsonwhere/daily-update.log 2>&1
   ```

   _(Adjust `/usr/local/bin` if your Node.js binary is installed elsewhere, e.g. `/var/packages/Node.js_v22/target/usr/local/bin`.)_

### Standard Linux Cron Example

```cron
30 5 * * * /opt/whatsonwhere/scripts/daily-update.sh >> /var/log/whatsonwhere.log 2>&1
```

---

## Failure Behaviour & Troubleshooting

- **Download or XML failure:** `scripts/fetch-epg.mjs` writes to a temporary directory first and only swaps `public/data/` on success. If downloading or parsing fails, `daily-update.sh` exits non-zero **before** `rsync` runs, leaving the live website untouched.
- **Permission denied on `rsync`:** Verify `DEPLOY_USER` has write access to `DEPLOY_PATH` on the remote web server and `DEPLOY_SSH_KEY` has `0600` permissions.
- **Stale schedule notice on site:** If a daily run fails for more than a day, the website automatically falls back to the earliest available date in the existing data and displays a notice showing when the schedule was last updated.

## Recommended Web Server Headers (Nginx / Static Host)

To ensure returning visitors always see fresh daily schedules and strong browser security:

- **`/data/index.json`:** `Cache-Control: no-cache` (revalidates on each visit; `days/*.json` requests are already cache-busted with `?v=<generatedAt>`).
- **Security headers:**
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: no-referrer`
  - `Strict-Transport-Security: max-age=31536000; includeSubDomains`
  - `Content-Security-Policy` (without analytics):
    `default-src 'self'; img-src 'self' https:; style-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`
  - `Content-Security-Policy` (with `PLAUSIBLE_SCRIPT_URL` enabled — replace `https://<plausible-host>` with your Plausible origin, e.g. `https://plausible.pomeroy.me`, so both the external script, its inline initialisation stub, and event requests in `connect-src` are permitted):
    `default-src 'self'; img-src 'self' https:; style-src 'self'; script-src 'self' https://<plausible-host> 'sha256-Ebt84R/xi8miDnxS/0/bkTjVgDRKQpWS1eI09TLbNkg='; connect-src 'self' https://<plausible-host>; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`
