# Setup and deployment guide

This guide takes MailFlow from a zip file to a live HTTPS deployment with Google sign-in, Slack alerts, a private GitHub repository, and a recorded demo. Follow the parts in order. Commands are copy-paste ready. Anything in `ANGLE_BRACKETS` is yours to fill in.

Time budget for today (deadline 11:00 PM IST):

| Part | What | Time |
| --- | --- | --- |
| 1 | Local run (optional but recommended) | 20 min |
| 2-4 | Server, Docker, domain | 40 min |
| 5 | Google OAuth | 15 min |
| 6 | Slack app | 10 min |
| 7 | GitHub private repo | 10 min |
| 8 | Deploy and verify | 20 min |
| 9 | Record the demo | 30 min |
| 10 | Submit the form | 15 min |

Aim to submit by 9:30 PM. Portals slow down near deadlines.

---

## Part 1: Run it on your laptop (optional)

You need Node.js 22 or newer (`node -v`) and Docker Desktop.

```bash
unzip mailflow.zip && cd mailflow
docker compose up -d
```

Wait about 30 seconds for Elasticsearch, then:

```bash
cd backend
cp .env.example .env
```

Open `backend/.env` and replace the two secret lines with the output of:

```bash
openssl rand -hex 32        # paste as SESSION_SECRET
openssl rand -base64 32     # paste as ENCRYPTION_KEY
```

On Windows without OpenSSL, use Git Bash, which includes it, or run `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` and `...toString('base64')`.

```bash
npm install
npm run dev                 # terminal 1: API on http://localhost:4000
npm run dev:worker          # terminal 2
cd ../frontend && npm install && npm run dev     # terminal 3: http://localhost:3000
```

Open http://localhost:3000, click **Create an account**, and schedule an email to yourself. On first boot the API created two Ethereal mailboxes; open a sent email and click **Open in Ethereal** to see the delivered message.

Optional checks, which make good interview material:

```bash
cd backend
npm test
npm run test:e2e            # expects 28/28 checks passed
```

---

## Part 2: Get a server

You need one Linux VM with **4 GB RAM** (Elasticsearch alone wants about 1 GB), Ubuntu 24.04, and a public IP.

### Option A: Azure for Students (recommended, no credit card)

1. Go to https://azure.microsoft.com/free/students and sign up with your SRM email. You get USD 100 of credit.
2. In the portal, choose **Create a resource > Virtual machine**:
   - Resource group: new, `mailflow`
   - Name: `mailflow`
   - Region: Central India
   - Image: Ubuntu Server 24.04 LTS, x64
   - Size: **Standard_B2s** (2 vCPU, 4 GB)
   - Authentication: SSH public key. Let Azure generate a key pair, and download the `.pem` when prompted.
   - Inbound ports: allow **SSH (22), HTTP (80), HTTPS (443)**
3. Click **Review + create**, then **Create**.
4. Open the VM, go to **Overview**, and click the **DNS name: Not configured** link. Set a DNS name label such as `mailflow-raktim` and save. Your domain is now `mailflow-raktim.centralindia.cloudapp.azure.com`. This is free, stable and works with HTTPS, so Part 4 is already done.

### Option B: DigitalOcean (GitHub Student Pack credit)

Claim the credit at https://education.github.com/pack. Create a Droplet: Ubuntu 24.04, Basic, **4 GB / 2 vCPU**, region Bangalore, with SSH key authentication. In the firewall, allow ports 22, 80 and 443. Then use Part 4 for a domain.

---

## Part 3: Install Docker on the server

From your laptop:

```bash
chmod 400 ~/Downloads/mailflow_key.pem
ssh -i ~/Downloads/mailflow_key.pem azureuser@<SERVER_IP>
```

On the server:

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
exit
```

Log back in so the group change applies, then check:

```bash
ssh -i ~/Downloads/mailflow_key.pem azureuser@<SERVER_IP>
docker run --rm hello-world
```

Add 2 GB of swap as a safety net for Elasticsearch on a 4 GB machine:

```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

---

## Part 4: Domain

Skip this part if you used the Azure DNS label.

- **DuckDNS (free, 2 minutes):** sign in at https://www.duckdns.org, create a subdomain such as `raktim-mailflow`, and set its IP to your server's IP. Your domain is `raktim-mailflow.duckdns.org`.
- **Namecheap .me (free for a year via the Student Pack):** add an **A record** `@` pointing to your server IP.

Check it resolves before continuing: `ping <YOUR_DOMAIN>` should show your server IP.

From here on, `<YOUR_DOMAIN>` means that hostname, without `https://`.

---

## Part 5: Google OAuth

1. Open https://console.cloud.google.com, create a project named `MailFlow`, and select it.
2. Go to **APIs & Services > OAuth consent screen**. In newer consoles this is **Google Auth Platform**; click **Get started**.
   - App name: `MailFlow`. User support email: yours.
   - Audience: **External**.
   - Contact email: yours. Agree to the policy and create.
   - Do **not** upload a logo. A logo triggers Google's brand verification, which takes days.
3. Under **Branding** (or the consent screen page), add your domain to **Authorized domains**:
   - Azure: `mailflow-raktim.centralindia.cloudapp.azure.com`
   - DuckDNS: `raktim-mailflow.duckdns.org`
   - Your own domain: the bare domain
   If Google rejects the domain, use a Namecheap .me domain from Part 4 instead.
4. Under **Data access** (scopes): the defaults `openid`, `.../auth/userinfo.email` and `.../auth/userinfo.profile` are all MailFlow needs. These are non-sensitive, so no verification is required.
5. Under **Audience**, click **Publish app** and confirm, so the status reads **In production**. This matters: in Testing mode only listed test users can sign in, and the reviewers' Google accounts would be rejected.
6. Go to **Clients** (or **Credentials > Create credentials > OAuth client ID**):
   - Application type: **Web application**. Name: `MailFlow web`.
   - Authorized redirect URIs: `https://<YOUR_DOMAIN>/api/auth/google/callback`
   - For local testing, also add `http://localhost:3000/api/auth/google/callback`
   - Create, then copy the **Client ID** and **Client secret**.

---

## Part 6: Slack app

1. Open https://api.slack.com/apps, click **Create New App > From scratch**, name it `MailFlow Alerts`, and pick your workspace. Create a free workspace first if you don't have one.
2. Go to **OAuth & Permissions**:
   - Redirect URLs: add `https://<YOUR_DOMAIN>/api/integrations/slack/callback` and save.
   - Scopes > Bot Token Scopes: add **`incoming-webhook`**.
3. Go to **Manage Distribution**, tick the checklist items, and click **Activate Public Distribution**. Without this, only your own workspace can connect, and reviewers testing with theirs would get an error.
4. Go to **Basic Information** and copy the **Client ID** and **Client Secret**.

Slack requires HTTPS redirect URLs, so Slack connect works on the deployed site, not on plain `http://localhost`.

---

## Part 7: Private GitHub repository

1. Create a new repository on GitHub: name `mailflow`, visibility **Private**, with no README (we already have one).
2. On your laptop, in the unzipped `mailflow` folder:

```bash
git init -b main
git add .
git commit -m "MailFlow: email scheduler with BullMQ, rate ledger, Slack alerts and dashboard"
git remote add origin https://github.com/RaktimChandra/mailflow.git
git push -u origin main
```

Check that no `.env` file was pushed; `.gitignore` excludes them.

3. Invite the reviewers: **Settings > Collaborators > Add people**. Add **`mitrajit`** and **`Yadav036`**.
4. Open the **Actions** tab. The CI workflow runs type checks, tests, the end-to-end suite and both builds. A green check on the repo is worth having before reviewers look.

---

## Part 8: Deploy

Copy the project to the server. Either clone your private repo (GitHub will ask for a personal access token as the password), or upload the zip from your laptop:

```bash
scp -i ~/Downloads/mailflow_key.pem mailflow.zip azureuser@<SERVER_IP>:~
ssh -i ~/Downloads/mailflow_key.pem azureuser@<SERVER_IP>
sudo apt-get install -y unzip && unzip mailflow.zip && cd mailflow
```

Create the production settings:

```bash
cp .env.example .env
nano .env
```

Fill in:

| Key | Value |
| --- | --- |
| `APP_DOMAIN` | `<YOUR_DOMAIN>` |
| `MYSQL_ROOT_PASSWORD`, `MYSQL_PASSWORD` | output of `openssl rand -hex 24` (two different values) |
| `SESSION_SECRET` | `openssl rand -hex 32` |
| `ENCRYPTION_KEY` | `openssl rand -base64 32` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | from Part 5 |
| `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET` | from Part 6 |
| `BULL_BOARD_PASSWORD` | a long password you will share in the form |
| `MAX_EMAILS_PER_HOUR_PER_SENDER` | `10` on the hosted demo, so reviewers can see throttling with a small CSV (see note) |

Note: the production default is 200 per hour. A lower limit on the public demo is a deliberate choice so the rate limiting is visible. Say so in the form's notes field.

Start everything:

```bash
docker compose -f docker-compose.prod.yml up -d --build
```

The first build takes 5-8 minutes. Then:

```bash
docker compose -f docker-compose.prod.yml ps                  # all services Up; api healthy
docker compose -f docker-compose.prod.yml logs api | tail -20
curl -s https://<YOUR_DOMAIN>/api/health
```

Health should report `"status":"ok"` with `mysql`, `redis` and `elasticsearch` all `true`. Caddy obtains the HTTPS certificate automatically on the first request. If `https://` fails in the first minute, wait and retry.

Verify end to end in a browser:

1. `https://<YOUR_DOMAIN>`: the login page loads over HTTPS.
2. **Login with Google**: your name and avatar appear in the sidebar.
3. **Connect Slack** in the sidebar, pick a channel, and you are returned with "Slack connected" (the channel also receives a welcome message). Click **Send test**.
4. Compose to 15 addresses (a CSV works), then **Send now**. With the limit at 10, the first 10 send, the rest show **Rate limited**, and Slack receives "Sender hourly limit reached".
5. `https://<YOUR_DOMAIN>/admin/queues`, signed in with `admin` and your Bull Board password, shows delayed and completed jobs.
6. Open a sent email and click **Open in Ethereal** to see the real delivered message.
7. Visit `https://<YOUR_DOMAIN>/api/docs` for the API reference.

Useful operations:

```bash
docker compose -f docker-compose.prod.yml logs -f worker                 # watch sends live
docker compose -f docker-compose.prod.yml restart worker                 # graceful restart demo
docker kill --signal=SIGKILL mailflow-worker-1                           # hard crash demo
docker compose -f docker-compose.prod.yml up -d                          # bring it back
docker compose -f docker-compose.prod.yml up -d --scale worker=3         # multiple workers
docker compose -f docker-compose.prod.yml exec api node dist/cli/reindex.js    # rebuild search
docker compose -f docker-compose.prod.yml exec api node dist/cli/simulate-load.js --emails 1000 --limit 200 --gap 2000
```

Updating after a code change:

```bash
git pull          # or upload a new zip
docker compose -f docker-compose.prod.yml up -d --build
```

Scheduled emails survive this: jobs live in Redis with AOF, and the reconciler checks every pending email on boot.

---

## Part 9: Record the demo

Follow [DEMO_SCRIPT.md](DEMO_SCRIPT.md). Record with Loom (free, 5-minute limit on the free plan, which fits) or OBS, then upload to Drive with "Anyone with the link can view".

For the recording only, you can shorten the window so a rollover happens on camera. In `.env` on the server set `RATE_LIMIT_WINDOW_MS=60000` and `MAX_EMAILS_PER_HOUR_PER_SENDER=5`, then run `docker compose -f docker-compose.prod.yml up -d`. Say in the video that the window is shortened for the demo. Set it back afterwards.

---

## Part 10: Submit

The ClickUp form: https://forms.clickup.com/9005062261/f/8cbwp3n-8876/6NNNJ92DV93PQTAYST

Checklist before you open it:

- [ ] Private repo link; both `mitrajit` and `Yadav036` invited (the invitations show as pending until accepted, which is fine)
- [ ] Hosted URL works in an incognito window, and Google login works with an account other than yours
- [ ] Bull Board URL plus username and password, in the notes field
- [ ] Demo video link opens without sign-in (test it in incognito)
- [ ] Resume PDF and cover letter PDF
- [ ] CGPA, attendance, LinkedIn, duration, joining time answered accurately
- [ ] Plagiarism declaration read carefully and answered truthfully

---

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| Google says `redirect_uri_mismatch` | The redirect URI in Google Cloud must equal `https://<YOUR_DOMAIN>/api/auth/google/callback` exactly: https, no trailing slash, same domain as `APP_DOMAIN` |
| Google says "Access blocked" or "app not verified" for others | The app is still in Testing; publish it (Part 5, step 5) |
| Login page shows "Google sign-in is not configured" | `GOOGLE_CLIENT_ID` or `GOOGLE_CLIENT_SECRET` is empty in `.env`; fix it and rerun `up -d` |
| Slack: "invalid_team_for_non_distributed_app" | Activate Public Distribution (Part 6, step 3) |
| Slack: "bad_redirect_uri" | The Slack Redirect URL must match `https://<YOUR_DOMAIN>/api/integrations/slack/callback` |
| HTTPS certificate not issued | DNS must point at the server and ports 80 and 443 must be open; check `docker compose -f docker-compose.prod.yml logs caddy` |
| `elasticsearch` keeps restarting | Out of memory: use a 4 GB VM and add swap (Part 3). The app still works without it, and search falls back to MySQL |
| No senders in the From menu | The server could not reach Ethereal on first boot. Check `logs api`; restart the api once the network is fine, or set `SMTP_SENDERS` |
| API exits at start with "Invalid environment configuration" | The message names the exact variable to fix |
| Emails stay "Scheduled" forever | The worker is not running: `docker compose -f docker-compose.prod.yml ps worker` and check its logs |
