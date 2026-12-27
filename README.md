<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-wordmark-dark.svg">
    <img src="docs/logo-wordmark-light.svg" alt="ArrHub" width="360">
  </picture>
</p>

<p align="center"><b>English</b> · <a href="README.hr.md">Hrvatski</a></p>

![ArrHub](docs/screenshot.png)

![Docker control](docs/docker.png)

![Poster wall](docs/theme-posters.png)

![Service icons on cards](docs/card-icons.png)

![Neon theme](docs/theme-neon.png)

![Pastel Lavender theme](docs/theme-pastel-lavender.png)

![Pastel Peach theme](docs/theme-pastel-peach.png)

One web dashboard for **Radarr, Sonarr, NZBGet, qBittorrent, Seerr, Prowlarr and Bazarr**.
A small Node.js server (no dependencies, Node 18+) keeps API keys and passwords on the server side
and proxies the calls, so the browser never sees secrets and there are no CORS problems.

## Features
- **Overview** – status of every service, versions, speeds, free space, health warnings, active downloads and upcoming releases
- **Downloads** – qBittorrent, one or more servers (filter by server and state, pause/start, delete with or without files, alternative speed limits),
  NZBGet (pause/resume per item and globally, delete), Radarr/Sonarr queues (remove + blocklist)
- **Requests (Seerr)** – user requests with poster, seasons and status, filters (pending, all, processing, available, declined),
  approve, decline and delete. The pending count is also shown on the Overview. Works with Overseerr and Jellyseerr too.
- **Links to every service** – each card has a ↗ button that opens the service's own web UI in a new tab. By default it uses the service URL; in Settings you can set a separate public link per service (e.g. your reverse-proxy address)
- **Self-signed certificates** – for a service on `https://` with a self-signed or locally signed certificate, tick *Accept self-signed certificate* in Settings. Verification is skipped only for that service's address; everything else (e.g. the GitHub update check) still verifies certificates
- **Prowlarr** – indexers enabled and failing, searches and grabs in the last 24 h, connected apps and health warnings; *Test indexers* and *Sync apps* buttons; search and grab history
- **Bazarr** – missing subtitles for episodes and movies, providers paused by Bazarr (e.g. after too many requests) and health warnings; *Search missing* starts Bazarr's search; history of downloaded, upgraded and synced subtitles
- **Offline mode** – Settings → *Network*: ArrHub then talks only to your services – no update check, no images from TMDB/TVDB; posters come from Radarr/Sonarr and Seerr's image cache (also `ARRHUB_OFFLINE=true`)
- **Live header** – every tab shows download and upload speed, each with its own graph of the last minutes, and the free space where your download clients save
- **Docker control** – every container on one or more Docker servers with state, health, CPU/RAM and update status; start, stop, restart, delete, logs and one-click updates with automatic rollback, a **compose editor** for pasting a `docker-compose.yml` and starting it, and cleanup of unused images (see [Docker control](#docker-control))
- **Glass layout** – menu on the left and a frosted, 70 % transparent glass frame behind the cards, so the dynamic background shows through; on phones the menu opens with ☰
- **Logs** – read ArrHub's own log and the logs of Radarr, Sonarr, qBittorrent, NZBGet, Seerr, Prowlarr and Bazarr in one tab, filter by level, search, auto-refresh and download
- **Own CA certificate** – paste your certificate authority's certificate (PEM) in Settings → *SSL / TLS* and ArrHub fully verifies your `https://` services against it, including the host name. Also `ARRHUB_CA` (PEM text) or `ARRHUB_CA_FILE` (path to a .crt/.pem)
- **Calendar** – movies and episodes for the next 2 weeks
- **History** – latest events from Radarr, Sonarr, NZBGet, qBittorrent, Prowlarr (searches, grabs) and Bazarr (subtitles)
- **Add** – search and add movies/series (quality profile and root folder, optionally search right away)
- **Settings** – service URLs, API keys and passwords, ArrHub login, refresh interval and port, all from the UI.
  *Test connection* checks each service before saving, and changes apply immediately without a restart.
- **Themes and dynamic backgrounds** (in Settings): 13 themes (including Matrix, Neon with a glow effect and two colourful pastel themes) + automatic (follows the system light/dark mode), custom
  accent colour and animated backgrounds *Aurora, Starfield, Particle network, Waves, Poster wall* and *Library images*.
  The last two use posters and fanart from Radarr/Sonarr (fetched by ArrHub, no internet needed).
  The animation can speed up with download speed and respects the system “reduce motion” setting.
- **Service icons on cards**: a large, faded service icon behind each card. ArrHub fetches the official icon from your own
  Radarr/Sonarr/qBittorrent/NZBGet/Seerr/Prowlarr/Bazarr instance (falls back to a generic icon), with an on/off switch and strength slider in Settings → Appearance
- **Language**: English or Croatian (or automatic from the browser), chosen in Settings → Appearance
- Automatic refresh (5 s by default), optional Basic Auth login
- Supports qBittorrent 4.x and 5.x (stop/start and pause/resume)

## Setup
```bash
node server.js                       # http://<ip>:8686
```
Open the page: if no service is configured yet, the **⚙ Settings** tab opens straight away. Enter the URLs and keys,
click *Test connection* and *Save settings*. Settings are stored in `config.json` (mode 600). Passwords and keys are
never shown in the UI: a field showing `********` means the existing value is kept.

![Settings](docs/settings.png)

![Seerr requests](docs/seerr.png)

Instead of the UI you can also edit `config.json` by hand (template: `config.example.json`) and restart the service.
Everything can also be set with environment variables: `PORT, ARRHUB_REFRESH, ARRHUB_USER, ARRHUB_PASS, RADARR_URL, RADARR_KEY,
SONARR_URL, SONARR_KEY, NZBGET_URL, NZBGET_USER, NZBGET_PASS, QBIT_URL, QBIT_USER, QBIT_PASS, SEERR_URL, SEERR_KEY, PROWLARR_URL, PROWLARR_KEY, BAZARR_URL, BAZARR_KEY`,
the name of the first qBittorrent server `QBIT_NAME`,
the card links `RADARR_LINK, SONARR_LINK, NZBGET_LINK, QBIT_LINK, SEERR_LINK, PROWLARR_LINK, BAZARR_LINK`,
self-signed certificates `RADARR_INSECURE, SONARR_INSECURE, NZBGET_INSECURE, QBIT_INSECURE, SEERR_INSECURE, PROWLARR_INSECURE, BAZARR_INSECURE` (`true`/`false`),
own CA `ARRHUB_CA` (PEM) or `ARRHUB_CA_FILE` (path),
offline mode `ARRHUB_OFFLINE` (`true`/`false`),
Docker `ARRHUB_DOCKER_URL`, `ARRHUB_DOCKER_TOKEN`, `ARRHUB_DOCKER_NAME`, `ARRHUB_DOCKER_SSH_KEY` / `ARRHUB_DOCKER_SSH_KEY_FILE`, `ARRHUB_DOCKER_CERT_PATH` (or `ARRHUB_DOCKER_CA`, `ARRHUB_DOCKER_CERT`, `ARRHUB_DOCKER_KEY`), `ARRHUB_DOCKER_CLEANUP`, `ARRHUB_DOCKER_LINK`, `ARRHUB_DOCKER_WEB_HOST`, `ARRHUB_DOCKER_NOAUTH`, extra allowed origins `ARRHUB_ORIGINS`, Nginx Proxy Manager `ARRHUB_NPM_URL`, `ARRHUB_NPM_USER`, `ARRHUB_NPM_PASS`, and for the look
`ARRHUB_THEME, ARRHUB_ACCENT, ARRHUB_BACKGROUND, ARRHUB_BG_INTENSITY, ARRHUB_BG_REACTIVE, ARRHUB_LANG` (`en`, `hr`, `auto`),
`ARRHUB_CARD_ICONS` (`true`/`false`), `ARRHUB_CARD_ICON_STRENGTH` (3–30).
They take precedence over the file, so those fields are locked in Settings. `ARRHUB_CONFIG` changes the file path.

> ⚠ Without a login, anyone who can open ArrHub can also change its settings. If it is reachable outside your LAN, enable the login.

### Proxmox — automatic install (recommended)
On the Proxmox host, as root:
```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/moordrak/arrhub/main/proxmox/arrhub-lxc.sh)"
```
The script asks for the container settings (ID, RAM, disk, storage, bridge, VLAN, static IP or DHCP), the language and
the service URLs and keys. It then creates an unprivileged Debian LXC (Debian 13 on PVE 9+, otherwise 12),
installs Node.js and ArrHub and runs it as a systemd service. Press Enter to skip services you don't use; everything can be changed later in Settings.

Unattended, e.g. for automation:
```bash
NONINTERACTIVE=1 CTID=120 CT_IP=192.168.1.50/24 CT_GW=192.168.1.1 ARRHUB_LANG=en \
RADARR_URL=http://192.168.1.10:7878 RADARR_KEY=xxx \
QBIT_URL=http://192.168.1.10:8080 QBIT_USER=admin QBIT_PASS=xxx \
bash proxmox/arrhub-lxc.sh
```
Container variables: `CTID, CT_NAME, CT_CORES, CT_RAM, CT_DISK, CT_STORAGE, TPL_STORAGE, CT_BRIDGE, CT_VLAN, CT_IP, CT_GW, CT_PASS`.

### Existing LXC or Debian/Ubuntu server
Inside the container or on the server, as root:
```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/moordrak/arrhub/main/install.sh)"
```
Installs into `/opt/arrhub`, creates the `arrhub` user and the `arrhub.service` unit.

### Upgrade
Run `install.sh` again (the existing `config.json` is kept). From the Proxmox host:
```bash
pct exec <CTID> -- bash -c "$(curl -fsSL https://raw.githubusercontent.com/moordrak/arrhub/main/install.sh)"
```

### Manual (systemd)
```bash
useradd -r -s /usr/sbin/nologin arrhub
mkdir -p /opt/arrhub && cp -r server.js compose.js package.json lib public config.json /opt/arrhub/
chown -R arrhub: /opt/arrhub && chmod 600 /opt/arrhub/config.json
cp arrhub.service /etc/systemd/system/ && systemctl enable --now arrhub
```

### Docker
Prebuilt multi-arch images (amd64, arm64) are published to GitHub Container Registry:
```bash
docker run -d --name arrhub --restart unless-stopped \
  -p 8686:8686 -v arrhub-data:/app/data \
  ghcr.io/moordrak/arrhub:latest
```
or with Compose (`docker-compose.yml` in this repo):
```bash
docker compose up -d
```
The configuration lives in the `arrhub-data` volume (`/app/data/config.json`) and is edited from Settings.

Tags: `latest` (latest release), `1.0.0` / `1.0` / `1` (versions), `edge` (latest commit on `main`).

Releases are automatic: bump `version` in `package.json` (optionally add `.github/releases/vX.Y.Z.md` with release notes) and push to `main` –
the workflow builds the images, creates the `vX.Y.Z` tag and publishes the GitHub release.
Only the newest 5 versions stay on GitHub: after each release, older releases and their images are deleted. Git tags and the code history stay.
To build it yourself: `docker build -t arrhub .`

### Nginx Proxy Manager
Add a Proxy Host → `http://<lxc-ip>:8686`. If it is reachable outside your LAN, make sure to enable the
`auth` login in config.json or an Access List in NPM – the dashboard can delete and add content.

### Security
- **Docker control needs a login.** With a Docker address set and no ArrHub login, the Docker features are locked.
  If an NPM Access List (or another reverse proxy) already asks for a password in front of ArrHub, tick
  *Login is handled by my reverse proxy* under Settings → Docker (or `ARRHUB_DOCKER_NOAUTH=true`).
- **Other websites can't drive ArrHub.** Every POST and the container terminal (WebSocket) must come from
  ArrHub's own page: the browser's `Origin` has to match the address ArrHub is opened on (`Host` or
  `X-Forwarded-Host`), and browser POSTs must be JSON. Scripts without an `Origin` header (curl) still work.
  If you call ArrHub's API from another page of your own, list it in `ARRHUB_ORIGINS` (comma separated).

## Install the whole arr stack (Tools)

**Tools** in the side menu builds an install for the whole stack – Radarr, Sonarr, Prowlarr, Bazarr, NZBGet, qBittorrent, Seerr, ArrHub and optionally Nginx Proxy Manager. Pick the apps and settings and copy or download the result:

- **Docker compose** – linuxserver.io images (official ones for Seerr and ArrHub), one shared `/data` folder for hardlinks (`/data/torrents`, `/data/usenet`, `/data/media`), PUID/PGID/TZ, ArrHub already pointed at the other apps by service name. Paste it into Portainer, run `docker compose up -d`, or open it in ArrHub's Compose stacks. A default copy is in [`stack/docker-compose.yml`](stack/docker-compose.yml).
- **Proxmox LXC** – [`proxmox/arr-stack-lxc.sh`](proxmox/arr-stack-lxc.sh) creates one Debian container per app (whiptail dialogs: apps, container IDs, storage, bridge/VLAN, DHCP or consecutive static addresses, DNS, search domain, shared media folder from the host with 1:1 uid/gid mapping, own CA certificate, resources, logins), installs the apps natively as systemd services and sets ArrHub up with their addresses and API keys. At the end it prints a table with addresses, API keys and passwords (also saved to `/root/arr-stack-*.txt`) and the proxy hosts for Nginx Proxy Manager.

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/moordrak/arrhub/main/proxmox/arr-stack-lxc.sh)"
```

## LXC apps (outside Docker)

**LXC apps** in the side menu (under Docker) lists the apps that are installed directly in an LXC container (or on any machine) instead of Docker – e.g. the ones `proxmox/arr-stack-lxc.sh` installs. ArrHub recognises them by itself from the addresses in Settings: Radarr, Sonarr and Prowlarr say whether they run in Docker, and for the others ArrHub looks for a container of that app behind the address (published port, container name/IP or a Nginx Proxy Manager host). After you save Settings it tells you where a newly added server runs. Apps are grouped by machine, with the installed and the newest version, and a new version can be installed with one click:

- **Radarr, Sonarr, Prowlarr** – their own built-in updater (`ApplicationUpdate`), when the update mechanism is *BuiltIn*.
- **Bazarr** – its own *Update Bazarr* task. **NZBGet** – its built-in updater (`startupdate`, official installer builds).
- **qBittorrent, Seerr** – over SSH: generate ArrHub's key on the page, add it to `/root/.ssh/authorized_keys` in the container (the page shows a `pct exec` command for the Proxmox host) and enter `root@address` at that machine. qBittorrent gets the newest static build (a Debian package's binary is replaced with it through `dpkg-divert`, its service keeps working), Seerr is rebuilt from the newest release (10–20 min, ~4 GB RAM). Installing over SSH needs an ArrHub login (or *Login is handled by my reverse proxy*).

Newest versions come from the apps themselves, otherwise from GitHub (not in offline mode). Apps in Docker are only listed there – they are updated on the Docker page.

## Docker control

The **Docker** tab shows every container on your Docker host – grouped by compose project – with its state, health, uptime, CPU and RAM, ports and whether a newer image is available. You can start, stop and restart containers, read their logs and **update** them one by one or all at once.

**Updating** works like Watchtower, but only when you click: the Docker host pulls the new image, then ArrHub recreates the container with exactly the same settings (environment, volumes, networks and aliases, ports, labels, restart policy). If the new container does not keep running (or reports itself unhealthy), the old one is put back automatically. Containers that share another container's network (e.g. qBittorrent behind a VPN container with `network_mode: service:vpn`) are recreated along with it. Images pinned to a digest are left alone. The update check is done by the Docker host, so ArrHub itself still does not go to the internet in offline mode.

**Deleting.** The 🗑 button removes a container together with what only it uses – its image, volumes, networks and its settings folder on the Docker host (the one mounted at `/config`, `/app/config` or similar). The confirmation lists all of it, ticked; untick what you want to keep.

- **A backup is made first**, always. If it fails, nothing is deleted.
- **What stays:** everything another container uses (also a stopped one), all other folders on the host (movies, series, downloads), a settings folder with another mounted folder inside, and an image that cannot be downloaded again. But whatever an app keeps *inside* its settings folder goes with it (and into the backup).
- A running container is stopped first. You are warned when it belongs to a compose stack (the next deploy creates it again) or when others use its network. ArrHub cannot delete its own container.

**Backup and restore.** The box button next to a container makes a backup: how the container was made (image, ports, variables, networks, volumes) plus the data of its volumes and settings folder. The container is stopped for a moment meanwhile. **Backups** (button above the list) lists them all, with downloads, **Restore** and *Delete*.

- **Restore** creates the complete container again: it downloads the image if needed (the current version of that tag), creates missing networks and volumes, and puts the data back with the same owners and permissions. If the container still exists it is replaced, and its current data is saved in a new backup first. If something goes wrong on the way, the previous state is put back.
- **Not in the backup:** media and other folders on the host, and volumes that other containers use too.
- Backups are in `backups/` next to ArrHub's `config.json` (in Docker: `/app/data/backups`), readable only by ArrHub's user. They contain your apps' API keys and passwords. ArrHub never deletes them by itself.
- With a socket proxy this needs `ALLOW_ARCHIVE=1` and, for volumes, `VOLUMES=1` (containers started with `--rm` also `ALLOW_PAUSE=1` and `ALLOW_UNPAUSE=1`).
- Folders are emptied and filled by a short-lived container without network, made from the app's own image (or `busybox` when that has no shell).

**Setup (recommended): the ArrHub agent.** A small container on every server with Docker; ArrHub controls that server's Docker through it. One ArrHub can control any number of servers, and a socket proxy is not needed.

1. In ArrHub → **Docker → + Add server** (or Settings → Docker) copy the compose file or the one-line command. It already contains a new token for that server.
2. Start it on the server: in Portainer *Stacks → Add stack → Web editor*, or with `docker compose up -d`, or by running the command.
3. Back in ArrHub enter the server's address and a name, and click **Connect**. To replace the connection of a server that ArrHub already controls (e.g. through a socket proxy), choose it under *Add as* – its stacks and backups stay. The socket proxy can then be removed.

```yaml
services:
  arrhub-agent:
    image: ghcr.io/moordrak/arrhub:latest
    container_name: arrhub-agent
    command: ["node", "agent.js"]
    user: "0:0"
    restart: unless-stopped
    ports:
      - "8687:8687"
    environment:
      - ARRHUB_AGENT_TOKEN=PASTE_THE_TOKEN_FROM_ARRHUB_HERE
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
    tmpfs:
      - /app/data
```

- **Several servers:** the Docker page shows the connected servers by name and you choose one there; the Overview has one card per server. Containers, stacks, images and backups are separate for each server; all backups are stored with ArrHub. A server that is down does not hide the others.
- **Removing a server:** *Remove server* on the Docker page. Only ArrHub forgets it: its containers and the agent keep running, and its backups stay. Add the same address again and its saved stacks are back. To remove the agent too, run `docker rm -f arrhub-agent` on the server.
- **Encrypted.** ArrHub and the agent talk over TLS with a key made from the token. Both must know the token, and it never travels over the network. No certificates to install. The connection cannot go through a reverse proxy, so use the server's IP address and port.
- **The token gives full access to Docker on that server**, which means root. Keep it like a password, and keep port 8687 inside your network.
- **Updating an agent:** the *Update* button on the agent's own container replaces it and puts the old one back if the new one does not start. ArrHub does not stop or delete the agent.
- Variables of the agent: `ARRHUB_AGENT_TOKEN` (32 to 128 letters, digits, `-` or `_`), `ARRHUB_AGENT_PORT` (default 8687), `DOCKER_SOCK`. For the first server ArrHub also takes `ARRHUB_DOCKER_URL=agent://<ip>:8687`, `ARRHUB_DOCKER_TOKEN` and `ARRHUB_DOCKER_NAME`.

**Or a socket proxy on the Docker host.** It gives ArrHub only the parts of the Docker API it needs instead of the full socket. Add it to the compose file on your Docker VM:

```yaml
services:
  socket-proxy:
    image: lscr.io/linuxserver/socket-proxy:latest
    container_name: socket-proxy
    environment:
      - CONTAINERS=1
      - IMAGES=1
      - NETWORKS=1
      - DISTRIBUTION=1
      - INFO=1
      - POST=1
      - ALLOW_START=1
      - ALLOW_STOP=1
      - ALLOW_RESTARTS=1
      - ALLOW_LOGS=1
      - ALLOW_ARCHIVE=1   # backup, restore and deleting with a backup
      - VOLUMES=1         # compose stacks with named volumes
      - EXEC=1            # only for the terminal – remove if you don't want it
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
    ports:
      - 2375:2375
    read_only: true
    tmpfs:
      - /run
    restart: unless-stopped
```

Then in ArrHub → **Settings → Docker** enter `http://<docker-vm-ip>:2375` and click *Test connection*. Alternatives: `https://<host>:2376` with TLS client certificates (paste `ca.pem`, `cert.pem` and `key.pem`, or set `ARRHUB_DOCKER_CERT_PATH`), or `unix:///var/run/docker.sock` when ArrHub runs on the Docker host itself.

**Or over SSH – no open port.** ArrHub connects with an SSH key and runs only `docker system dial-stdio` on the Docker host (the same thing `DOCKER_HOST=ssh://…` does):

1. In ArrHub → **Settings → Docker** enter `ssh://arrhub@<docker-vm-ip>`, open *SSH* and click **Generate key pair** – ArrHub fills in a new key and shows a ready line for `authorized_keys`.
2. Click **Copy** under that line, then on the Docker VM add it for a user in the `docker` group – paste **your copied line** in place of `PASTE_THE_LINE_FROM_ARRHUB_HERE` (it is about 130 characters long and starts with `command="docker system dial-stdio",restrict ssh-ed25519 AAAAC3Nza…`):
   ```bash
   sudo adduser --disabled-password --gecos "" arrhub && sudo usermod -aG docker arrhub
   sudo install -d -m 700 -o arrhub -g arrhub /home/arrhub/.ssh
   echo 'PASTE_THE_LINE_FROM_ARRHUB_HERE' | sudo tee -a /home/arrhub/.ssh/authorized_keys
   sudo chown arrhub:arrhub /home/arrhub/.ssh/authorized_keys && sudo chmod 600 /home/arrhub/.ssh/authorized_keys
   ```
   `command=…` and `restrict` limit the key to the Docker API – it cannot open a shell or forward ports.
3. Save the settings and click *Test connection*.

The Docker host's SSH key is trusted on the first connection and remembered in `docker_known_hosts` next to `config.json`; a changed key is refused. Keys with a passphrase are not supported. Environment variables: `ARRHUB_DOCKER_URL=ssh://…`, `ARRHUB_DOCKER_SSH_KEY` or `ARRHUB_DOCKER_SSH_KEY_FILE`. Note: a user in the `docker` group can do everything Docker can – the socket proxy is the more limited option.

**Web pages and terminal.** Containers with a published TCP port (or a `arrhub.url` / `homepage.href` label) get a 🌐 button that opens the app in a new browser tab. When a container has more than one address, the ▾ next to it lists the others. If the links use the wrong address, set *Address for opening containers* in Settings → Docker.

**https addresses are found automatically**, so the 🌐 button prefers a proper domain over `http://host:port`:
- **Arr services** (Radarr, Sonarr, NZBGet, qBittorrent, Seerr, Prowlarr, Bazarr) are recognised by container name, compose service or image and opened at the address from their card in Settings – e.g. `https://radarr.int`. This also works for qBittorrent behind a VPN container.
- **Nginx Proxy Manager** (optional, Settings → Docker → *Nginx Proxy Manager*): ArrHub reads your proxy hosts and opens every container at its domain – proxy hosts that forward to the container by name, or to its published port on the Docker host. Hosts with an SSL certificate come first.
- Order: `arrhub.url` / `homepage.href` label → https (NPM, service settings) → http → `http://host:port`. The best one is on the 🌐 button, all of them in its ▾ menu.

The **Terminal** button opens a shell **inside** the container (`docker exec`, bash or sh) – e.g. directly in Radarr, not on the Docker host. It works over every connection type; with the socket proxy add `EXEC=1` (this allows a root shell in any container – leave it out if you don't want the terminal). Behind Nginx Proxy Manager turn on *Websockets Support* for the ArrHub proxy host.

### Compose stacks

**Compose stacks** (button in the Docker tab) is an editor for `docker-compose.yml`: paste a file (or open one), give the stack a name and click **Check** – ArrHub shows every service with its image, ports and network and whether it will be *created*, *recreated* or stay *unchanged*. **Deploy** then creates the networks, volumes and containers in `depends_on` order (waiting for `service_healthy` where asked) and starts them. Deploying again changes only what is different in the file; services removed from the file are removed.

![Compose stacks](docs/compose.png)

- ArrHub does this itself through the Docker API – **no `docker compose` on the Docker host** and it works over every connection type (socket proxy, TLS, SSH). Containers get the usual compose labels, so they are grouped by stack in the Docker tab and in Portainer.
- **Environment variables** (the *.env* field) fill `${VAR}`, `${VAR:-default}` and `${VAR:?error}` in the file, and are also what `env_file:` loads – just like Portainer's `stack.env`.
- **Taking over a Portainer stack:** stacks started elsewhere are listed under *Other compose projects*. Click one, paste its file (Portainer: *Stacks → name → Editor*) and deploy – containers that did not change keep running.
- Containers with the same name that belong to no stack are replaced only when you tick *Replace existing containers*. ArrHub never replaces its own container.
- *Stop & remove containers* takes a stack down (optionally with its volumes); the stack file is kept until you delete it. Files are stored in `stacks/` next to `config.json`.
- Supported: images, ports, volumes (named, bind with an **absolute** path, tmpfs), networks (incl. external, aliases, static IPs), `network_mode` (`service:`, `container:`, `host`), `depends_on` with conditions, environment, labels, restart, healthcheck, command/entrypoint, devices, `cap_add`, `extra_hosts`, `user`, resource limits, GPUs, logging, YAML anchors and `<<` merges. Not supported: `build:`, `secrets:` / `configs:` and relative paths like `./config` (ArrHub has no folder on the Docker host – write `/srv/app/config`). Unsupported keys are shown as warnings.

### Unused images

**Images** (button in the Docker tab) lists all images on the Docker host with size, age and the containers that use them. Remove the selected ones or **all unused** with one click – images used by any container (running or stopped) can never be removed.

![Images](docs/images.png)

> **Security:** control over Docker means control over the Docker host. Turn on the ArrHub login (Settings → *Login*), and make port 2375 reachable only from ArrHub (e.g. a firewall rule on the Docker VM), never from the internet.

## qBittorrent note
**More servers:** Settings → qBittorrent → *+ Add another qBittorrent server*. Every server has its own name (the first one too – rename it there or with `QBIT_NAME`), address, login and test button, gets its own card on the Overview and a name tag next to its torrents. Extra servers are kept in `config.json` under `qbExtra` (not in environment variables).

If *Bypass authentication for clients on localhost / whitelisted subnets* is enabled in qBittorrent,
username/password can stay empty. If login fails with `Fails.`, check that ArrHub's IP has not been
banned after too many failed attempts (Options → Web UI → ban).

## Library backgrounds not working?
In Settings choose *Poster wall* or *Library images*. A check appears below showing, for Radarr and Sonarr,
how many images were found and whether they load.
- **redirected to login (302)**: Radarr/Sonarr requires a login for `/MediaCover`. ArrHub then fetches the images from
  TMDB/TVDB, so the container needs internet access.
- **Timed out**: very large library. The list is awaited for up to 90 s and cached for 10 minutes after the first fetch.
- If no image can be loaded at all, Aurora is shown together with a message.
