import { readFile, realpath, stat } from "node:fs/promises";
import { resolve, relative, isAbsolute, basename } from "node:path";
import type { Command } from "../shared/contracts.ts";
export async function readAttachment(
  cmd: Extract<Command, { op: "attach" }>,
  cwd?: string,
) {
  let bytes: Uint8Array<ArrayBuffer>;
  let filename: string;
  if (cmd.base64 !== undefined) {
    if (
      [".", ".."].includes(cmd.file) ||
      cmd.file !== basename(cmd.file) ||
      cmd.file.includes("\\")
    )
      throw Error("Invalid attachment name.");
    bytes = new Uint8Array(Buffer.from(cmd.base64, "base64"));
    if (bytes.length > 2 * 1024 * 1024)
      throw Error("The device attachment is over 2 MiB.");
    filename = cmd.file;
  } else {
    if (
      !cwd ||
      isAbsolute(cmd.file) ||
      cmd.file.split(/[\\/]/).some((p) => p.startsWith("."))
    )
      throw Error("Choose a regular visible file inside the workspace.");
    const root = await realpath(cwd),
      path = await realpath(resolve(root, cmd.file)),
      rel = relative(root, path);
    if (
      !rel ||
      rel.startsWith("..") ||
      isAbsolute(rel) ||
      rel.split(/[\\/]/).some((p) => p.startsWith("."))
    )
      throw Error("The attachment must be inside the current workspace.");
    const info = await stat(path);
    if (!info.isFile() || info.size > 10 * 1024 * 1024)
      throw Error("The attachment must be a regular file of 10 MiB or less.");
    bytes = new Uint8Array(await readFile(path));
    filename = basename(path);
  }
  return { bytes, filename };
}
