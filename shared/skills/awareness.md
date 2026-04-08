---
name: awareness
description: Time tracking, task timing, and key-value storage tools for effort-aware agents
tags: [system, awareness, timing]
---

# Awareness — Time & Effort Tracking

You have access to tools that give you wall-clock awareness and simple state persistence. Use them to track how long things take, enforce time budgets, and store intermediate values.

## Available Tools

### Time

- **time_now** — returns the current time as `{ epoch, iso }`. Use this when you need to know the actual wall-clock time, schedule relative to a real time, or log timestamps.

- **session_duration** — returns `{ seconds }` since the session started. Use this to check total elapsed time against a budget (e.g. "spend no more than 5 minutes").

### Task Timing

- **task_start({ label })** — starts a named timer. Call this before beginning a distinct piece of work.

- **task_duration({ label })** — returns `{ label, seconds }` since `task_start` was called with that label. Use this to check whether you've spent too long on a subtask, or to report effort breakdown at the end.

You can have multiple tasks running simultaneously. Calling `task_start` again with the same label restarts that timer.

### Key-Value Store

- **kv_set({ key, value })** — store a string value under a key. Overwrites any existing value.

- **kv_get({ key })** — retrieve a value by key. Returns `{ key, value }` where value is `null` if the key doesn't exist.

Use these for scratch state: intermediate results, counters, configuration values, or anything you want to remember across tool call turns.

## Usage Patterns

**Time-boxed work:**
1. Call `task_start({ label: "research" })` before starting
2. Periodically call `task_duration({ label: "research" })` to check elapsed time
3. If the user said "spend at most 3 minutes", stop when seconds >= 180

**Effort reporting:**
1. Call `task_start` at the beginning of each major phase
2. Call `task_duration` for each at the end
3. Include timing in your summary

**Polling / waiting:**
1. Call `time_now` to check the current time
2. Compare against a target time
3. If not yet time, say so — the platform will re-invoke you

## Notes

- All state is ephemeral — it exists only for the lifetime of the sidecar process.
- Times are wall-clock, not CPU time. They include time spent waiting for your responses.
- The key-value store has no size limits but is meant for short values, not large data.
