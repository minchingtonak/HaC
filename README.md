# HaC: Homelab as Code

The homelab's Proxmox LXCs and the Docker Compose stacks that run on them, managed from this repository.

## How it works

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
keys) are in `Pulumi.homelab.yaml`, encrypted with the stack passphrase.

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
pulumi preview -s homelab
pulumi up -s homelab
```

A new host also needs an age key (`age-keygen`, stored with
`pulumi config set --secret --path sopsAgeKeys.<host> < key.txt`),
its public key in `.sops.yaml` followed by `sops updatekeys` on its stacks'
files, and a `hosts/<host>/.doco-cd.yml`. The bootstrap clones `main`, so that
file must be merged before `pulumi up`.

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

### Infrastructure

- look into adding resources for networking (requires some learning)
  - vlans, bridges
- look into adding other services (PVE, PBS) and static widgets (resources, date, time, etc)
- traefik proxy on pve host
  - make sure to configure firewall rules as well when that's done
- look into adding resources for storage pools
  - possibly something like ZfsStoragePool({ pve_provider, pool_name, mountpoint?=`/<pool_name>`, drive_ids, retain_on_delete?=true })
    - look at the cli args and build based on that. probably can add some more config options
- consider VM support
  - can possibly create vms without root user password access, need to check. if so, add support for other auth methods

### Homelab

- set up pbs backup of app data folder
  - discontinue lxc backups after since they should be able to be recreated trivially, data is the only thing worth backing up
