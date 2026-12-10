import * as fs from "node:fs";
import * as path from "node:path";
import * as pulumi from "@pulumi/pulumi";
import * as command from "@pulumi/command";

/**
 * doco-cd's own compose file. The bootstrap runs the same image against the
 * same repository and reference, so this file is the only place to change
 * them.
 */
const COMPOSE_FILE = path.join(
  __dirname,
  "..",
  "stacks",
  "doco-cd",
  "compose.yaml",
);

// Must match the `sops_age_key` secret in the compose file.
const AGE_KEY_DIR = "/opt/doco-cd";
const AGE_KEY_FILE = `${AGE_KEY_DIR}/sops_age_key.txt`;
// Must match the `/data` bind mount in the compose file.
const DATA_DIR = "/srv/doco-cd/data";
// Members can read the /void datasets; the GID matches their mapped owner.
const VOID_ACCESS_GID = 10000;

export interface DocoCdArgs {
  hostname: string;
  ip: string;
  sshPrivateKey: pulumi.Input<string>;
  /** age identity that decrypts the host's SOPS files */
  sopsAgeKey: pulumi.Input<string>;
  dependsOn: pulumi.Input<pulumi.Resource>[];
}

/**
 * Prepares a fresh LXC for Docker and bootstraps doco-cd on it. From then on
 * doco-cd deploys every stack in hosts/<hostname>/.doco-cd.yml from git,
 * itself included, so Pulumi never deploys containers.
 *
 * Every step is idempotent: the command re-runs when this script, the age key
 * or doco-cd's image or repository change, and apart from rewriting the key
 * and converging host packages that is a no-op once doco-cd is running.
 */
export class DocoCd extends pulumi.ComponentResource {
  public readonly bootstrap: command.remote.Command;

  constructor(
    name: string,
    args: DocoCdArgs,
    opts?: pulumi.ComponentResourceOptions,
  ) {
    super("HaC:platform:DocoCd", name, {}, opts);

    const { image, repoUrl, reference } = readComposeFile();

    const script = `set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
apt_get() { apt-get -o DPkg::Lock::Timeout=300 "$@"; }

# Written in place rather than replaced, so a running doco-cd sees a rotated key
# through its bind mount.
install -d -m 700 ${AGE_KEY_DIR}
(umask 077 && cat > ${AGE_KEY_FILE})

# Key-only SSH. sshd keeps the first value it reads, so this file sorts first.
cat > /etc/ssh/sshd_config.d/00-hardening.conf <<'EOF'
PermitRootLogin prohibit-password
PasswordAuthentication no
KbdInteractiveAuthentication no
MaxAuthTries 2
X11Forwarding no
AllowAgentForwarding no
EOF
sshd -t
systemctl try-reload-or-restart ssh

getent group void-access >/dev/null || groupadd -g ${VOID_ACCESS_GID} void-access
usermod -aG void-access root

apt_get update
apt_get -y full-upgrade
apt_get install -y ca-certificates curl unattended-upgrades
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF

# Docker's apt repository, as documented at
# https://docs.docker.com/engine/install/debian/
if ! command -v docker >/dev/null; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
  cat > /etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/debian
Suites: $(. /etc/os-release && echo "$VERSION_CODENAME")
Components: stable
Signed-By: /etc/apt/keyrings/docker.asc
EOF
  apt_get update
  apt_get install -y docker-ce docker-ce-cli containerd.io
fi

if [ -n "$(docker ps -aq --filter label=com.docker.compose.project=doco-cd)" ]; then
  echo 'doco-cd is already deployed and updates itself from git'
  exit 0
fi

# Clones the repository, deploys every stack in the host's deploy config once
# and exits, leaving a doco-cd container that manages itself.
# https://doco.cd/latest/Advanced/Self-Updating/#bootstrap
install -d -m 755 ${DATA_DIR}
docker run --rm \\
  -v /var/run/docker.sock:/var/run/docker.sock \\
  -v ${DATA_DIR}:/data \\
  -v ${AGE_KEY_FILE}:/run/secrets/sops_age_key:ro \\
  -e SOPS_AGE_KEY_FILE=/run/secrets/sops_age_key \\
  -e SELF_UPDATE_ENABLED=true \\
  -e DEPLOY_CONFIG_BASE_DIR=hosts/${args.hostname}/ \\
  -e POLL_CONFIG='- url: ${repoUrl}
  reference: ${reference}' \\
  '${image}' apply-self --bootstrap
`;

    this.bootstrap = new command.remote.Command(
      `${name}-bootstrap`,
      {
        connection: {
          host: args.ip,
          user: "root",
          privateKey: args.sshPrivateKey,
        },
        create: script,
        stdin: args.sopsAgeKey,
        addPreviousOutputInEnv: false,
      },
      {
        parent: this,
        dependsOn: args.dependsOn,
        additionalSecretOutputs: ["stdout", "stderr"],
      },
    );

    this.registerOutputs({ bootstrap: this.bootstrap });
  }
}

function readComposeFile() {
  const compose = fs.readFileSync(COMPOSE_FILE, "utf8");

  const find = (pattern: RegExp, what: string) => {
    const value = compose.match(pattern)?.[1];
    if (!value) {
      throw new Error(`Could not find ${what} in ${COMPOSE_FILE}`);
    }
    return value;
  };

  return {
    image: find(
      /^\s*image:\s*(ghcr\.io\/kimdre\/doco-cd:\S+)\s*$/m,
      "the doco-cd image",
    ),
    repoUrl: find(/^\s*-\s*url:\s*(\S+)\s*$/m, "the POLL_CONFIG url"),
    reference: find(/^\s*reference:\s*(\S+)\s*$/m, "the POLL_CONFIG reference"),
  };
}
