import { expect, spyOn, test } from "bun:test";
import { mkdirSync, unlinkSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { readJson, writeJson } from "../src/core/disk/files.ts";
import { systemWatching } from "../src/core/disk/tail.ts";
import { TurnId } from "../src/core/primitives/ids.ts";
import { controlsDir, openControls } from "../src/core/requests/controls.ts";
import { bellSocket } from "../src/core/thread-store/inbox-bell.ts";
import { openSteer, readSteer } from "../src/core/thread-store/steers.ts";
import { openInbox } from "../src/core/turn-runner/inbox.ts";
import { makeRig } from "./support/rig.ts";

const turn = TurnId("t0001");
for (const bell of ["controls", "inbox"] as const) {
  for (const fault of ["watch", "watch and bell"])
    test(`${bell} drains before reporting ${fault} failure`, async () => {
      const rig = makeRig();
      try {
        const threadDir = await rig.thread({ mode: "rpc" });
        await rig.queue(threadDir, "first");
        const folder = controlsDir(threadDir, turn);
        const steer =
          bell === "inbox"
            ? await openSteer(threadDir, { target: turn, message: "one" })
            : undefined;
        if (bell === "controls") {
          mkdirSync(folder);
          await writeJson(join(folder, "one.json"), { kind: "answer", request_id: "one" });
        }
        const failure = new Error("watch disposal");
        const { watch } = systemWatching;
        const spy = spyOn(systemWatching, "watch").mockImplementationOnce((path, poke) => {
          const handle = watch(path, poke);
          return {
            close() {
              handle.close();
              throw failure;
            },
          };
        });
        const open = () =>
          bell === "controls"
            ? openControls({ threadDir, turn })
            : openInbox({
                threadDir,
                target: turn,
                model: "m1",
                accepts: () => true,
                onApplied: () => undefined,
              });
        let listener: ReturnType<typeof open>;
        try {
          listener = open();
        } finally {
          spy.mockRestore();
        }
        const stream = "items" in listener ? listener.items : listener.steers;
        const reader = stream[Symbol.asyncIterator]();
        expect((await reader.next()).done).not.toBe(true);
        const waiting = reader.next();
        const pointer = join(threadDir, "turns", `.${bell}`);
        if (fault === "watch and bell") {
          unlinkSync(pointer);
          mkdirSync(pointer);
        }
        const closing = listener.close();
        expect(listener.close()).toBe(closing);
        const result: unknown = await closing.catch((error: unknown) => error);
        if (fault === "watch and bell") {
          rmdirSync(pointer);
          if (!(result instanceof AggregateError)) throw new Error("missing teardown errors");
          expect(result.errors).toEqual([failure, expect.any(Error)]);
        } else expect(result).toBe(failure);
        expect(bellSocket(threadDir, bell)).toBeUndefined();
        if (steer === undefined) {
          expect(await readJson(join(folder, "one.settled.json"))).toMatchObject({
            ok: false,
            code: "approval_unavailable",
          });
        } else {
          expect((await readSteer(threadDir, steer.slot))?.outcome).toEqual({
            delivery: "uncertain",
            turn_id: turn,
          });
        }
        expect((await waiting).done).toBe(true);
      } finally {
        rig.dispose();
      }
    });
}
