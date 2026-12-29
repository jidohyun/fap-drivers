import { expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { startServer } from "../src/conformance/bench-server.ts";

test("a server that makes its folder anew is ready once its file is there, though the watch says nothing", async () => {
  const home = mkdtempSync(join(realpathSync("/tmp"), "kit-"));
  // The watch follows the folder this script removes, so the file in the new one is never reported.
  const script = 'rm -r "$1" && sleep 1 && mkdir "$1" && echo up > "$1/ready" && exec sleep 60';
  const server = startServer(
    home,
    { argv: ["/bin/sh", "-c", script, "sh", "{home}/data"], ready: "{home}/data/ready" },
    { PATH: "/usr/bin:/bin" },
  );
  try {
    await server.serving;
  } finally {
    await server.stop();
    rmSync(home, { recursive: true, force: true });
  }
  expect(server.pid).toBeGreaterThan(0);
}, 60_000);
