import type * as proxmox from "@muhlba91/pulumi-proxmoxve";

/** The Proxmox node every LXC runs on. */
export const PVE = {
  node: "homelab",
  endpoint: "https://192.168.20.89:8006",
  /** LXCs get `${subnet}.${id}/24`, so a CT ID is also its last octet */
  subnet: "192.168.20",
  gateway: "192.168.20.1",
  /** DNS zone; each host is `<hostname>.homelab.<zone>` plus a wildcard */
  zone: "akmin.dev",
  datastore: "fast",
  bridge: "vmbr0",
} as const;

export const hostDomain = (hostname: string) =>
  `${hostname}.${PVE.node}.${PVE.zone}`;

export const hostIp = (host: Host) => `${PVE.subnet}.${host.id}`;

export interface Host {
  hostname: string;
  id: number;
  /** Stable across rebuilds so router and client MAC mappings remain valid */
  macAddress: string;
  description: string;
  cores: number;
  /** MiB */
  memory: number;
  /** MiB */
  swap: number;
  /** GiB */
  disk: number;
  /** [host path, container path]; app data lives on these, not the root disk */
  mounts: [string, string][];
  /** inbound rules beyond SSH/HTTP/HTTPS, which every host allows */
  firewallRules?: proxmox.types.input.Network.FirewallRulesRule[];
}

const appData = (hostname: string): [string, string] => [
  `/fast/appdata/${hostname}`,
  "/docker",
];

const accept = (proto: "tcp" | "udp", dport: string, comment: string) => ({
  enabled: true,
  type: "in",
  action: "ACCEPT",
  proto,
  dport,
  comment,
});

// Which stacks each host runs is hosts/<hostname>/.doco-cd.yml, not this file.
export const HOSTS: Host[] = [
  {
    hostname: "admin",
    id: 213,
    macAddress: "BC:24:11:AA:9C:55",
    description: "homelab administration-related apps",
    cores: 2,
    memory: 2048,
    swap: 1024,
    disk: 8,
    mounts: [
      appData("admin"),
      ["/void/audiobooks", "/mnt/audiobooks"],
      ["/void/backups", "/mnt/backups"],
      ["/void/documents", "/mnt/documents"],
      ["/void/drive", "/mnt/drive"],
      ["/void/media", "/mnt/media"],
      ["/void/photos", "/mnt/photos"],
      ["/void/podcasts", "/mnt/podcasts"],
      ["/void/restic", "/mnt/restic"],
      ["/fast/appdata", "/mnt/appdata"],
    ],
  },
  {
    hostname: "backup",
    id: 202,
    macAddress: "BC:24:11:D4:90:56",
    description: "various backup-related services",
    cores: 4,
    memory: 8192,
    swap: 4096,
    disk: 8,
    mounts: [
      appData("backup"),
      ["/void/backups", "/mnt/backup-data/backups"],
      ["/void/documents", "/mnt/backup-data/documents"],
      ["/void/drive", "/mnt/backup-data/drive"],
      ["/void/photos", "/mnt/backup-data/photos"],
      ["/void/restic/repos", "/mnt/repos"],
      ["/void/documents", "/mnt/documents"],
      ["/void/drive", "/mnt/drive"],
      ["/void/media", "/mnt/media"],
      ["/void/photos", "/mnt/photos"],
    ],
    firewallRules: [
      accept("tcp", "22000", "syncthing-sync"),
      accept("udp", "22000", "syncthing-sync-quic"),
      accept("udp", "21027", "syncthing-local-discovery"),
    ],
  },
  {
    hostname: "ci",
    id: 214,
    macAddress: "BC:24:11:4E:EA:43",
    description: "Forgejo Actions runner for Node.js container image builds",
    cores: 8,
    memory: 8192,
    swap: 4096,
    disk: 64,
    mounts: [appData("ci")],
    firewallRules: [
      accept("tcp", "51000", "forgejo actions cache"),
      accept("tcp", "51001", "forgejo actions cache proxy"),
    ],
  },
];
