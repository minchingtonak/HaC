# doco-cd cutover and rollback

Rebuild the `admin`, `backup`, and `ci` LXCs with the doco-cd platform. The `ai`
LXC is retired and is not recreated. Expect a full homelab outage during the
cutover.

Application data under `/fast/appdata` and `/void` is on Proxmox bind mounts and
survives container replacement. Container root disks do not: anything stored
outside those mounts must be backed up first. MAC addresses change when the
LXCs are recreated; IP addresses do not.

## Prerequisites

- Proxmox VE 9.1 or newer, for Docker under the default LXC AppArmor profile.
- The migration PR merged to `main`. Each host's bootstrap clones `main`.
- Pulumi Cloud access and `PULUMI_CONFIG_PASSPHRASE` set locally.
- `sopsAgeKeys.admin`, `sopsAgeKeys.backup`, and `sopsAgeKeys.ci` present in the
  `HaC-platform/homelab` Pulumi stack.
- Access to the Proxmox node for backups and ZFS snapshots.

Use the last commit on `main` before the migration merge for the old Pulumi
program. If `main` has not advanced since the PR opened, that is `3098a674`.

```bash
export OLD_MAIN=3098a674
git worktree add ../hac-old "$OLD_MAIN"
cd ../hac-old
pnpm install
```

## Cutover

### 1. Back up state and data

From the old worktree:

```bash
pulumi stack export --stack minchingtonak/HaC/homelab > homelab-state.json
```

On the Proxmox node, back up every old container, including the retired `ai`
container so a full rollback remains possible:

```bash
vzdump 202 208 213 214 --mode stop
```

Snapshot the application-data dataset, substituting its actual ZFS name:

```bash
zfs snapshot -r fast/appdata@pre-doco-cd
```

The stop-mode backup stops the LXCs. Start them again before destroying the old
stack so its remote delete commands can connect:

```bash
pct start 202 208 213 214
```

### 2. Destroy the old platform

From the old worktree:

```bash
pulumi destroy --stack minchingtonak/HaC/homelab
```

Review the destroy plan before confirming. The application-data directories and
Debian template must be retained, not deleted from the Proxmox node. Both the
old and new Pulumi projects have a stack named `homelab`, so use the old stack's
fully qualified name.

Afterward, confirm that `/fast/appdata` and `/void` still contain the expected
data.

### 3. Deploy the new platform

From the repository root on the migrated branch:

```bash
pulumi preview -s homelab
pulumi up -s homelab
```

Pulumi creates the LXCs, firewall rules, and DNS records, then bootstraps
doco-cd. If a host bootstrap fails, resolve that failure and rerun `pulumi up`;
the bootstrap is safe to retry.

### 4. Verify

- Each host sends deployment notifications through Pushover.
- `docker compose ls` shows the expected stacks on each host.
- Services load through Traefik and reuse the certificates under
  `/docker/traefik/letsencrypt`.
- Pocket ID authentication works.
- Syncthing folders and Pocket ID users are intact.
- The Forgejo runner is online and can pick up a job.
- A harmless change merged to `main` deploys automatically.
- Restarting or removing a managed container triggers reconciliation.

## Rollback

Use rollback only before removing the old Pulumi stack and backups. Application
data remains on the Proxmox bind mounts throughout.

1. From the migrated repository root, remove the new containers so their IDs and
   DNS records can be reused:

   ```bash
   pulumi destroy -s homelab
   ```

2. From the old worktree, recreate the previous platform:

   ```bash
   pulumi up --stack minchingtonak/HaC/homelab
   ```

3. If files from an old container root disk are missing, restore them from the
   `vzdump` archives.

4. Only if application data was damaged, restore the ZFS snapshot. Rolling back
   a snapshot discards writes made after it was taken and must be treated as a
   separate destructive operation.

## Cleanup after verification

Perform these steps only after every host passes verification:

```bash
pulumi stack rm minchingtonak/HaC/homelab
git worktree remove ../hac-old
```

Remove the obsolete GitHub secrets for Tailscale, LXC SSH, and the old Pulumi
workflow. Delete the state export, `vzdump` archives, and ZFS snapshot only when
they are no longer needed for rollback. Remove `/fast/appdata/ai` separately
only after confirming its data is no longer needed.
