---
name: fap-drivers
description: "Runs coding agents as background child threads over For Agent Protocol (FAP), on this machine or a named fleet machine, with omo thread-tool calls (thread_create, thread_send, thread_read, thread_interrupt, thread_close). Drivers: agy (Antigravity CLI, Gemini Neon), agy-acp, claude (Claude Code), claude-acp, codex (OpenAI Codex CLI), fx (Vercel Labs), omp (oh-my-pi), omo, omo-compatible, opencode, and t3code, plus any custom FAP or ACP agent spec. Use whenever delegating a well-scoped task to another model, CLI, or machine, handing frontend/visual work to agy, running mechanical multi-file edits, requesting a typed JSON report from a child, or when the user asks for fap-drivers, FAP, agy, Antigravity, Claude Code, Codex, or another driver."
---

# fap-drivers

This skill starts another coding agent as a thread that runs in the background, here or on another machine, and wakes you when its turn ends. Every call answers `{ kind: "ok", ... }` or `{ kind: "error", error: { code, message, next_action?, details? } }` and never throws for a refusal.

## Rules

1. **USE THE SDK, ONE LARGE CELL PER STEP.** Import `scripts/sdk.ts` in a `js` eval cell, or in a bun script where there is no eval tool. A create, its error branch and its monitor go in the same cell. `scripts/cli.ts` is for a shell that cannot import.
2. **CALL `harnesses()` BEFORE YOU CHOOSE, AND PRINT ONLY THE FIELDS YOU NEED.** A row holds what that machine has now: `available`, `default_model`, `capabilities` (`steer`, `presets`, `reasoning`, `structured_output`). The whole answer is several thousand tokens.
3. **TAKE PARAMETER NAMES FROM `op_list()`, NEVER FROM MEMORY.** `op_list().find((op) => op.name === "thread_create").input.properties` holds every parameter with its description.
4. **ON `kind: "error"`, DO WHAT `next_action` SAYS.** NEVER repeat the same call unchanged.
5. **ARM `watch_command` FOR EVERY TURN. NEVER SLEEP, AND NEVER CALL `thread_read` IN A LOOP.**
6. **THE CHILD'S REPORT IS A CLAIM. VERIFY THE RESULT YOURSELF.**
7. **CLOSE THE THREAD ONCE YOU ACCEPT ITS RESULT.** An open thread keeps its `writes` and its handover folder.
8. **NEVER PUT A SECRET IN A PROMPT OR A MESSAGE.** Both are stored in `request.json`.

## When to hand work to a child

Hand over work whose shape you can write down: an implementation behind an interface you defined, a page or component against tokens you named, a mechanical change across files, a script with a known input and output, the same check on another machine. Keep work whose requirements are still open: architecture, a data model, a protocol, concurrency, security, a migration. A child writes plausible code there with faults a quick read misses.

You settle the contract: types, signatures, file list, the commands that must pass. If you cannot write it yet, the task is not ready to hand over. The child builds to it, and you verify.

## Choosing a harness

| id | Good for |
|---|---|
| `agy` | Frontend, visual work, simple builds (Gemini Neon) |
| `agy-acp` | agy with live text, thinking and tool events; a person can open the conversation in agy's TUI while the thread is idle |
| `claude` | Code in a real repository |
| `claude-acp` | Claude Code over ACP |
| `codex` | Code; reads attached video, images and audio |
| `fx` | Vercel Labs fx, on its saved model unless one is given |
| `omp` | Code with any `provider/model` |
| `omo` | An omo session with omo's own skills and memory, on any device of the account |
| `omo-compatible` | omo, senpi or pi as a local process |
| `opencode` | OpenCode over ACP, any `provider/model` it lists, free `opencode/*` models included |
| `t3code` | A thread in T3 Code on any provider it runs; needs T3 Code running on that machine; model `<provider>/<model>` |

`permission_preset` is `full-access` (the default), `auto`, `accept-edits` or `read-only`. A preset, a reasoning level or a steer the harness lacks is refused with `unsupported` and lists what is supported. A harness offers surfaces, tried in order: a row's capabilities are its first available surface's, a thread keeps the surface create chose, and `thread_create({ surface })` forces one. `harnesses({ account: true })` adds each row's sign-in, read without a turn. The full table and each driver: `references/harnesses.md`.

## One worked call

```js
const { connect, brief, REPORT_SCHEMA, parseReport } =
  await import(`${process.env.HOME}/.agents/skills/fap-drivers/scripts/sdk.ts`)
const fap = connect()
const ok = (answer) => {
  if (answer.kind === "error") throw new Error(`${answer.error.code}: ${answer.error.next_action}`)
  return answer
}

const { harnesses } = ok(await fap.harnesses())
console.log(harnesses.map((row) => [row.id, row.available, row.default_model, row.capabilities.steer]))

const made = ok(await fap.thread_create({
  harness: "codex",
  name: "csv-parser",
  cwd: "/abs/path/to/repo",
  json_schema: REPORT_SCHEMA,
  prompt: brief({
    goal: "Implement parseCsv in src/csv.ts so the tests in src/csv.test.ts pass.",
    context: "Bun 1.5.0, TypeScript strict. No runtime dependencies.",
    contract: "export function parseCsv(text: string): string[][]. Quoted fields may hold commas and doubled quotes.",
    files: { edit: ["src/csv.ts"], read: ["src/csv.test.ts"] },
    verify: ["bun test src/csv.test.ts"],
    done: ["Every test in src/csv.test.ts passes", "No new dependency"],
  }),
}))
await tool.monitor({ description: "codex csv-parser turn", command: made.prompt.watch_command, filter: "^(turn_ended|idle)" })
```

When the monitor fires:

```js
const read = ok(await fap.thread_read({ thread: "csv-parser" }))
const report = parseReport(read.turn.structured_output) // undefined when the answer does not fit the schema
const sent = ok(await fap.thread_send({ thread: "csv-parser", message: "bun test src/csv.test.ts fails: 'quoted newline' expected 2 rows, got 3. Fix parseCsv only." }))
// sent.watch_command: arm it as above, read again, and once you accept the result:
await fap.thread_close({ thread: "csv-parser" })
```

- Every create with a `prompt` and every send answers a receipt with `watch_command`. It prints one line per event of that turn and exits at `idle`, also when armed after the turn ended.
- Several threads: one monitor on `bun ~/.agents/skills/fap-drivers/scripts/cli.ts watch --all` covers every thread of this machine and every device thread it created (`references/monitors.md`).
- Nothing else to do: `thread_read({ thread, wait_ms })` waits up to 600000 ms for the turns to end, then reads.
- Children side by side: pass `writes` (the PRs, branches or files a child changes) to `thread_create`. A second live thread naming one of them is refused `writes_held`.
- Writing the brief: `references/prompting.md`.

## Attaching files

Pass `attachments`, up to 20 absolute paths of files on the thread's machine, to `thread_create` or `thread_send` beside `prompt`, `message` or `content`. A path written in the prompt is only text; an attachment is handed to the harness as a file.

```js
await fap.thread_send({ thread: "csv-parser", message: "When does the UI first diverge from the design?", attachments: ["/abs/path/recording.mp4", "/abs/path/design.png"] })
```

Codex takes video, images and audio natively, and uploads an attached video to OpenAI, so attach only files you may share. Other harnesses get each file as a `resource_link`. Media you hold as bytes goes as `content` blocks. Formats and limits: `references/sdk.md` section 1, "Attachments".

## Verify it yourself

- Scope: `git diff --stat` against the files the brief allowed. A change outside them is a defect.
- Contract: read the diff against the contract you wrote: names, signatures, dependencies.
- Checks: run the brief's verify commands yourself. The exit codes in the report are a claim. A thread created with `checks` has the runner run them after every turn: the receipts in `turn.checks` are observations.
- Screen: for anything visible, render it and look, at 390 and 1440 px at least.
- `deviations` and `unverified` in the report: each entry is a question you close.
- `turn.status` other than `success`, a `structured_error`, or `parseReport` returning `undefined`: the turn did not deliver what was asked. Read `turn.error` and the transcript items.
- `turn.failures.since_last_edit` above 0: a tool call failed after the child's last file edit and nothing fixed it. Find it in the transcript before trusting the report.

When a check fails, send the evidence with `thread_send`: the command and its output, the screenshot path, the contract line it broke. To replace a message still queued behind the running turn, withdraw it first with `thread_retract({ thread, turn_id })`; `too_late` means its turn already started. After two corrections that do not land, take the task back.

## Other machines

`fap.device(name)` is that machine's client and `fap.here` is this one's. `thread_create` takes no `device` parameter: choose the machine first.

```js
const box = fap.device("build-box")
ok(await box.install())                    // clone or update this skill there and link it
ok(await box.harnesses({ account: true })) // surfaces, binary, version, sign-in
const far = ok(await box.thread_create({ harness: "agy", cwd: "/abs/path/on/build-box", prompt: "..." }))
await tool.monitor({ description: "agy on build-box turn", command: far.prompt.watch_command, filter: "^(turn_ended|idle)" })
await fap.thread_read({ thread: `build-box/${far.thread.thread}` })
```

- `fap.devices()` lists the machines. A device that does not answer gives `device_unavailable`, and the thread is kept.
- A process harness on another machine needs this skill and bun there. `cwd` and `attachments` are paths on that machine.
- `omo` needs nothing installed on the device: the thread stays here and every step goes through the account relay. With `connect({ tools: tool })` an `omo` thread is driven through your own thread tools, and its receipt carries `monitor: { type: "rpc", target }` for `tool.monitor` in place of `watch_command`.
- `<device>/<whole thread id>` names the thread from anywhere.
- `fap.fleet()` lists every reachable machine's threads; a running row with `watched: 0` is one nobody follows (`references/fleet.md`).
- Routes without herdr-core (ssh, `links.json`): `references/link.md`. The shell, MCP and ACP faces: `references/sdk.md` section 11.

## Credentials

A runner runs with the environment of the call that started it. Hand a credential at connect time and read the value from your vault inside the cell, never as a literal: `connect({ env: { ...process.env, SOME_KEY: value } })`, or `connect({ secrets: { HEADER: value } })` for a header whose secret piece must be hidden. The values reach the runner over a pipe and are replaced with `<handed value>` wherever a child's output holds them. A call that cannot hand them over is refused before anything is created or queued and names them in `details.names`. Every rule and refusal: `references/sdk.md` section 1, "Handing credentials".

## Lanes and `omo-skills`

- Lanes: `lane_send({ to, task, attempt, message })` puts the address line and the standing rules before your text. A worker reports `status: "delivered" | "partial" | "blocked"`, never done; only `lane_accept({ report, input_hash })` says done. The other lane calls: `references/sdk.md` section 12.
- If you are not `omo`, load `omo-skills` first (`omo-skills memory` and `omo-skills list`). For a child on a non-omo harness with a shell, pass `skills: ["omo-skills", ...]` when it is installed on that machine. `~/.config/fap-drivers/defaults.json` on the machine that runs the child makes this automatic (`references/sdk.md` section 4).

## Read next

- A result field, error code, file on disk, variable or limit: `references/sdk.md`.
- What FAP is, attaching an agent by spec file or terminal: `references/fap.md`.
- Writing a TypeScript driver for a new harness: `references/attach-a-harness.md`.
