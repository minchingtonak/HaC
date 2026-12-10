# HaC: Homelab as Code

A homelab infrastructure management system powered by Pulumi that automates the deployment and management of containerized services on Proxmox VE using LXC containers.

> **Migrating.** The Handlebars/TOML/Pulumi-deploys-compose system described
> below (`index.ts`, `src/`, `libs/`, `hosts/{pve,lxc,stacks}/`,
> `provisioners/`) is being replaced by the platform in the next section. See
> [`docs/doco-cd-migration-plan.md`](docs/doco-cd-migration-plan.md). The old
> code stays until the migration is verified, as the rollback path.

## Platform (doco-cd)

- **Pulumi** (`pulumi/`, project `HaC-platform`, stack `homelab`) creates the
  unprivileged LXCs, their Proxmox firewall rules and Porkbun DNS records, and
  bootstraps each host once: Docker from Docker's apt repository, key-only SSH,
  unattended upgrades, the host's age key, and [doco-cd](https://doco.cd).
  The hosts are defined in [`pulumi/hosts.ts`](pulumi/hosts.ts).
- **doco-cd** runs on every LXC, polls `main` of this repository and deploys
  the stacks listed in `hosts/<host>/.doco-cd.yml` with Docker Compose,
  including itself. CI never connects to the homelab.

```text
pulumi/                       # LXCs, firewall, DNS, one-time bootstrap
hosts/<host>/.doco-cd.yml     # which stacks the host runs, plus HOST/HOST_DOMAIN
stacks/<stack>/compose.yaml   # plain Compose; ${VAR} from the deploy config
stacks/<stack>/*.sops.*       # secrets, decrypted by doco-cd at deploy time
.sops.yaml                    # each stack's secrets are encrypted to its hosts
```

### Secrets

The repository is public, so stack secrets are committed only as
[SOPS](https://getsops.io/)/[age](https://age-encryption.org/)-encrypted files.
Each LXC has its own age key and can only decrypt the stacks it runs.

```bash
sops edit stacks/traefik/secrets.sops.env   # needs your key in ~/.config/sops/age/keys.txt
```

Pulumi's own secrets (Proxmox and Porkbun credentials, SSH keys, the hosts' age
keys) are in `pulumi/Pulumi.homelab.yaml`, encrypted with the stack passphrase.

### Changing stacks

- Edit `stacks/<stack>/` and merge to `main`; each host picks it up within a
  minute and notifies via Pushover.
- New stack: add `stacks/<stack>/compose.yaml`, a document in
  `hosts/<host>/.doco-cd.yml` (with `depends_on: [traefik]` if it joins the
  traefik network), the host to `.sops.yaml` if it has secrets, and an entry
  in `stacks/homepage/config/services.yaml`.
- `node scripts/validate-stacks.mts` renders every deployment the way doco-cd
  will, without decryption keys. CI runs it, plus lint and a secret scan.

### Changing hosts

Run Pulumi by hand from the LAN; CI holds no homelab credentials.

```bash
export PULUMI_CONFIG_PASSPHRASE=...
pulumi preview -C pulumi -s homelab
pulumi up -C pulumi -s homelab
```

A new host also needs an age key (`age-keygen`, stored with
`pulumi config set -C pulumi --secret --path sopsAgeKeys.<host> < key.txt`),
its public key in `.sops.yaml` followed by `sops updatekeys` on its stacks'
files, and a `hosts/<host>/.doco-cd.yml`. The bootstrap clones `main`, so that
file must be merged before `pulumi up`.

## Features

- Define your entire homelab infrastructure using declarative TOML configuration files
- Automated LXC container provisioning for Proxmox VE hosts
- Deploy and manage containerized applications using Docker Compose
- Secret and configuration variable management through Pulumi config and Handlebars templating
  - Add `.hbs` to any PVE, LXC, or Compose app configuration file to reference values from Pulumi config
- Manage multiple Proxmox nodes and LXC containers from a single codebase
- Support for Ansible and script provisioners
- Automated DNS record provisioning (Porkbun only)
- Declarative firewall rules for LXC hosts

#### Glossary

- **Handlebars** - A templating engine that allows dynamic content generation using variables and helpers
- **LXC** - Linux Containers; an operating system-level virtualization method for running multiple isolated systems
- **Proxmox VE (PVE)** - An open-source virtualization management platform combining KVM hypervisor and LXC containers
- **Pulumi** - An Infrastructure as Code platform that uses familiar programming languages to define cloud resources
- **Pulumi Config** - Pulumi's configuration system for managing settings and secrets across different environments
- **Pulumi Stack** - An isolated, independently configurable instance of a Pulumi program
- **TOML** - Tom's Obvious, Minimal Language; a configuration file format that's easy to read and write
- **YAML** - YAML Ain't Markup Language; a human-readable data serialization standard commonly used for configuration files

## Architecture

### Deployment Flow

1. HaC reads TOML configuration files for PVE hosts, LXC containers, and Docker Compose stacks
2. Creates and manages LXC containers on specified Proxmox VE hosts
3. Installs Docker and dependencies on LXC containers using provisioners
4. Deploys Docker Compose stacks to appropriate LXC containers
5. Handles networking, DNS records, firewall rules, and ongoing infrastructure management

The following diagram illustrates the deployment model used by HaC:

```mermaid
flowchart LR
    HaC[HaC]

    subgraph PVEA_BOX["PVE Host A"]
        direction LR
        PVEA[PVE Host A]

        subgraph LXCB_BOX["LXC Host B"]
            direction TB
            LXCB[LXC Host B]
            StackBA[Compose Stack C]
        end

        subgraph LXCA_BOX["LXC Host A"]
            direction TB
            LXCA[LXC Host A]
            StackAA[Compose Stack A]
            StackAB[Compose Stack B]
        end

        PVEA --> LXCA
        PVEA --> LXCB
        LXCA --> StackAA
        LXCA --> StackAB
        LXCB --> StackBA
    end

    subgraph PVEB_BOX["PVE Host B"]
        direction LR
        PVEB[PVE Host B]

        subgraph LXCC_BOX["LXC Host C"]
            direction TB
            LXCC[LXC Host C]
            StackCA[Compose Stack D]
            StackCB[Compose Stack E]
        end

        PVEB --> LXCC
        LXCC --> StackCA
        LXCC --> StackCB
    end

    HaC --> PVEA_BOX
    HaC --> PVEB_BOX

    classDef hacNode fill:#e1f5fe,stroke:#01579b,stroke-width:2px,color:#000
    classDef pveNode fill:#f3e5f5,stroke:#4a148c,stroke-width:2px,color:#000
    classDef lxcNode fill:#e8f5e8,stroke:#1b5e20,stroke-width:2px,color:#000
    classDef stackNode fill:#fff3e0,stroke:#e65100,stroke-width:2px,color:#000

    class HaC hacNode
    class PVEA,PVEB pveNode
    class LXCA,LXCB,LXCC lxcNode
    class StackAA,StackAB,StackBA,StackCA,StackCB,StackDA stackNode
```

### File Structure

```
├── hosts/
│   ├── pve/                        # Proxmox VE host configurations
│   │   └── *[.hbs].toml            # PVE host config toml
│   ├── lxc/                        # LXC container configurations
│   │   └── *[.hbs].toml            # LXC host config toml
│   └── stacks/                     # Docker Compose stack definitions
│       └── */
│           ├── compose[.hbs].yaml  # Docker Compose yaml
│           └── *                   # Additional config files/folders
├── libs/
│   ├── templates/                  # @hac/templates - Handlebars templating library
│   └── schema/                     # @hac/schema - Schema parsing with Zod validation
├── src/                            # TypeScript source code
└── provisioners/                   # Provisioning scripts and playbooks
```

### Workspace Packages

HaC is structured as a pnpm monorepo with reusable workspace packages under `libs/`:

#### @hac/templates

Handlebars templating library with pluggable variable resolution. Features:

- **Isolated Handlebars instances** - Each processor uses its own instance with builtin helpers
- **Pluggable variable resolution** - Swap backends (objects, Pulumi Config, environment variables)
- **Pulumi integration** - `PulumiTemplateProcessor` handles `pulumi.Output<string>` values and secrets

#### @hac/schema

Schema parsing and validation library with pluggable format support. Features:

- **Extensible format support** - Can add support for other file formats
- **Zod validation** - Type-safe parsing with detailed error messages
- **Pulumi integration** - `PulumiSchemaParser` handles `pulumi.Output<string>` content

## Configuration & Secrets with Templating

Any PVE, LXC, or Compose stack configuration file can be treated as a Handlebars template by adding the Handlebars file extension to the file name:

```bash
# valid examples of template file names
# the handlebars extension can be the final or penultimate extension
compose.hbs.yaml
compose.yaml.hbs
config.hbs.ini
message.txt.hbs
host.handlebars.toml
host.toml.handlebars
```

Referencing a variable within a template file will cause that variable to be looked up in the currently active Pulumi stack's config. To avoid duplicate keys, configuration variables' namespaces are prefixed based the context they are referenced in. This has the added benefit of making it easy to know where a given variable is being used.

- In Compose stack files: `lxc#<lxc-hostname>#<stack-name>:VAR_NAME`
- In LXC host configs: `lxc#<lxc-hostname>:VAR_NAME`
- In PVE host configs: `pve#<pve-nodename>:VAR_NAME`

Example:

```yaml
---
# Compose stack
volumes:
  - "{{{DATA_PATH}}}:/data"
```

Assuming that this stack is named `gitea` and deployed on an LXC named `git-server`, this variable would be namespaced as `lxc#git-server#gitea:DATA_PATH` in the Pulumi config

Example:

```toml
...
# LXC host config
[[firewall_rules]]
enabled = true
type = "in"
action = "ACCEPT"
proto = "tcp"
comment = "gitea ssh"
dport = "{{{GIT_SSH_PORT}}}"
...
```

Assuming that this is an LXC named `git-server`, this variable would be namespaced as `lxc#git-server:GIT_SSH_PORT` in the Pulumi config

Example:

```toml
...
# PVE host config
[pve.auth]
username = "foo"
password = "{{{SECRET_PASSWORD}}}"
insecure = false
...
```

Assuming that this is a PVE node named `homelab`, this variable would be namespaced as `pve#homelab:SECRET_PASSWORD` in the Pulumi config

### Secret Variables

Secret variables are supported through [Pulumi config secrets](https://www.pulumi.com/docs/iac/concepts/secrets/#secrets). Any variable that starts with `SECRET_` will be treated as a secret loaded as such. Secrets require some sort of authentication mechanism to be loaded by Pulumi. The simplest form is password/passphrase authentication.

### Special Syntax

- Helpers for domain generation and common patterns
  - `{{{domainForApp "<app-name>"}}}`: Generates domain for an app using parent LXC and PVE context
  - `{{{domainForContainer}}}`: Generates domain for an LXC host using parent PVE context
  - `{{{raw}}}`: Output raw content without escaping
- Access to contextual data
  - `{{{@pve.*}}}`: Parsed PVE host config data (in LXC and Compose stack templates only)
  - `{{{@pveHosts}}}`: List of all PVE hosts being deployed (in LXC and Compose stack templates only)
  - `{{{@lxc.*}}}`: Parsed LXC host config data (in Compose stack templates only)
  - `{{{@lxcHosts}}}`: List of all LXC hosts being deployed (in Compose stack templates only)
  - `{{{@stackName}}}`: Parsed compose stack name (in Compose stack templates only)
  - `{{{@templatePath}}}`: Path of the template file being rendered
- Arbitrary namespace reference
  - `{{{<namespace>:VAR_NAME}}}`: References a variable in any other namespace. Useful for global/shared variables
- Parent namespace reference
  - `{{{parent:VAR_NAME}}}`: References a variable in the parent of the current namespace.
  - For example, when in a Compose stack deployed to an LXC host named `foo`, `{{{parent:VAR_NAME}}}` would refer to `lxc#foo:VAR_NAME` in the Pulumi config
  - In other words, the `parent` keyword looks one "`#`" up the chain (ex: `lxc#foo#bar` -> `lxc#foo`)

## Maintenance and CI/CD

- Renovate handles dependency updates for docker, npm, and GitHub Actions. See config at [`renovate.json5`](renovate.json5)
- GitHub Actions enables automatic preview & deployment on commit. See config at [`.github/workflows/deploy-homelab.yaml`](.github/workflows/deploy-homelab.yaml)
  - New PRs to `main` (e.g. from Renovate) automatically have `pulumi preview` run with the updated dependency, for human review
  - Pushes to `main` are automatically deployed to my home environment (after my review of `pulumi preview` and approval)

## Configuration

### PVE Host Configuration

PVE hosts are configured using TOML files. See [`hosts/pve/`](hosts/pve/) for examples

See [`hosts/pve/host.reference.toml`](hosts/pve/pve-host.reference.toml) for a complete configuration reference.

### LXC Host Configuration

LXC hosts are configured using TOML files. See [`hosts/lxc/`](hosts/lxc/) for examples

See [`hosts/lxc/host.reference.toml`](hosts/lxc/lxc-host.reference.toml) for a complete configuration reference.

### Docker Compose Stacks

Application stacks are defined in [`hosts/stacks/`](hosts/stacks/) with each service having its own directory containing:

- `compose[.hbs].yaml`
- Any additional config files required by the stack

## Deployment

### Prerequisites

1. **Proxmox VE**: Running Proxmox VE cluster with API access
2. **Node.js**: Version 18+ with pnpm

### Local Development Setup

1. Install Pulumi https://www.pulumi.com/docs/iac/download-install/
   1. Optionally use your distro's package manager
2. Install dependencies
   ```bash
   cd pulumi
   pnpm install
   ```
3. Login to Pulumi Cloud backend
   ```bash
   pulumi login
   ```
4. Create stack
   1. `homelab` is currently in use for my personal homelab. Replace values in Pulumi.homelab.yaml with your own if using the same name
   ```bash
   pulumi stack init homelab
   ```
5. Add infra config
   1. Add config files for your PVE and LXC hosts and Docker Compose stacks
6. Preview deployment with `pulumi preview`, resolve missing configuration errors using the provided command until the preview completes successfully
   1. Use `pulumi config set` and `pulumi config set --secret`
7. Deploy with `pulumi up`

## Custom Providers

The packages living under `sdks` were generated from the following terraform modules using `pulumi package add terraform-provider <org>/<package>`:

- `sdks/ansible`: https://registry.terraform.io/providers/ansible/ansible/latest/docs
- `sdks/porkbun`: https://registry.terraform.io/providers/jianyuan/porkbun/latest/docs

## Provisioning

LXC hosts can be configured at create-time using provisioners. Currently, two types of provisioners are supported:

### Ansible Provisioner

Executes an Ansible playbook against the host when it is created (by default).

See [`provisioners/ansible/`](provisioners/ansible/) for examples.

### Script Provisioner

Executes a script on the host when it is created (by default).

See [`provisioners/scripts/`](provisioners/scripts/) for examples.

## Misc

### Music Management Stack

#### Glossary

**User**

- **User** - The person interacting with the music management system through various client applications

**Listening Tools**

- **Browser**
  - **Navidrome Web UI** - Browser-based interface for streaming music from Navidrome
- **iOS**
  - **Play:Sub** - iOS client application for accessing Subsonic-compatible servers like Navidrome
- **Android**
  - **Symfonium** - Android client application for streaming music from Subsonic-compatible servers
- **Desktop**
  - **Feishin** - Desktop client application for accessing music from Navidrome

**Music Server**

- **Navidrome** - Self-hosted music streaming server that provides a web interface and API for accessing your music library

**Music Acquisition**

- **Lidarr** - Automated music library manager that searches for, downloads, and organizes music releases
- **MusicBrainz Picard** - Music tagger that uses the MusicBrainz database to automatically identify and tag music files
- **MusicBrainz Mirror** - Self-hosted mirror of the MusicBrainz database that provides metadata to Lidarr, removing the need for API calls to the public MusicBrainz service and improving performance
- **Tubifarry Plugin** - YouTube downloader plugin for Lidarr that downloads music from YouTube. Also enables slskd as indexer & download client, plus automatic lyric file downloads
- **Music Files Storage Drive** - Physical or network storage location where music files are stored
- **VPN Tunnel (gluetun)** - Encrypted network connection using Gluetun that routes download client traffic through a VPN for privacy
  - **NZBGet** - Usenet client for downloading files from Usenet newsgroups
  - **qBittorrent** - BitTorrent client for downloading files via the BitTorrent protocol
  - **slskd** - Soulseek client for peer-to-peer music file sharing

**Recommendations**

- **Last.fm** - Music tracking service that records listening history (scrobbles) and provides recommendations
- **ListenBrainz** - Open-source music listening tracker that provides analytics and insights on listening habits
- **Sonobarr** - Recommendation engine that suggests new artists based on listening history from Last.fm and ListenBrainz

**Import**

- **Last.fm Import Target** - Last.fm service used as a destination for importing scrobbles from other platforms
- **Spotify Playlist Source** - Spotify service used specifically for importing playlist albums into Lidarr

#### Reasonable Starter Architecture

Features

- Stream & download tracks from any device
- Music features you expect
  - like/favorite tracks
  - create playlists
  - share playlists with other users
- Connect and listen to internet radio stations from your music player
- Manage & acquire your music with Lidarr, Tubifarry, and qBittorrent
- Listening analytics and track recommendations from last.fm
- Import listening history into Lidarr from last.fm to download your library

```mermaid
flowchart TB
    %% Define User node
    User(["User"])

    %% Define subgraphs
    subgraph subGraph3["Listening Tools"]
        subgraph Browser["Browser"]
            WebUI["Navidrome Web UI"]
        end
        subgraph iOS["iOS"]
            PlaySub["Play:Sub"]
        end
        subgraph Android["Android"]
            Symfonium["Symfonium"]
        end
        subgraph Desktop["Desktop"]
            Feishin["Feishin"]
        end
    end

    subgraph subGraph1["Music Server"]
        Navidrome["Navidrome<br/>Music Server"]
    end

    subgraph subGraph4["Import"]
        LastFMImport("Last.fm<br/>Import Target")
        SpotifyImport("Spotify")
        AppleMusic("Apple Music")
        YouTubeMusic("YouTube Music")
        Tidal("Tidal")
        SpotifyPlaylist("Spotify<br/>Playlist Source")
    end

    subgraph subGraph0["Music Acquisition"]
        subgraph VPN["VPN Tunnel (gluetun)"]
            qbittorrent["qBittorrent<br/>Torrent Client"]
        end
        MusicFiles[("Music Files<br/>Storage Drive")]
        tubifarry["Tubifarry Plugin<br/>YouTube Downloader"]
        Lidarr["Lidarr<br/>Music Library Manager"]
    end

    subgraph Legend["Legend"]
        direction TB
        LocalExample["Local Service"]
        CloudExample("Cloud Service")
    end

    subgraph ColorLegend["Color Legend"]
        direction TB
        LegendDocker["Locally Hosted (Docker)"]
        LegendDevice["Running on Device"]
    end

    %% Connections - User to Access Methods
    User --> WebUI
    User --> PlaySub
    User --> Symfonium
    User --> Feishin
    User -.->|Configure| Lidarr
    User -.->|Request Releases| Lidarr

    %% Connections - Access Methods
    WebUI --> Navidrome
    PlaySub --> Navidrome
    Symfonium --> Navidrome
    Feishin --> Navidrome

    %% Connections - Music Server to Storage
    Navidrome -->|Streams & Downloads| MusicFiles

    %% Connections - Acquisition Flow
    tubifarry -->|Downloads| MusicFiles
    tubifarry -->|LRC files| MusicFiles
    qbittorrent -->|Downloads| MusicFiles
    Lidarr --> qbittorrent
    Lidarr --> tubifarry

    %% Connections - Import Services
    SpotifyImport -.->|Scrobbles| LastFMImport
    AppleMusic -.->|Scrobbles| LastFMImport
    YouTubeMusic -.->|Scrobbles| LastFMImport
    Tidal -.->|Scrobbles| LastFMImport
    LastFMImport -.->|Import Playlist Albums| Lidarr
    SpotifyPlaylist -.->|Import Playlist Albums| Lidarr

    %% Styling - Local services (solid border, rectangle shape)
    classDef acquisitionLocal fill:#6495ED,stroke:#333,stroke-width:2px,color:white
    classDef serverLocal fill:#6495ED,stroke:#333,stroke-width:2px,color:white
    classDef accessLocal fill:#9370DB,stroke:#333,stroke-width:2px,color:white

    %% Styling - Cloud services (dashed border, rounded shape)
    classDef externalCloud fill:#3CB371,stroke:#333,stroke-width:2px,stroke-dasharray: 5 5,color:white
    classDef lastfmCloud fill:#B8392E,stroke:#333,stroke-width:2px,stroke-dasharray: 5 5,color:white
    classDef spotifyCloud fill:#1DB954,stroke:#333,stroke-width:2px,stroke-dasharray: 5 5,color:white
    classDef appleMusicCloud fill:#FA243C,stroke:#333,stroke-width:2px,stroke-dasharray: 5 5,color:white
    classDef youtubeMusicCloud fill:#FF0000,stroke:#333,stroke-width:2px,stroke-dasharray: 5 5,color:white
    classDef tidalCloud fill:#000000,stroke:#333,stroke-width:2px,stroke-dasharray: 5 5,color:white

    %% Styling - User and Legend
    classDef user fill:#FF6347,stroke:#333,stroke-width:2px,color:white
    classDef legendLocal fill:#E8E8E8,stroke:#333,stroke-width:2px,color:black
    classDef legendCloud fill:#E8E8E8,stroke:#333,stroke-width:2px,stroke-dasharray: 5 5,color:black
    classDef legendDockerStyle fill:#6495ED,stroke:#333,stroke-width:2px,color:white
    classDef legendDeviceStyle fill:#9370DB,stroke:#333,stroke-width:2px,color:white
    classDef legendBrandStyle fill:#3CB371,stroke:#333,stroke-width:2px,stroke-dasharray: 5 5,color:white

    class Lidarr,qbittorrent,tubifarry,MusicFiles acquisitionLocal
    class Navidrome serverLocal
    class LastFMImport lastfmCloud
    class SpotifyImport spotifyCloud
    class SpotifyPlaylist spotifyCloud
    class AppleMusic appleMusicCloud
    class YouTubeMusic youtubeMusicCloud
    class Tidal tidalCloud
    class WebUI,PlaySub,Symfonium,Feishin accessLocal
    class User user
    class LocalExample legendLocal
    class CloudExample legendCloud
    class LegendDocker legendDockerStyle
    class LegendDevice legendDeviceStyle
    class LegendBrand legendBrandStyle
```

#### Full-featured Architecture

Features

- All of the features of the starter architecture, plus...
- Daily & weekly recommendation playlists generated by ListenBrainz
- Generate more recommendations based on last.fm or ListenBrainz with Sonobarr
- Continually import new tracks from Spotify to download your library as you find new tracks (assumes that you're still using Spotify)
- Greatly improved music availaibility and quality due to added usage of Usenet (NZBGet) and Soulseek (slskd)
- Ability to manually tag and rename music that isn't available in Lidarr by default (really useful for 3p download clients without Lidarr integration)
- Self-hosted MusicBrainz mirror allows for speedier responses and less errors compared to using the community-hosted metadata server

```mermaid
flowchart TB
    %% Define User and Legend nodes
    User(["User"])

    subgraph Legend["Legend"]
        direction TB
        LocalExample["Local Service"]
        CloudExample("Cloud Service")
    end

    subgraph ColorLegend["Color Legend"]
        direction TB
        LegendDocker["Locally Hosted (Docker)"]
        LegendDevice["Running on Device"]
    end

    %% Define subgraphs
    subgraph subGraph3["Listening Tools"]
        subgraph Browser["Browser"]
            WebUI["Navidrome Web UI"]
        end
        subgraph iOS["iOS"]
            PlaySub["Play:Sub"]
        end
        subgraph Android["Android"]
            Symfonium["Symfonium"]
        end
        subgraph Desktop["Desktop"]
            Feishin["Feishin"]
        end
    end

    subgraph subGraph1["Music Server"]
        Navidrome["Navidrome<br/>Music Server"]
    end

    subgraph subGraph0["Music Acquisition"]
        Picard["MusicBrainz Picard<br/>Music Tagger"]
        subgraph VPN["VPN Tunnel (gluetun)"]
            nzbget["NZBGet<br/>Usenet Client"]
            qbittorrent["qBittorrent<br/>Torrent Client"]
            slskd["slskd<br/>Soulseek Client"]
        end
        MusicFiles[("Music Files<br/>Storage Drive")]
        tubifarry["Tubifarry Plugin<br/>YouTube Downloader"]
        Lidarr["Lidarr<br/>Music Library Manager"]
        MusicBrainzMirror["MusicBrainz Mirror<br/>Metadata Server"]
    end

    subgraph subGraph2["Recommendations"]
        LastFM("Last.fm<br/>Listening History")
        ListenBrainz("ListenBrainz<br/>Music Analysis")
        Sonobarr["Sonobarr<br/>Recommendations"]
    end

    subgraph subGraph4["Import"]
        LastFMImport("Last.fm<br/>Import Target")
        SpotifyImport("Spotify")
        AppleMusic("Apple Music")
        YouTubeMusic("YouTube Music")
        Tidal("Tidal")
        SpotifyPlaylist("Spotify<br/>Playlist Source")
    end

    %% Invisible connection to position Legend to the right of User
    User ~~~ Legend
    Legend ~~~ ColorLegend

    %% Connections - User to Access Methods
    User --> WebUI
    User --> PlaySub
    User --> Symfonium
    User --> Feishin
    User -.->|Configure| Lidarr
    User -.->|Request Releases| Lidarr

    %% Connections - Access Methods
    WebUI --> Navidrome
    PlaySub --> Navidrome
    Symfonium --> Navidrome
    Feishin --> Navidrome

    %% Connections - Music Server to Storage
    Navidrome -->|Streams & Downloads| MusicFiles

    %% Connections - Acquisition Flow
    Picard -->|Tags| MusicFiles
    tubifarry -->|Downloads| MusicFiles
    tubifarry -->|LRC files| MusicFiles
    nzbget -->|Downloads| MusicFiles
    qbittorrent -->|Downloads| MusicFiles
    slskd -->|Downloads| MusicFiles
    Lidarr --> nzbget
    Lidarr --> qbittorrent
    Lidarr --> slskd
    Lidarr --> tubifarry
    Lidarr -.->|Metadata Provider| MusicBrainzMirror

    %% Connections - External Services
    Navidrome -.->|Scrobbles| LastFM
    LastFM -.->|Data| ListenBrainz
    LastFM -.->|History| Sonobarr
    ListenBrainz -.->|Insights| Sonobarr
    Sonobarr -.->|New Artists| Lidarr

    %% Connections - Import Services
    SpotifyImport -.->|Scrobbles| LastFMImport
    AppleMusic -.->|Scrobbles| LastFMImport
    YouTubeMusic -.->|Scrobbles| LastFMImport
    Tidal -.->|Scrobbles| LastFMImport
    LastFMImport -.->|Import Playlist Albums| Lidarr
    SpotifyPlaylist -.->|Import Playlist Albums| Lidarr

    %% Styling - Local services (solid border, rectangle shape)
    classDef acquisitionLocal fill:#6495ED,stroke:#333,stroke-width:2px,color:white
    classDef serverLocal fill:#6495ED,stroke:#333,stroke-width:2px,color:white
    classDef accessLocal fill:#9370DB,stroke:#333,stroke-width:2px,color:white

    %% Styling - Cloud services (dashed border, rounded shape)
    classDef externalCloud fill:#3CB371,stroke:#333,stroke-width:2px,stroke-dasharray: 5 5,color:white
    classDef lastfmCloud fill:#B8392E,stroke:#333,stroke-width:2px,stroke-dasharray: 5 5,color:white
    classDef listenbrainzCloud fill:#EB743B,stroke:#333,stroke-width:2px,stroke-dasharray: 5 5,color:white
    classDef spotifyCloud fill:#1DB954,stroke:#333,stroke-width:2px,stroke-dasharray: 5 5,color:white
    classDef appleMusicCloud fill:#FA243C,stroke:#333,stroke-width:2px,stroke-dasharray: 5 5,color:white
    classDef youtubeMusicCloud fill:#FF0000,stroke:#333,stroke-width:2px,stroke-dasharray: 5 5,color:white
    classDef tidalCloud fill:#000000,stroke:#333,stroke-width:2px,stroke-dasharray: 5 5,color:white

    %% Styling - User and Legend
    classDef user fill:#FF6347,stroke:#333,stroke-width:2px,color:white
    classDef legendLocal fill:#E8E8E8,stroke:#333,stroke-width:2px,color:black
    classDef legendCloud fill:#E8E8E8,stroke:#333,stroke-width:2px,stroke-dasharray: 5 5,color:black
    classDef legendDockerStyle fill:#6495ED,stroke:#333,stroke-width:2px,color:white
    classDef legendDeviceStyle fill:#9370DB,stroke:#333,stroke-width:2px,color:white
    classDef legendBrandStyle fill:#3CB371,stroke:#333,stroke-width:2px,stroke-dasharray: 5 5,color:white

    class Lidarr,nzbget,qbittorrent,slskd,tubifarry,Picard,MusicFiles,Sonobarr,MusicBrainzMirror acquisitionLocal
    class Navidrome serverLocal
    class LastFM lastfmCloud
    class ListenBrainz listenbrainzCloud
    class LastFMImport lastfmCloud
    class SpotifyImport spotifyCloud
    class SpotifyPlaylist spotifyCloud
    class AppleMusic appleMusicCloud
    class YouTubeMusic youtubeMusicCloud
    class Tidal tidalCloud
    class WebUI,PlaySub,Symfonium,Feishin accessLocal
    class User user
    class LocalExample legendLocal
    class CloudExample legendCloud
    class LegendDocker legendDockerStyle
    class LegendDevice legendDeviceStyle
    class LegendBrand legendBrandStyle
```

## TODO

### Ideas

- self hosted proxmox-backup-client ui, similar idea to backrest
  - can create/manage keys
  - can create/manage remote pbs servers
  - can create/manage backup jobs
  - can create/manage schedules for backup jobs

### Security

- test tcp/udp proxying from traefik
  - syncthing, jellyfin discovery
- Restrict access to docker socket, use socket proxy
- firewall and proxy for pve hosts
- rootless docker/podman

### Bugs

- Replacing a CT (due to config change) does not replacing all children resources, leading to broken deployment

### Usability

- implement template system for app domains. can be `{{{stackName}}}{{{@lxc.name}}}.homelab.akmin.dev`
- stacks for PVE hosts
  - need to consider implications of rendering templates in a different context
    - mainly the lxc config fields will not be available
    - how do we handle references to context fields that do not exist?
      - currrently i think it would fail silently and render "undefined" as the value or an empty string
    - i can write my templates to have logic to use lxc first, then fall back to pve if necessary
    - but proably would be better to have a helper for it so the logic is deduplicated
    - and anywhere you're getting an lxc property its ususally in a context that would eb fine to swap out with the pve equiavalent (i.e. address or hostname, just common host metadata)
    - in that vein, maybe it would be easier to provide a new field that will always have the metedata of whatever host the stack is being deployed on
      - `{{{@host.ip}}}`
      - hostname
      - ssh
        - user
        - publickey
        - privatekey

#### templates

- see if there's a good way to add runtime checking of @data variable references in templates to avoid undefined vars
  - augment context to return object proxy where gets are validated
  - empty strings should generate a warning but probably not throw an error in case there's a valid use case for empty string
    - throw error for null, undefined
- error handling within template helpers
- use zod schema for template context impl
- unit tests

#### schema

- is .min(1) really necessary?
- would be nice to be able to have pve config field that allows setting fields for all lxcs (potentially stacks as well)
  - can extend this type of this for stacks within lxc config
- unit tests

#### everything else

- look into adding resources for networking (requires some learning)
  - vlans, bridges
- lifecycle for provisioners (i.e. when to run). for now can be before-stacks or after-stacks. should be able to provide optional list of domains to ping and wait on to be up?
- implement stack configs. can be stack.toml or config.toml or smth with a zod schema
  - can use this to define stack-specific properties
    - subdomains for multi-domain stacks
    - provisioners (setting up traefik network, for example)
    - lxc/pve config overrides - for example, can move lxc firewall rule defs to stack configs since it depends on the stack being deployed, not the lxc
  - would be cool if stacks can define their own template helpers. have an array that maps to TS files in the stack folder that do TemplateProcessor.addTemplateHelper calls
  - simple stack dependencies via priority field (lower = first)
    - FIXME can probably find a way to encode dependencies in the [stacks] section in lxc config
    - can probably use pulumi dependency mechanism to execute them in order
      - can have compose-stack execute provisioners as first step before rendering/deployment
- look into adding other services (PVE, PBS) and static widgets (resources, date, time, etc)
- traefik proxy on pve host (requires provisioners, stacks)
  - make sure to configure firewall rules as well when that's done
- look into adding resources for storage pools
  - possibly something like ZfsStoragePool({ pve_provider, pool_name, mountpoint?=`/<pool_name>`, drive_ids, retain_on_delete?=true })
    - look at the cli args and build based on that. probably can add some more config options
- consider adding vm schema/vm support
  - can possibly create vms without root user password access, need to check. if so, add support for other auth methods
- for now, have lxc provisioner to create named docker network. can take traefik as name arg
- add lxc-specific dns config to lxc schema
- add ipConfigs array to lxc config schema for additional configs
- generalize porkbun integration
  - should work with any provider in theory, or that would be nice. maybe the process can just be adding the requisite keys to the schema and adding a conditional resource to lxc host resource
  - could consider providing consumer with a function (context) => Resource | Resource[] | Record<string, Resource> that renders arbitrary code with the user's registry's provider within the lxc resource
- preview-time checks
  - container must deploy traefik (or whatever the proxy stack is)
  - possibly require some sort of monitoring/notif stacks on every host
  - would be cool to be able to configure these rules via file
- stack provisioners
- simplify script provisioner wrapper code

### Dev Experience

- adda a readme section on setting up local repo for deploying

### Homelab

- set up pbs backup of app data folder
  - discontinue lxc backups after since they should be able to be recreated trivially, data is the only thing worth backing up

## Appendix

### Pulumi backends

migration: https://www.pulumi.com/docs/iac/concepts/state-and-backends/#migrating-between-state-backends

- pulumi cloud: `pulumi login`
- backblaze s3: `pulumi login 's3://<bucket-name>?endpoint=<bucket-endpoint>&s3ForcePathStyle=true'`
  - auth: https://www.pulumi.com/registry/packages/aws/installation-configuration/#set-credentials-as-environment-variables
- local .pulumi folder: `pulumi login 'file://.'`
- local ~/.pulumi folder: `pulumi login --local`

speed up deployments by disabling checkpointing https://www.pulumi.com/blog/pulumi-release-notes-80/#skip-checkpoints-experimental-flag

#### Which backend to use?

for now, going with pulumi cloud options since in theory disconnects should almost never happen deploying to the LAN

##### idea 1

locally, use pulumi cloud with checkpointing disabled
in ci, use pulumi cloud

pros

- nice ui in cloud
- no ci changes
  cons
- can break stuff locally, would need to manually fix infra/rollback to initial state if deployment crashes/disconnects

##### idea 2

locally, use rclone wrapper script with s3
in ci, use s3

pros

- speedy local deployments with checkpointing
  cons
- need to use script locally
- no web ui to view deployments
- need to update ci job
