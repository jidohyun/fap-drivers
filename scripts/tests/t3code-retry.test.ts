import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Json } from "../src/core/disk/files.ts";
import type { SteerAck } from "../src/driver-kit/specs.ts";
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

type Late = {
  readonly name: string;
  /** What T3 says of our run before the steer. */
  readonly run: string;
  readonly sent?: Json;
  readonly stop?: Json;
  readonly outcome: SteerAck;
  readonly calls: readonly string[];
};
const refused = { refuse: { code: "orchestration_error", message: "no" } };
const LATE: readonly Late[] = [
  {
    name: "reaches the running turn",
    run: "running",
    sent: { runId: "ours", delivery: "steered" },
    outcome: "applied",
    calls: ["send"],
  },
  { name: "comes before the turn began", run: "queued", outcome: "not_applied", calls: [] },
  { name: "comes after the turn ended", run: "completed", outcome: "not_applied", calls: [] },
  {
    name: "lands in the turn that began meanwhile",
    run: "running",
    sent: { runId: "theirs", delivery: "steered" },
    outcome: "applied",
    calls: ["send"],
  },
  {
    name: "starts a run that is stopped",
    run: "running",
    sent: { runId: "stray", delivery: "started" },
    stop: { runId: "stray", status: "interrupt_requested" },
    outcome: "not_applied",
    calls: ["send", "stop stray"],
  },
  {
    name: "starts a run that finishes first",
    run: "running",
    sent: { runId: "stray", delivery: "started" },
    stop: { runId: "stray", status: "completed" },
    outcome: "applied",
    calls: ["send", "stop stray"],
  },
  {
    name: "starts a run that cannot be stopped",
    run: "running",
    sent: { runId: "stray", delivery: "started" },
    stop: refused,
    outcome: "unknown",
    calls: ["send", "stop stray"],
  },
];

for (const { name, run, sent, stop, outcome, calls } of LATE) {
  test(`a steer that ${name} is ${outcome}`, async () => {
    writeRuntime(base);
    const made: string[] = [];
    const t3 = fakeT3(virtualClock().clock, {
      tools: {
        t3_thread_wait: () => ({ threadId: "t", runId: "ours", status: run, timedOut: false }),
        t3_thread_send: () => {
          made.push("send");
          return { threadId: "t", ...sent };
        },
        t3_thread_interrupt: ({ runId }) => {
          made.push(`stop ${String(runId)}`);
          return { threadId: "t", ...stop };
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

    expect(answer).toBe(outcome);
    expect(made).toEqual([...calls]);
  });
}
