---
id: 2026-09-26-release-mjs-reports-checks-sh-failed-without-saying-why
status: closed
priority: low
reported: 2026-09-26
closed_by: tests-node/why-checks-failed.test.mjs
status_detail: "CLOSED 2026-12-27. What the release says is now worked out in scripts/lib/why-checks-failed.mjs: the failed checks, or the last thing printed and that it says nothing about the code. The test runs the same command with sh off PATH; the whole release was not run that way. The version of 2026-12-08 stopped before the long suite but still printed only 'Command failed: sh scripts/checks.sh'."
---

# `release.mjs` says "checks.sh failed" for any reason, including that it could not start

`scripts/release.mjs:215-219`:

```js
try {
  execSync('sh scripts/checks.sh', { stdio: 'pipe', env: { ...process.env, CI: 'true' } })
  pass('checks.sh green …')
} catch {
  fail('checks.sh failed', 'the static gate does not pass.', 'sh scripts/checks.sh')
}
```

The error is discarded and `stdio: 'pipe'` hides checks.sh's own output. On 2026-09-26 the gate printed
"checks.sh failed" twice while `sh scripts/checks.sh` run by hand passed both times. The actual cause,
found only by replaying the same `execSync` from a PowerShell-launched `node`:

    'sh' is not recognized as an internal or external command

A process launched from PowerShell has no `sh` on `PATH` (Git for Windows keeps it in `C:\Program Files\Git\bin`).
The gate's "how to fix" line — `sh scripts/checks.sh` — sends the reader to a command that passes.

## Why it matters

The message is a false statement about the code ("the static gate does not pass") for what was a missing
executable. Because the failure is reported and the script then carries on into a ~45-minute full suite,
the wrong conclusion is expensive.

