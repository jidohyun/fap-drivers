import { expect, test } from "bun:test";
import { loadDrivers } from "../src/driver-kit/registry.ts";
import { kit } from "../src/driver-kit/kit.ts";
import { surfacesOf } from "../src/driver-kit/surfaces.ts";
import { STAND_INS } from "./support/stand-ins.ts";

test("every program a built-in driver looks up is a stand-in in a test process", async () => {
  const { drivers } = await loadDrivers({ kit, env: {}, home: "/nonexistent" });
  const looked = new Set<string>();
  const host = {
    env: {},
    home: "/nonexistent",
    which: (binary: string) => {
      looked.add(binary);
      return undefined;
    },
  };
  for (const { driver } of drivers) {
    driver.locate(host);
    for (const surface of surfacesOf(driver)) surface.locate(host);
  }

  expect(looked.size).toBeGreaterThan(0);
  expect([...looked].filter((name) => !STAND_INS.includes(name))).toEqual([]);
  for (const name of looked) {
    const found = Bun.which(name, { PATH: process.env["PATH"] ?? "" });
    expect(found === null ? undefined : Bun.spawnSync([found]).exitCode).toBe(1);
  }
});
