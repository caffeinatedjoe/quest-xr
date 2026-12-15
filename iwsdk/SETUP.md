# IWSDK + Muse Code setup (quest-xr-iwsdk)

Setup date: Dec 15, 2026. This folder is a minimal IWSDK starter project. The Quidditch game has not been ported into it yet.

## What is installed

| Package | Version |
| --- | --- |
| @iwsdk/create (generator) | 1.2.0 |
| @iwsdk/core | 1.2.0 |
| @iwsdk/cli | 1.2.0 |
| @iwsdk/vite-plugin-dev | 1.2.0 |
| @iwsdk/reference | 1.2.0 |
| iwer (XR emulator) | 2.9.2 |
| playwright | 1.66.0 (Chromium build 1259, Chrome for Testing 160.0.8195.19, in ~/.cache/ms-playwright) |
| vite | 7.3.8 |
| three (npm alias super-three) | 0.185.0 |
| typescript | 5.9.3 |
| @meta-quest/metavr | 1.12.0 (dev dependency added by the generator; not used) |
| Node / npm | 24.22.3 / 11.21.1 |
| Muse Code | 1.4.28 |

The scaffold is the default VR target in TypeScript, with locomotion and grabbing turned on. The emulated device is metaQuest3, set in iwsdk.config.json.

## Scaffold command

```bash
cd /workspace
npm create @iwsdk@latest -- quest-xr-iwsdk --yes --target vr --install --no-git
cd quest-xr-iwsdk
git init            # needed so Muse can load project-scoped .mcp.json
npx playwright install chromium   # first run said "Preparing Chromium"
```

## Start, check, stop

```bash
cd /workspace/quest-xr-iwsdk
npx iwsdk dev up --ai-mode agent      # headless, 800x800, runs in the background
npx iwsdk dev status                 # wait for data.state.browserCommandReady == true
                                     # and data.state.session.browser.commandReady == true
npx iwsdk mcp inspect                # lists the 63 iwsdk-runtime tools
npx iwsdk dev logs --tail 100        # if the browser never becomes ready
npx iwsdk dev down                   # stop
```

The runtime URL is https://localhost:8081/ (a local self-signed certificate). Do not use `--no-open`: without a managed browser, every iwsdk-runtime tool call fails.

## MCP registration with Muse

The generator's adapter sync already wrote the iwsdk-runtime entry into `.mcp.json`. That file also lists iwsdk-reference and metavr. The entry is:

```json
"iwsdk-runtime": {
  "command": "node",
  "args": ["/workspace/quest-xr-iwsdk/node_modules/@iwsdk/cli/dist/cli.js", "mcp", "stdio"]
}
```

The equivalent command, if the entry is ever missing:

```bash
muse mcp add iwsdk-runtime --project -- node /workspace/quest-xr-iwsdk/node_modules/@iwsdk/cli/dist/cli.js mcp stdio
muse mcp list --project
```

Muse names the tools `mcp__iwsdk_runtime__<tool>`, for example `mcp__iwsdk_runtime__xr_accept_session`.

Run Muse headless like this (the key is piped on stdin and never printed):

```bash
cd /workspace/quest-xr-iwsdk
( . /home/box/.secrets/muse.env; printf '%s' "$MUSE_API_KEY" | \
  muse exec --api-key-stdin --model muse-ember-1.1 --reasoning-effort low --trust-workspace --json "<prompt>" ) \
  > /workspace/quest-xr-iwsdk-run.jsonl 2> /workspace/quest-xr-iwsdk-run.stderr
```

## Gotchas

- `muse mcp add --project` needs a git repository. The generator ran with --no-git, so run `git init` first. No commits are needed.
- Muse does not read a project's .mcp.json until the folder is trusted. `muse mcp list` from a shell says "this folder is untrusted". `--trust-workspace` on `muse exec` trusts it for that one run. The smoke run's stderr confirmed "workspace trust: trusted source=run-flag".
- The first `dev up` reported "Preparing Chromium". Running `npx playwright install chromium` fixed it.
- `browser_screenshot` writes a PNG to /tmp and returns its path as screenshotPath. It does not return the image inline.
- The Muse sandbox can only write inside the workspace and /tmp. In the smoke run, copying the screenshot to /workspace/quest-xr-iwsdk-smoke.png was blocked once, then succeeded on retry. To avoid this, ask Muse to save screenshots inside /workspace/quest-xr-iwsdk/ (for example screenshots/).
- Muse warns that CLAUDE.md is ignored because AGENTS.md takes precedence. This is harmless.
- npm warned that the install scripts for esbuild and @meta-quest/metavr were not run. esbuild still works (0.28.2).
- The smoke run used about 1.29M input tokens (1.03M of them cached) across 12 model calls. Most of that is the tool schemas and AGENTS.md (19.6 KB). Keep that in mind against the 2M-token cap per job.
- The emulator is not a real Quest 2. Headset feel and performance still need Joe's testing.

## Smoke test (Dec 15, 2026, 12:23 PM PT)

Muse ember 1.1 at low effort called xr_get_session_status, xr_accept_session, xr_set_input_mode (hand), xr_set_transform (hand-right to 0.25, 1.3, -0.4) and browser_screenshot, then copied the image to /workspace/quest-xr-iwsdk-smoke.png. The image is 800x800 and shows the starter scene (robot, pedestals, panels) with outlined tracked hands.

Tokens: input 1,290,071 (cached 1,027,848), output 1,663 (reasoning 263), 12 model calls.
