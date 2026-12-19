import * as pulumi from "@pulumi/pulumi";
import * as proxmox from "@muhlba91/pulumi-proxmoxve";
import * as porkbun from "@pulumi/porkbun";
import { HOSTS, PVE } from "./hosts";
import { Lxc } from "./lxc";
import { DocoCd } from "./doco-cd";

const config = new pulumi.Config();
/** age identities by hostname, each decrypting that host's SOPS files */
const sopsAgeKeys =
  config.requireSecretObject<Record<string, string>>("sopsAgeKeys");
const sshPrivateKey = config.requireSecret("sshPrivateKey");

const proxmoxProvider = new proxmox.Provider("proxmox", {
  endpoint: PVE.endpoint,
  // the node serves its self-signed certificate
  insecure: true,
  // bind mounts can only be set by root@pam with a password, not a token
  username: config.requireSecret("pveUsername"),
  password: config.requireSecret("pvePassword"),
});

const porkbunProvider = new porkbun.Provider("porkbun", {
  apiKey: config.requireSecret("porkbunApiKey"),
  secretKey: config.requireSecret("porkbunSecretKey"),
});

// http://download.proxmox.com/images/system/
const template = new proxmox.download.File(
  "debian-13-template",
  {
    nodeName: PVE.node,
    datastoreId: "local",
    contentType: "vztmpl",
    url: "http://download.proxmox.com/images/system/debian-13-standard_13.1-2_amd64.tar.zst",
    checksum:
      "5aec4ab2ac5c16c7c8ecb87bfeeb10213abe96db6b85e2463585cea492fc861d7c390b3f9c95629bf690b95e9dfe1037207fc69c0912429605f208d5cb2621f8",
    checksumAlgorithm: "sha512",
    overwriteUnmanaged: true,
  },
  { provider: proxmoxProvider, retainOnDelete: true },
);

const bootstraps: pulumi.Resource[] = [];

export const hosts = Object.fromEntries(
  HOSTS.map((host) => {
    const lxc = new Lxc(host.hostname, {
      host,
      templateFileId: template.id,
      rootPassword: config.requireSecret("containerRootPassword"),
      sshPublicKey: config.require("sshPublicKey"),
      proxmoxProvider,
      porkbunProvider,
    });

    const docoCd = new DocoCd(`${host.hostname}-doco-cd`, {
      hostname: host.hostname,
      ip: lxc.ip,
      sshPrivateKey,
      sopsAgeKey: sopsAgeKeys.apply((keys) => {
        const key = keys[host.hostname];
        if (!key) {
          throw new Error(`sopsAgeKeys.${host.hostname} is not set`);
        }
        return key;
      }),
      dependsOn: [lxc.container, lxc.firewallRules],
    });
    bootstraps.push(docoCd.bootstrap);

    return [host.hostname, lxc.ip];
  }),
);

// Enable only the guest firewalls; the Proxmox host firewall stays disabled.
// The default policies preserve current host and forwarding behavior.
new proxmox.cluster.FirewallLegacy(
  "cluster-firewall",
  {
    enabled: true,
    ebtables: true,
    forwardPolicy: "ACCEPT",
    inputPolicy: "ACCEPT",
    outputPolicy: "ACCEPT",
  },
  { provider: proxmoxProvider, dependsOn: bootstraps },
);
