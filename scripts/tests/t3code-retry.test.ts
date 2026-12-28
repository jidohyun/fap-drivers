import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect } from "../src/drivers/t3code/connect.ts";
import { systemSeams } from "../src/drivers/t3code/seams.ts";
import { startTurn, steerRun } from "../src/drivers/t3code/start.ts";
import { fakeT3, writeRuntime } from "./support/fake-t3-fetch.ts";
import { FAKE_T3_CLI, serveT3, type Served } from "./support/fake-t3-run.ts";
import { virtualClock } from "./support/virtual-clock.ts";

let base: string;
let served: Served | undefined;

beforeEach(() => {
  base = mkdtempSync(join(realpathSync(tmpdir()), "t3code-retry-"));
});

afterEach(async () => {
  await served?.stop();
  served = undefined;
  rmSync(base, { recursive: true, force: true });
});

test("a launch whose answer is lost is sent once more as the same write: one thread, one message", async () => {
  const fault = join(base, "drop-once");
  writeFileSync(fault, "");
  served = await serveT3(base, { FAKE_T3_DROP_ONCE: fault });
  const env = { ...process.env, ...served.env };
  const stateDir = join(base, "state");
  const { session } = await connect(systemSeams, { t3: FAKE_T3_CLI, env, home: base, stateDir });

  const reply = await startTurn(
    session,
    {
      thread: "01a23100-0000-7000-8000-000000000001",
      turn: "t0001",
      title: "fap t3code retry",
      cwd: base,
      model: "claudeAgent/claude-haiku-5-5",
      runtimeMode: "full-access",
      message: "retry probe",
    },
    { stateDir, env: {} },
  );

  const facts = served.facts();
  expect(existsSync(fault)).toBe(false);
  expect(facts.filter((fact) => fact.kind === "stdin" && fact.text === "retry probe")).toHaveLength(
    1,
  );
  expect(
    facts
      .filter((fact) => fact.kind === "settings")
      .map((fact) => (fact.kind === "settings" ? fact.turn : "")),
  ).toEqual([reply.runId]);
});

for (const { name, sent, applied, stopped } of [
  {
    name: "joins its run",
    sent: { runId: "ours", delivery: "steered" },
    applied: true,
    stopped: [],
  },
  {
    name: "comes too late and starts a run",
    sent: { runId: "stray", delivery: "started" },
    applied: false,
    stopped: ["stray"],
  },
  {
    name: "comes too late and joins someone else's run",
    sent: { runId: "theirs", delivery: "steered" },
    applied: false,
    stopped: [],
  },
]) {
  test(`a steer that ${name} is ${applied ? "applied" : "not applied"} and stops ${stopped.length === 0 ? "nothing" : "that run"}`, async () => {
    writeRuntime(base);
    const interrupted: unknown[] = [];
    const t3 = fakeT3(virtualClock().clock, {
      tools: {
        t3_thread_send: () => ({ threadId: "t", status: "running", ...sent }),
        t3_thread_interrupt: ({ runId }) => {
          interrupted.push(runId);
          return { threadId: "t", runId, status: "interrupt_requested" };
        },
      },
    });
    const where = { t3: "/bin/t3", env: {}, home: base, stateDir: join(base, "state") };
    const { session } = await connect(t3.seams, where);

    const answer = await steerRun(session, {
      thread: "f",
      steer: "s1",
      threadId: "t",
      runId: "ours",
      message: "also this",
    });

    expect(answer).toBe(applied);
    expect(interrupted).toEqual(stopped);
  });
}
