/**
 * Checks what doco-cd will deploy, without any decryption keys:
 *
 *  - every deployment in hosts/<host>/.doco-cd.yml renders with
 *    `docker compose config`, using the deployment's environment plus its
 *    env_files. SOPS-encrypted dotenv files keep their keys in the clear, so
 *    `${VAR:?}` references are checked against them; the values are
 *    ciphertext, which is fine for rendering.
 *  - every *.sops.* file is actually encrypted.
 *
 * Usage: node scripts/validate-stacks.mts
 */
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { parseAllDocuments } from "yaml";

interface Deployment {
  name: string;
  working_dir?: string;
  compose_files?: string[];
  environment?: Record<string, string>;
  env_files?: string[];
  depends_on?: string[];
}

const root = join(import.meta.dirname, "..");
const errors: string[] = [];

const parseDotenv = (path: string) =>
  Object.fromEntries(
    readFileSync(path, "utf8")
      .split("\n")
      .filter((line) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(line))
      .filter((line) => !line.startsWith("sops_"))
      .map((line) => {
        const at = line.indexOf("=");
        return [line.slice(0, at), line.slice(at + 1)];
      }),
  );

function checkDeployment(
  host: string,
  deployment: Deployment,
  names: Set<string>,
) {
  const where = `hosts/${host}: ${deployment.name}`;
  const dir = join(root, deployment.working_dir ?? ".");
  const env: Record<string, string> = {};

  for (const file of deployment.env_files ?? []) {
    const path = join(dir, file);
    if (!existsSync(path)) {
      errors.push(`${where}: env file ${file} does not exist`);
      return;
    }
    Object.assign(env, parseDotenv(path));
  }
  Object.assign(env, deployment.environment);

  for (const dependency of deployment.depends_on ?? []) {
    if (!names.has(dependency)) {
      errors.push(`${where}: depends on unknown deployment ${dependency}`);
    }
  }

  const files = (deployment.compose_files ?? ["compose.yaml"]).flatMap((f) => [
    "-f",
    join(dir, f),
  ]);
  const result = spawnSync(
    "docker",
    ["compose", "--project-directory", dir, ...files, "config", "--quiet"],
    // only the deployment's variables, like doco-cd without PASS_ENV
    {
      env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env },
      encoding: "utf8",
    },
  );
  if (result.status !== 0 || result.stderr.trim()) {
    errors.push(
      `${where}: ${result.stderr.trim() || "docker compose config failed"}`,
    );
  }
}

for (const host of readdirSync(join(root, "hosts"))) {
  const path = join(root, "hosts", host, ".doco-cd.yml");
  if (!existsSync(path)) continue;

  const deployments = parseAllDocuments(readFileSync(path, "utf8")).map(
    (doc) => doc.toJS() as Deployment,
  );
  const names = new Set(deployments.map((d) => d.name));
  for (const deployment of deployments) {
    checkDeployment(host, deployment, names);
  }
  console.log(`hosts/${host}: checked ${deployments.length} deployments`);
}

const sopsFiles = spawnSync(
  "git",
  ["ls-files", "--cached", "--others", "--exclude-standard", "*.sops.*"],
  { cwd: root, encoding: "utf8" },
)
  .stdout.split("\n")
  .filter((file) => file && !/(^|\/)\.sops\.yaml$/.test(file));
for (const file of sopsFiles) {
  const content = readFileSync(join(root, file), "utf8");
  if (!content.includes("ENC[") || !content.includes("sops")) {
    errors.push(`${file}: not SOPS-encrypted`);
  }
}
console.log(`checked ${sopsFiles.length} SOPS files`);

if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
