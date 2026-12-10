import * as pulumi from "@pulumi/pulumi";
import * as proxmox from "@muhlba91/pulumi-proxmoxve";
import * as porkbun from "@pulumi/porkbun";
import { PVE, type Host, hostIp } from "./hosts";

export interface LxcArgs {
  host: Host;
  templateFileId: pulumi.Input<string>;
  rootPassword: pulumi.Input<string>;
  sshPublicKey: pulumi.Input<string>;
  proxmoxProvider: proxmox.Provider;
  porkbunProvider: porkbun.Provider;
}

/**
 * An unprivileged Debian LXC with nesting for Docker, its Proxmox firewall,
 * and `<hostname>.homelab.<zone>` plus wildcard DNS records pointing at it.
 *
 * Docker runs under the default AppArmor profile, which PVE ≥ 9.1 relaxed
 * enough for nested runc (CVE-2025-52881 fallout); the old `unconfined`
 * override is deliberately gone.
 */
export class Lxc extends pulumi.ComponentResource {
  public readonly container: proxmox.ct.Container;
  public readonly firewallRules: proxmox.network.FirewallRules;
  public readonly ip: string;

  constructor(
    name: string,
    args: LxcArgs,
    opts?: pulumi.ComponentResourceOptions,
  ) {
    super("HaC:platform:Lxc", name, {}, opts);

    const { host } = args;
    this.ip = hostIp(host);
    const pve = { provider: args.proxmoxProvider, parent: this };

    this.container = new proxmox.ct.Container(
      name,
      {
        nodeName: PVE.node,
        vmId: host.id,
        description: host.description,
        unprivileged: true,
        startOnBoot: true,
        started: true,
        protection: false,
        operatingSystem: {
          templateFileId: args.templateFileId,
          type: "debian",
        },
        cpu: { architecture: "amd64", cores: host.cores, units: 1024 },
        memory: { dedicated: host.memory, swap: host.swap },
        disk: { datastoreId: PVE.datastore, size: host.disk },
        mountPoints: host.mounts.map(([volume, path]) => ({ volume, path })),
        features: { nesting: true, keyctl: true, fuse: false },
        console: { enabled: true, type: "tty", ttyCount: 2 },
        networkInterfaces: [
          { name: "eth0", bridge: PVE.bridge, enabled: true, firewall: true },
        ],
        initialization: {
          hostname: host.hostname,
          ipConfigs: [
            { ipv4: { address: `${this.ip}/24`, gateway: PVE.gateway } },
          ],
          userAccount: {
            keys: [args.sshPublicKey],
            password: args.rootPassword,
          },
        },
      },
      { ...pve, deleteBeforeReplace: true },
    );

    const fw = { ...pve, dependsOn: this.container, deleteBeforeReplace: true };

    new proxmox.network.FirewallOptions(
      `${name}-fw-options`,
      {
        nodeName: PVE.node,
        containerId: host.id,
        enabled: true,
        dhcp: true,
        ndp: true,
        radv: false,
        macfilter: true,
        ipfilter: false,
        inputPolicy: "DROP",
        outputPolicy: "ACCEPT",
        logLevelIn: "nolog",
        logLevelOut: "nolog",
      },
      fw,
    );

    this.firewallRules = new proxmox.network.FirewallRules(
      `${name}-fw-rules`,
      {
        nodeName: PVE.node,
        containerId: host.id,
        rules: [
          ...["SSH", "HTTP", "HTTPS"].map((macro) => ({
            enabled: true,
            type: "in",
            action: "ACCEPT",
            macro,
          })),
          ...(host.firewallRules ?? []),
        ],
      },
      fw,
    );

    const subdomain = `${host.hostname}.${PVE.node}`;
    for (const [suffix, record] of [
      ["base", subdomain],
      ["wildcard", `*.${subdomain}`],
    ]) {
      new porkbun.DnsRecord(
        `${name}-${suffix}-dns-record`,
        { domain: PVE.zone, subdomain: record, content: this.ip, type: "A" },
        {
          provider: args.porkbunProvider,
          parent: this,
          deleteBeforeReplace: true,
        },
      );
    }

    this.registerOutputs({ ip: this.ip });
  }
}
