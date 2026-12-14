# Design: migrate HaC app deployment to doco-cd

Status: proposed. Nothing in this document has been implemented yet.

## Summary

Keep Proxmox and unprivileged LXCs. Hand all app deployment to one
[doco-cd](https://doco.cd) instance per LXC, using the setup already proven in
[PaC](../../pac). Cut Pulumi back to infrastructure only: LXCs, mounts,
firewall, DNS, and a one-time bootstrap. Replace Handlebars and Pulumi config
secrets with Compose `${VAR}` substitution plus [SOPS](https://getsops.io/) files.

## LXC vs VM

**Stay on LXC**, with one required change and one optional exception.

- **Why LXC still fits:**
  - The `admin` and `backup` hosts mostly bind-mount ZFS datasets
    (`/void/*`, `/fast/appdata`). LXC does that for free. A VM would need
    virtiofs or NFS, plus a kernel and fixed RAM per host.
  - Ollama has no GPU passthrough, so a VM wouldn't gain anything there either.
- **Required change: remove `provisioners/ansible/configure-apparmor-unconfined.yaml`.**
  - That playbook turns off AppArmor, which is the main layer between Docker and
    the host kernel.
  - It was the standard workaround for the November 2025 runc fix
    (CVE-2025-52881) that broke Docker in LXC.
  - Forum reports say PVE 9.1 loosened AppArmor for containers with nesting
    enabled, so Docker now runs with it on.
  - Check `pveversion` ≥ 9.1 first. The rebuilt LXCs are created without the
    block; confirm Docker starts on the first one before building the rest.
- **Optional exception: hermes.**
  - It's an autonomous LLM agent holding a GitHub token, a kubeconfig and a
    shell, so it's the riskiest workload.
  - If a real kernel boundary is wanted anywhere, put just hermes in a small
    2–4 GB VM and leave ollama and open-webui in the `ai` LXC.
  - Otherwise leaving it in the LXC is reasonable.

## Target layout

```text
hac/
  pulumi/                 # infra only, a few hundred lines in the style of PaC
    hosts.ts              # 3 hosts as typed TS objects (replaces TOML + zod + handlebars)
    lxc.ts                # Container, firewall, Porkbun DNS
    doco-cd.ts            # adapted from PaC: age key + one-time doco-cd bootstrap
  hosts/{admin,backup,ci}/.doco-cd.yml   # which stacks each host runs, plus HOST/HOST_DOMAIN env
  stacks/<stack>/compose.yaml            # plain Compose files that Renovate reads natively
  stacks/<stack>/*.sops.{env,yml}        # secrets
  .sops.yaml              # recipients chosen by path: each host's key + the operator's
```

### How deployment works

- Each LXC runs doco-cd and apprise from the same `stacks/doco-cd/compose.yaml`.
- `DEPLOY_CONFIG_BASE_DIR=hosts/<host>/` picks that host's stack list.
- doco-cd polls `main`, so nothing connects in to the hosts.
- The `traefik` network is created by the traefik stack. Other stacks wait for
  it with doco-cd's `depends_on`. This replaces the Pulumi command that created
  the network.
- The repo is public. Private repos would need a read-only access token for
  doco-cd.

### What replaces each piece of today's code

| Today                                                                                | Replacement                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{{{domainForApp "x"}}}`, `@lxc.hostname`                                            | `x.${HOST_DOMAIN}`, `${HOST}` from the host's `.doco-cd.yml` `environment:`                                                                                                                 |
| `lxc#admin#homepage:SECRET_*` (30 keys)                                              | `stacks/homepage/secrets.sops.env` using homepage's built-in `{{HOMEPAGE_VAR_*}}`                                                                                                           |
| Templated traefik dynamic files, dozzle `users.yaml`                                 | SOPS-encrypted files. doco-cd decrypts any SOPS file in the repo at deploy time, no renaming needed                                                                                         |
| `hosts/stacks/hermes/post-deploy.sh` (SSH, copy, restart)                            | An init service gated with `service_completed_successfully`, the same pattern as `hermes-tools`. doco-cd has no shell hooks                                                                 |
| `provisioners/scripts/install-docker.sh` (`curl \| sh`) and the ansible provisioners | One idempotent bootstrap script run by Pulumi: Debian `docker.io` (or Docker's signed apt repo if doco-cd needs a newer API), unattended-upgrades, sshd drop-in, age key, doco-cd bootstrap |
| `provisioners/ansible/configure-tun-access.yaml`                                     | The Proxmox provider's own `device_passthrough` setting for LXCs, if TUN is still needed                                                                                                    |
| CI Pushover step                                                                     | doco-cd notifications through apprise, as in PaC                                                                                                                                            |

### What gets deleted (done on the branch)

- `libs/templates`
- `libs/schema`
- `src/config-parser`
- `src/config-schema`
- `src/provisioner-engine`
- `src/resources/compose-stack.ts`
- `sdks/ansible`
- `provisioners/`
- the TOML host files under `hosts/pve` and `hosts/lxc`

Also removed: `index.ts`, the old `Pulumi.yaml`/`Pulumi.homelab.yaml`, the
`@pulumi/command` patch, the unused dependencies, and Renovate rules for images
no longer in the repository. That's about 4.7k lines plus one generated SDK. The README bug where replacing a
container doesn't replace its child resources also goes away, because stacks are
no longer Pulumi children.

## Security changes

| Area                  | Today                                                                                              | Proposed                                                                                                                                                                    |
| --------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CI reach into the LAN | GitHub Actions joins Tailscale with root SSH to every LXC and the PVE password, via the passphrase | CI only runs lint and `docker compose config`. Nothing in GitHub can reach the homelab                                                                                      |
| Who can read secrets  | One Pulumi passphrase decrypts everything                                                          | One age key per host. Compromising `ai` doesn't expose homepage's API keys                                                                                                  |
| Kernel confinement    | AppArmor off on all 3 LXCs                                                                         | AppArmor on (PVE ≥ 9.1)                                                                                                                                                     |
| Docker socket         | traefik, dozzle, homepage and loggifly mount it directly, loggifly read-write                      | A socket proxy (e.g. `wollomatic/socket-proxy`) that only exposes reads, plus restart for loggifly. Turn off `DOZZLE_ENABLE_SHELL`, which effectively gives root in the LXC |
| SSH                   | `PermitRootLogin yes`                                                                              | `prohibit-password`. Only the bootstrap and break-glass access use it                                                                                                       |

doco-cd itself still needs near-full Docker access. A socket proxy narrows that
but can't make it read-only, which is true of any CD tool.

### Decision: run Pulumi locally only

- Infra changes on 3 LXCs are rare.
- Taking the passphrase, the Tailscale OAuth credentials and the LXC key out of
  GitHub is the biggest single security win.
- Cost: no more `pulumi preview` PR comments on Proxmox/Porkbun provider bumps.

### What is lost: the deploy approval gate

- Today a GitHub environment approval gates each deploy.
- With doco-cd, every commit to `main` deploys.
- To get the gate back, use one of:
  - branch protection on `main` with required review, or
  - point doco-cd at a `deploy` branch that is fast-forwarded by hand.

## Implementation notes

- **The `ai` LXC (CT 208) is retired.** It is not rebuilt, and hermes, ollama
  and open-webui are no longer in the repository; the old stack's destroy
  removes the container. Its app data stays in `/fast/appdata/ai` (bind mount,
  not deleted) until removed by hand. The references to `ai` and hermes in the
  design above are historical.
- **The `ci` LXC (CT 214)**, added on `main` after this plan was written, is
  rebuilt like the others: traefik, dozzle and `forgejo-runner`. The runner's
  `config.yaml` is a Compose `configs:` entry filled from
  `stacks/forgejo-runner/secrets.sops.env`. It authenticates with the
  `server.connections` UUID and token, so there is no registration step, and its
  cache stays in `/fast/appdata/ci`. Its homepage entry no longer lists
  `forgejo-runner`, which has no web UI, so its site monitor always failed.

Step 1 is implemented on the `feat/doco-cd` branch. Where it differs from the
design above:

- **Config files with secrets** (the traefik OIDC middleware, loggifly's
  config) are Compose `configs:` with inline `content:` interpolated from the
  stack's `secrets.sops.env`, as in PaC, rather than SOPS-encrypted YAML files.
  Every secret is therefore a dotenv key, and diffs of the files stay readable.
- **Docker** comes from Docker's apt repository, not Debian's `docker.io`. The
  current hosts run Docker 29.5; Debian 13 ships 26.1.
- **Dropped as unused:**
  - dozzle's `users.yaml`, because `DOZZLE_AUTH_PROVIDER` was never enabled.
  - on `backup`: the `git` user, the copied root SSH key and the forgejo
    port 222 rule, all left over from when forgejo ran there.
  - the traefik container's `OIDC_*` environment variables, because the
    middleware file held the values itself.
  - the `homepage/` service-widget secrets, because no stack still deployed
    has a widget that uses them.
- **Behaviour changes:** `DOZZLE_ENABLE_SHELL=false`. Homepage's managed config
  files are mounted read-only over `/docker/homepage`, which keeps its logs and
  default files. Hermes's `post-deploy.sh` became the `hermes-config` one-shot
  service, which installs `config.yaml` only when the repo copy changes.
- **Deferred:** the Docker socket proxy. Each consumer (traefik, homepage,
  loggifly's restart action, dozzle's actions) needs its own API allowlist,
  and getting that wrong breaks the stack on rebuild day. Do it as a follow-up.
- **MAC addresses** change when the LXCs are recreated. IPs are static inside
  the containers, but router rules or client names tied to a MAC need updating.

### Step 1 proof

- `node scripts/validate-stacks.mts`: every deployment renders and every SOPS
  file is encrypted.
- Each host's age key decrypts exactly the secrets of the stacks it runs.
- `docker compose config` of every new stack, with decrypted secrets, against
  the rendered files on the running hosts: ollama, open-webui, pocket-id and
  syncthing are identical. traefik, dozzle, homepage and hermes differ only by
  the changes listed above, and the OIDC middleware, loggifly config and
  homepage config files are identical once parsed.
- `pulumi preview -s homelab`: 28 resources to create, no errors.

## Migration plan: destroy and rebuild

All LXCs are destroyed together with `pulumi destroy` on the old `homelab`
stack, then recreated by the new platform. Expect a full homelab outage between
the two steps, including pocket-id (OIDC) and DNS.

### Why app data survives `pulumi destroy`

Checked against the current code:

- Every stack keeps its state under `/docker/...` in the container. That path is
  a bind mount of `/fast/appdata/<host>` on the PVE node. No stack uses named
  Docker volumes.
- The other mounts (`/void/*`, `/fast/appdata` → `/mnt/...`) are bind mounts
  too. Proxmox never deletes bind-mount sources when it destroys a container.
- The resource that creates `/fast/appdata/<host>` has a `delete` of `rm -rf`,
  but it is marked `retainOnDelete: true`, so destroy skips that command.
- The Debian template download has `retain_on_delete = true`.
- `docker compose down` runs without `-v`, and there are no volumes to remove
  anyway.

What _is_ lost is everything on each container's root disk:

- `/etc/pulumi/stacks/*`: the rendered compose files plus the relative mounts
  (homepage `./config`, loggifly `./config`, dozzle `users.yaml`). These are
  rendered from the repo, so the new stacks recreate them. If a service wrote
  to them at runtime, those writes are gone.
- `/root`, `/home/git` on `backup`, crontabs, SSH host keys, and anything
  installed by hand.
- Porkbun DNS records and per-container firewall rules. The new platform
  recreates both.

### Step 0: prerequisites (no runtime change)

- Confirm `pveversion` ≥ 9.1. The new LXCs are created _without_ the AppArmor
  unconfined block. If Docker fails on them, the fallback is to add that block
  back for now, not to stay on the old platform.
- Generate one age key per host.
- Write `.sops.yaml` with path-based recipients: each stack is encrypted to the
  keys of the hosts that run it, plus the operator's key.

### Step 1: build the new platform alongside the old (no runtime change)

- Add `pulumi/`, `stacks/`, the SOPS files and `hosts/<h>/.doco-cd.yml` next to
  the existing code, as a **new Pulumi project/stack**. The old `homelab` stack
  and its config stay intact, because they are the rollback path and the source
  of the secrets.
- Move secret values into SOPS from
  `pulumi config --stack homelab --show-secrets`.
- Use the same CT IDs (202, 213, 214), hostnames and network settings. The
  container IP comes from the subnet and CT ID, so IPs, DNS targets, router
  rules and syncthing peers stay the same.
- Keep the containers unprivileged with the default ID mapping, and recreate the
  `void-access` group with GID 10000. Files already in `/fast/appdata` and
  `/void` are owned by the mapped IDs (100000+, 110000), so anything else breaks
  their permissions.
- For each stack, diff the normalized `docker compose config` of the new files
  against the rendered files under `/etc/pulumi/stacks/<stack>` on the running
  hosts. This is how equivalence is proven, so do it before step 3.

### Step 2: freeze and back up

- Merge `feat/doco-cd`. It replaces the `deploy-homelab` workflow with
  validation only; without that, any merge to `main`, including Renovate's,
  would run `pulumi up` on the old stack and recreate the LXCs out from under
  the new platform. Merging changes nothing at runtime: the old stack's
  program is untouched, and doco-cd is not running anywhere yet. It also has to
  happen before step 4, because the bootstrap clones `main`.
- Back up the old state with
  `pulumi stack export --stack homelab > homelab-state.json`.
- Back up each container's root disk: `vzdump <ctid> --mode stop`, or at least
  tar up `/etc/pulumi`, `/root` and `/home/git`. Stop mode also makes sure apps
  aren't writing to `/fast/appdata` mid-backup.
- Take a ZFS snapshot of the app data: `zfs snapshot -r fast/appdata@pre-doco-cd`
  (adjust the dataset name).

### Step 3: destroy the old platform (destructive, needs explicit go-ahead)

- The branch deletes the old program, so destroy from a checkout of the last
  pre-migration commit (`3098a674`, `main` before the merge), from a machine on
  the LAN, not CI:

  ```bash
  git worktree add ../hac-old 3098a674 && cd ../hac-old && pnpm install
  pulumi destroy --stack minchingtonak/HaC/homelab
  ```

  Both projects have a stack called `homelab`, so always give the old one's
  full name (`HaC`, not `HaC-platform`).

- Before confirming, read the preview. It should only list containers, their
  firewall resources, DNS records, compose stacks, provisioners and remote
  commands. The template file and the app-data directory resources must show as
  retained (deleted from state only, not on the node).
- Teardown SSHes into each container. If one is stopped, start it first, or
  those deletes fail.
- Check that `/fast/appdata/<host>` and `/void` are still populated.

### Step 4: bring up the new platform

- Run `pulumi up` on the new stack: LXCs, firewall, DNS, then the doco-cd
  bootstrap.
- Bring up `admin` first: traefik, then pocket-id, then the rest. Every other
  host's OIDC middleware depends on pocket-id.
- Then `backup` and `ci`.

### Step 5: verify

- Deploy notifications arrive.
- `docker compose ls` on each host lists the expected stacks.
- Services load through traefik, and the existing certificates from
  `/docker/traefik/letsencrypt` are reused (no new ACME orders).
- OIDC login works.
- Data is present: syncthing folders and pocket-id users.
- The forgejo runner shows as online in Forgejo and picks up a job.
- A trivial commit deploys on its own.
- Killing a container triggers reconciliation.

### Rollback

App data is untouched by both platforms, so rollback is only about the
containers:

- Run `pulumi destroy` on the new stack. Its container disks hold nothing that
  the repo or `/fast/appdata` doesn't already have.
- In the `3098a674` worktree from step 3, run
  `pulumi up --stack minchingtonak/HaC/homelab`. The old stack's config is
  still in Pulumi Cloud and in that commit, so this recreates the old LXCs and
  stacks.
- If something from an old root disk is missing, restore it from the step 2
  `vzdump` or tarball. If app data was damaged, roll back to the ZFS snapshot.

### Step 6: contract (separate step, destructive)

Do this only after step 5 passes on every host.

- `pulumi stack rm minchingtonak/HaC/homelab`. This removes the old config and
  its secrets (including the homepage widget keys that were not migrated), so
  do it only once the SOPS files are confirmed complete. Then
  `git worktree remove ../hac-old`.
- Remove the GitHub secrets
  (Tailscale OAuth, LXC SSH key, Pulumi passphrase/token if Pulumi is now
  local-only).
- Drop the step 2 backups and the ZFS snapshot once nothing is missing.

## Open risks

- The PVE 9.1 AppArmor fix comes from forum reports and needs checking on the
  node.
- Bind mounts and device passthrough probably still require `root@pam` password
  auth against the Proxmox API, because API tokens may not be enough.
- The repo is public, so any secret that misses SOPS gets published. Add a
  gitleaks or `sops`-marker check to CI.
