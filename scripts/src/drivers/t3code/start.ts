import { basename } from "node:path";
import type { Level } from "../../driver-kit/capabilities.ts";
import type { Env } from "../../driver-kit/contract.ts";
import type { SteerAck } from "../../driver-kit/specs.ts";
import type { Started } from "./answers.ts";
import {
  createProject,
  interrupt,
  launch,
  latest,
  projects,
  rename,
  send,
  wait,
  type RuntimeMode,
} from "./client.ts";
import { recordLaunch } from "./lineage.ts";
import { ToolFailed, Unreachable, type Session } from "./mcp.ts";
import { applySelection, requireHeld, wanted } from "./selection.ts";

// How a turn begins on T3 Code: the thread's first turn launches a T3 thread in the project that
// holds its folder, every later turn is a send to that thread, after the model or level it asks
// for is set when it differs, and the thread's name when it was renamed. Each write's clientRequestId comes from the FAP thread and turn, so
// a write whose answer was lost is sent once more as the same write, never as a second one.

export type StartInput = {
  readonly thread: string;
  readonly turn: string;
  readonly title: string;
  readonly cwd: string;
  readonly threadId?: string;
  readonly model: string;
  readonly reasoning?: Level;
  readonly runtimeMode: RuntimeMode;
  readonly message: string;
  readonly outputSchema?: unknown;
};

export type StartReply = {
  readonly threadId: string;
  readonly runId: string;
  readonly link?: string;
  /** The newest item position before this turn: its items come after it. */
  readonly floor: number;
};

export const requestId = (thread: string, turn: string, step: string): string =>
  `fap-drivers:${thread}:${turn}:${step}`;

/** One write, sent again exactly once when its answer never came. */
export const once = async <T>(write: () => Promise<T>): Promise<T> => {
  try {
    return await write();
  } catch (error) {
    if (!(error instanceof Unreachable)) throw error;
    return write();
  }
};

const within = (root: string, path: string): boolean =>
  path === root || path.startsWith(root.endsWith("/") ? root : `${root}/`);

/** The project whose folder holds `cwd`, the deepest one; registered when none does. */
export const projectFor = async (session: Session, cwd: string): Promise<string> => {
  const holding = (await projects(session))
    .filter((project) => within(project.workspaceRoot, cwd))
    .sort((a, b) => b.workspaceRoot.length - a.workspaceRoot.length);
  return holding[0]?.id ?? (await createProject(session, basename(cwd) || cwd, cwd)).id;
};

const runOf = (started: Started, tool: string): string => {
  if (started.runId === null) throw new ToolFailed(tool, "unexpected_answer", "no run was started");
  return started.runId;
};

export const startTurn = async (
  session: Session,
  input: StartInput,
  lineage: { readonly stateDir: string; readonly env: Env },
): Promise<StartReply> => {
  const selection = await wanted(session, input);
  const schema = input.outputSchema === undefined ? {} : { outputSchema: input.outputSchema };
  const { threadId } = input;
  if (threadId === undefined) {
    const projectId = await projectFor(session, input.cwd);
    const started = await once(() =>
      launch(session, {
        title: input.title,
        place: { projectId },
        ...(selection === undefined ? {} : { modelSelection: selection }),
        runtimeMode: input.runtimeMode,
        message: input.message,
        clientRequestId: requestId(input.thread, input.turn, "launch"),
        ...schema,
      }),
    );
    recordLaunch(lineage.stateDir, started.threadId, lineage.env);
    const runId = runOf(started, "t3_thread_launch");
    if (selection !== undefined)
      await requireHeld(session, started.threadId, selection, "t3_thread_launch").catch(
        async (error: unknown) => {
          await interrupt(session, {
            threadId: started.threadId,
            runId,
            clientRequestId: requestId(input.thread, input.turn, "interrupt"),
          }).catch(() => undefined);
          throw error;
        },
      );
    const link = started.link ?? undefined;
    return {
      threadId: started.threadId,
      runId,
      floor: -1,
      ...(link === undefined ? {} : { link }),
    };
  }
  const before = await latest(session, threadId);
  if (selection !== undefined) await applySelection(session, threadId, selection);
  if (before.title !== input.title) {
    await rename(session, threadId, input.title, requestId(input.thread, input.turn, "rename"));
  }
  const floor = before.position;
  const started = await once(() =>
    send(session, {
      threadId,
      message: input.message,
      // `auto` would join a turn someone else runs in this thread and answer with that run's id.
      mode: "queue",
      clientRequestId: requestId(input.thread, input.turn, "send"),
      ...schema,
    }),
  );
  const link = started.link ?? undefined;
  return {
    threadId,
    runId: runOf(started, "t3_thread_send"),
    floor,
    ...(link === undefined ? {} : { link }),
  };
};

export type SteerInput = {
  readonly thread: string;
  readonly steer: string;
  readonly threadId: string;
  readonly runId: string;
  readonly message: string;
};

const STEERABLE = new Set(["running", "waiting"]);

/**
 * Sends a message into the running turn. T3 gives a steer to whichever run the thread has, or starts
 * one for it, so our run is looked at first: a message it cannot take is not sent, and becomes the
 * next turn. Our run can still end in between. A message that reached another run was delivered and
 * is not sent again; a run T3 started for it is stopped, because nobody follows that one.
 */
export const steerRun = async (session: Session, input: SteerInput): Promise<SteerAck> => {
  const { thread, steer, threadId, runId, message } = input;
  const ours = await wait(session, { threadId, runId, timeoutMs: 1 });
  if (!STEERABLE.has(ours.status)) return "not_applied";
  try {
    const sent = await once(() =>
      send(session, {
        threadId,
        message,
        mode: "steer",
        clientRequestId: requestId(thread, steer, "steer"),
      }),
    );
    if (sent.delivery === "steered") return "applied";
    return await stopStray(session, input, runOf(sent, "t3_thread_send"));
  } catch (error) {
    if (error instanceof Unreachable) return "unknown";
    throw error;
  }
};

/** Stops the run T3 started for a steer; one that finished first, or goes on, has the message. */
const stopStray = async (
  session: Session,
  { thread, steer, threadId }: SteerInput,
  runId: string,
): Promise<SteerAck> => {
  try {
    const clientRequestId = requestId(thread, steer, "late-steer");
    const stopped = await once(() => interrupt(session, { threadId, runId, clientRequestId }));
    return stopped.status === "completed" ? "applied" : "not_applied";
  } catch (error) {
    if (error instanceof ToolFailed) return "unknown";
    throw error;
  }
};
