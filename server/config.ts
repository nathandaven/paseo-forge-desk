import { randomUUID } from "node:crypto";
import type {
  ConnectionDraft,
  ConnectionSummary,
} from "../shared/connectionSettings.ts";
import { connect } from "./providers.ts";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
const run = promisify(execFile);
const segment = z
  .string()
  .regex(/^[\w.-]+$/)
  .refine((x) => x !== "." && x !== "..");
const repository = z.string().refine((v) => {
  const p = v.split("/");
  return p.length === 2 && p.every((s) => segment.safeParse(s).success);
});
const entry = z.object({
  id: segment,
  kind: z.enum(["forgejo", "gitea", "github"]),
  url: z
    .string()
    .url()
    .refine((v) => {
      const u = new URL(v);
      return (
        (u.protocol === "https:" ||
          (u.protocol === "http:" &&
            ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname))) &&
        !u.username &&
        !u.password &&
        !u.search &&
        !u.hash
      );
    }),
  token: z.string().optional(),
  tokenEnv: z.string().optional(),
  repositories: z.array(repository).default([]),
  sshHosts: z.string().array().default([]),
});
export type Connection = z.infer<typeof entry>;
const binding = z.object({ connection: z.string(), repo: repository });
const schema = z.object({
  connections: z.array(entry),
  bindings: z.record(z.string(), binding).default({}),
});
function configFile() {
  return (
    process.env.FORGE_DESK_CONFIG ||
    join(homedir(), ".config", "forge-desk", "connections.json")
  );
}
function envConnection(): Connection | undefined {
  const token = process.env.FORGEJO_TOKEN?.trim();
  const host = process.env.FORGEJO_HOST?.trim();
  const url = process.env.FORGEJO_URL?.trim();
  if (!token || (!host && !url)) return;
  try {
    const raw = url || (/^https?:\/\//.test(host!) ? host! : "https://" + host);
    const u = new URL(raw);
    const user = process.env.FORGEJO_USERNAME?.trim();
    const id =
      user && segment.safeParse(user).success
        ? user
        : u.hostname.replace(/[^\w.-]/g, "-");
    if (!id) return;
    const parsed = entry.safeParse({
      id,
      kind: "forgejo",
      url: u.origin + u.pathname.replace(/\/+$/, ""),
      tokenEnv: "FORGEJO_TOKEN",
    });
    return parsed.success ? parsed.data : undefined;
  } catch {
    return;
  }
}
function sameOrigin(a: string, b: string) {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}
function allConnections(config: z.infer<typeof schema>) {
  const fromEnv = envConnection();
  if (
    !fromEnv ||
    config.connections.some(
      (c) => c.id === fromEnv.id || sameOrigin(c.url, fromEnv.url),
    )
  )
    return config.connections;
  return [...config.connections, fromEnv];
}
export async function settings() {
  try {
    return schema.parse(JSON.parse(await readFile(configFile(), "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      return schema.parse({ connections: [] });
    throw Error(
      "Configure connections.json for Forge on the daemon host, and check its format.",
    );
  }
}
export async function connectionList() {
  return allConnections(await settings()).map(
    ({ id, kind, url, tokenEnv }) => ({
      id,
      kind,
      url,
      ...(tokenEnv ? { tokenEnv } : {}),
    }),
  );
}

let pendingSave = Promise.resolve();
export function checkConnection(draft: ConnectionDraft) {
  if (!draft.save) return checkAndSave(draft);
  return queued(() => checkAndSave(draft));
}
function queued<T>(operation: () => Promise<T>) {
  const result = pendingSave.then(operation);
  pendingSave = result.then(
    () => {},
    () => {},
  );
  return result;
}
async function checkAndSave(draft: ConnectionDraft) {
  const config = await settings();
  const current =
    config.connections.find((c) => c.id === draft.id) ??
    (envConnection()?.id === draft.id ? envConnection() : undefined);
  if (draft.create && current)
    throw Error("That connection name already exists.");
  if (!draft.create && !current)
    throw Error("The connection was removed. Reopen settings.");
  const url = draft.url.trim().replace(/\/+$/, "");
  const input = draft.token.trim();
  const tokenEnv =
    /^[A-Za-z_][A-Za-z0-9_]*$/.test(input) && process.env[input] !== undefined
      ? input
      : undefined;
  const token = tokenEnv ? "" : input;
  const envToken = process.env.FORGEJO_TOKEN?.trim();
  const fallback =
    draft.kind !== "github" &&
    envToken &&
    !current?.token &&
    !current?.tokenEnv;
  if (
    draft.kind !== "github" &&
    !token &&
    !tokenEnv &&
    !fallback &&
    (!current || url !== current.url.replace(/\/+$/, ""))
  ) {
    throw Error(
      "Enter a token or an environment variable name, or set FORGEJO_TOKEN on the daemon host.",
    );
  }
  if (
    current &&
    current.kind !== draft.kind &&
    !token &&
    !tokenEnv &&
    !fallback
  )
    throw Error(
      "Enter the token again when changing an existing connection's service type.",
    );
  const parsed = entry.safeParse({
    ...current,
    id: draft.id,
    kind: draft.kind,
    url,
    ...(token
      ? { token, tokenEnv: undefined }
      : tokenEnv
        ? { token: undefined, tokenEnv }
        : fallback
          ? { token: undefined, tokenEnv: "FORGEJO_TOKEN" }
          : {}),
  });
  if (!parsed.success)
    throw Error(
      "Check the connection name and instance root URL. Remote instances must use HTTPS.",
    );
  const connection = parsed.data;
  const login = await connect(connection, "").verifyLogin();
  if (draft.save) {
    const index = current ? config.connections.indexOf(current) : -1;
    if (index >= 0) config.connections[index] = connection;
    else config.connections.push(connection);
    await writeConfig(config);
  }
  return { login };
}
export function removeConnection(target: ConnectionSummary) {
  return queued(async () => {
    const config = await settings();
    const row = config.connections.find((c) => c.id === target.id);
    if (!row && envConnection()?.id === target.id)
      throw Error(
        "This connection comes from FORGEJO_HOST and FORGEJO_TOKEN. Remove those environment variables to delete it.",
      );
    if (!row) return {};
    if (row.url !== target.url || row.kind !== target.kind)
      throw Error(
        "The server configuration changed. Reopen settings to confirm.",
      );
    config.connections = config.connections.filter((c) => c.id !== target.id);
    for (const [workspace, binding] of Object.entries(config.bindings)) {
      if (binding.connection === target.id) delete config.bindings[workspace];
    }
    await writeConfig(config);
    return {};
  });
}
async function writeConfig(config: z.infer<typeof schema>) {
  const file = configFile();
  const temp = file + "." + randomUUID() + ".tmp";
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  try {
    await writeFile(temp, JSON.stringify(config, null, 2) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
}
function repositoryFromRemote(remote: string, c: Connection) {
  try {
    const scp =
      !remote.includes("://") && remote.match(/^(?:[^@/]+@)?([^:/]+):(.+)$/);
    const u = new URL(scp ? "ssh://" + scp[1] + "/" + scp[2] : remote);
    const base = new URL(c.url);
    let path = u.pathname.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "");
    if (u.protocol === "ssh:") {
      if (
        ![base.hostname, ...c.sshHosts].some(
          (host) => host.toLowerCase() === u.hostname.toLowerCase(),
        )
      )
        return;
    } else {
      if (u.origin !== base.origin) return;
      const prefix = base.pathname.replace(/^\/+|\/+$/g, "");
      if (prefix && !path.startsWith(prefix + "/")) return;
      if (prefix) path = path.slice(prefix.length + 1);
    }
    if (repository.safeParse(path).success) return path;
  } catch {
    /* Unrecognized or local remote. */
  }
}
export function matches(remote: string, c: Connection, repo: string) {
  return repositoryFromRemote(remote, c) === repo;
}

async function workspaceRemotes(cwd?: string) {
  if (!cwd) return [];
  try {
    const { stdout } = await run("git", ["-C", cwd, "remote", "-v"], {
      timeout: 3000,
    });
    return stdout.split("\n").flatMap((line) => {
      const m = /^(\S+)\s+(.+) \(fetch\)$/.exec(line);
      return m ? [{ name: m[1], url: m[2] }] : [];
    });
  } catch {
    return [];
  }
}

async function submoduleUrls(cwd?: string) {
  if (!cwd) return [];
  try {
    const git = (args: string[]) =>
      run("git", ["-C", cwd, ...args], { timeout: 3000 });
    const root = (await git(["rev-parse", "--show-toplevel"])).stdout.trimEnd();
    const { stdout } = await git([
      "config",
      "--no-includes",
      "-z",
      "-f",
      join(root, ".gitmodules"),
      "--get-regexp",
      "^submodule\\..*\\.url$",
    ]);
    return stdout
      .split("\0")
      .filter(Boolean)
      .map((record) => record.slice(record.indexOf("\n") + 1));
  } catch {
    return [];
  }
}
function moduleRemote(url: string, parent?: string) {
  if (!/^\.\.?\//.test(url)) return url;
  if (!parent) return "";
  try {
    const scp =
      !parent.includes("://") && parent.match(/^(?:[^@/]+@)?([^:/]+):(.+)$/);
    const base = scp ? "ssh://" + scp[1] + "/" + scp[2] : parent;
    return new URL(url, base.replace(/\/+$/, "") + "/").href;
  } catch {
    return "";
  }
}

export async function searchRepositories(id: string, q: string, page: number) {
  const c = allConnections(await settings()).find((x) => x.id === id);
  if (!c) throw Error("Could not find the server connection.");
  return connect(c, "").searchRepositories(q, page);
}

export async function discover(workspaceId: string, cwd?: string) {
  const cfg = await settings(),
    connections = allConnections(cfg),
    [remotes, modules] = await Promise.all([
      workspaceRemotes(cwd),
      submoduleUrls(cwd),
    ]);
  const choices: {
    connection: string;
    repo: string;
    kind: Connection["kind"];
  }[] = [];
  function add(c: Connection, repo: string) {
    const existing = choices.find(
      (x) => x.connection === c.id && x.repo === repo,
    );
    if (existing) return existing;
    const choice = { connection: c.id, repo, kind: c.kind };
    choices.push(choice);
    return choice;
  }
  const detected = new Set<(typeof choices)[number]>(),
    origins = new Set<(typeof choices)[number]>();
  for (const remote of remotes)
    for (const c of connections) {
      const repo = repositoryFromRemote(remote.url, c);
      if (!repo) continue;
      const choice = add(c, repo);
      detected.add(choice);
      if (remote.name === "origin") origins.add(choice);
    }
  const binding = cfg.bindings[workspaceId];
  const boundConnection = connections.find((c) => c.id === binding?.connection);
  const explicit = boundConnection && add(boundConnection, binding.repo);
  const candidates = origins.size ? origins : detected;
  const parent =
    remotes.find((r) => r.name === "origin") ??
    (remotes.length === 1 ? remotes[0] : undefined);
  const submodules: { connection: string; repo: string }[] = [];
  for (const url of modules) {
    const remote = moduleRemote(url, parent?.url);
    for (const c of connections) {
      const repo = repositoryFromRemote(remote, c);
      if (
        repo &&
        !submodules.some((r) => r.connection === c.id && r.repo === repo)
      )
        submodules.push({ connection: c.id, repo });
    }
  }
  return {
    choices,
    submodules,
    connections: connections.map((c) => c.id),
    preferred: explicit || (candidates.size === 1 ? [...candidates][0] : null),
  };
}

export async function resolveTarget(
  id: string,
  repo: string,
  cwd?: string,
  workspaceId?: string,
  browse = false,
) {
  const cfg = await settings();
  const bound = workspaceId ? cfg.bindings[workspaceId] : undefined;
  const c = allConnections(cfg).find((x) => x.id === id);
  if (
    c &&
    ((browse && repository.safeParse(repo).success) ||
      (bound?.connection === id && bound.repo === repo) ||
      c.repositories.includes(repo) ||
      (await workspaceRemotes(cwd)).some((r) => matches(r.url, c, repo)))
  )
    return c;
  throw Error(
    "The repository is not in the workspace's Git remotes or the connection list.",
  );
}
