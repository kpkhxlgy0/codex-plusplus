/**
 * Plist read/write. We use the `plist` package (XML plist) for the
 * common case (Electron writes Info.plist as XML). If we ever encounter a
 * binary plist we shell out to `plutil -convert xml1` on macOS.
 */
import { readFileSync, writeFileSync } from "node:fs";
import * as plist from "plist";
import { execFileSync } from "node:child_process";
import { platform } from "node:os";

export type Plist = Record<string, unknown>;

export function readPlist(path: string): Plist {
  let raw = readFileSync(path);
  // bplist00 magic
  if (raw[0] === 0x62 && raw[1] === 0x70 && raw[2] === 0x6c) {
    if (platform() !== "darwin") {
      throw new Error(`Binary plist at ${path}; need macOS plutil to convert.`);
    }
    execFileSync("plutil", ["-convert", "xml1", path]);
    raw = readFileSync(path);
  }
  // Avoid plist's OpenStep fallback, which can turn whitespace into an empty dictionary.
  const xml = raw.toString("utf8");
  const value = xml.trimStart().startsWith("<") ? plist.parse(xml) : null;
  if (
    value === null || typeof value !== "object" || Array.isArray(value) ||
    value instanceof Date || value instanceof Uint8Array
  ) {
    throw new Error(`Expected an XML plist dictionary at ${path}.`);
  }
  return value;
}

export function writePlist(path: string, value: Plist): void {
  const xml = plist.build(value as plist.PlistValue);
  writeFileSync(path, xml, "utf8");
}
