import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// No test may reach a real harness, the account relay or another machine. Every test process loads
// this (bunfig.toml [test] preload), so the names the built-in drivers and the reach look up
// resolve, ahead of the real PATH, to stand-ins that fail at once: for a test's own client, for the
// benches of the conformance kit, and for every child. A test that needs one of them answers puts
// its own ahead of these.
export const STAND_INS = [
  "agy",
  "claude",
  "claude-agent-acp",
  "codex",
  "fx",
  "omp",
  "omo",
  "opencode",
  "senpi",
  "pi",
  "t3",
  "hc",
  "ssh",
];

const dir = mkdtempSync(join(tmpdir(), "fap-stand-ins-"));
for (const name of STAND_INS) {
  writeFileSync(join(dir, name), "#!/bin/sh\nexit 1\n");
  chmodSync(join(dir, name), 0o755);
}
process.env["PATH"] = `${dir}:${process.env["PATH"] ?? ""}`;
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
