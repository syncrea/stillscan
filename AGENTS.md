# stillscan: guide for AI agents

stillscan (`@syncrea/stillscan`) is a headless document scanner for the
browser: it runs the phone camera, finds the page, stacks a burst of frames,
straightens the result and enhances it. This file is the entry point for any
agent working in the repo. Read it fully before changing code.

## Non-negotiable rules

1. **Follow [docs/typescript.md](docs/typescript.md).** It covers functional
   style, `readonly` interfaces, no enums, named exports only, `unknown` over
   `any`, and JSDoc on public APIs. Lint enforces most of it. Do not edit that
   file unless the user asks.
2. **Everything stays on the device.** No telemetry, no uploads, no requests
   to hosts the app did not name. Models and WASM load from a URL the app
   controls.
3. **Never invent content.** No generative enhancement. A scan may only show
   what the camera saw.
4. **Return codes, not texts.** The SDK reports typed codes; only the UI
   package holds user-facing words, and all of them can be replaced.
5. **Frames have one owner.** Whoever receives a frame closes it. Never hold
   camera `VideoFrame`s across a burst: copy, then close.
6. **Respect the dependency direction** (enforced by
   `@nx/enforce-module-boundaries`): `core` ← `graphics`, `runtime` ← stages
   (`camera`, `detection`, `fusion`, `imaging`); `core` ← `session`; all of
   them ← `stillscan` ← `model`, `model-docaligner`, `ui` ← `docs`. Stages never import
   each other. `testing` depends on `core` only and is a `devDependency` of
   stages and `stillscan`, for tests; no published code imports it.
7. **No private material.** Only fictional documents, openly licensed data
   and photos taken for this project. Never real customer documents.

## Map of the repo

| Path                        | Package                                       | What lives there                                                    |
| --------------------------- | --------------------------------------------- | ------------------------------------------------------------------- |
| `packages/core`             | `@stillscan/core` (internal)                  | Contracts and pure helpers: frames, quads, homographies, codes      |
| `packages/graphics`         | `@stillscan/graphics` (internal)              | WebGL2 context, textures and shader passes                          |
| `packages/runtime`          | `@stillscan/runtime` (internal)               | The worker shell: calls, frame transfer, cancellation               |
| `packages/testing`          | `@stillscan/testing` (internal, tests only)   | Fictional documents and simulated bursts with known truth           |
| `packages/camera`           | `@stillscan/camera` (internal)                | Permission, device choice, resolution, live frame source            |
| `packages/detection`        | `@stillscan/detection` (internal)             | Runs a pluggable model in a worker, decodes the corners             |
| `packages/fusion`           | `@stillscan/fusion` (internal)                | Sharpness scoring, alignment, stacking                              |
| `packages/imaging`          | `@stillscan/imaging` (internal)               | Straightening and enhancement                                       |
| `packages/session`          | `@stillscan/session` (internal)               | Hints, auto-capture and multiple pages                              |
| `packages/stillscan`        | `@syncrea/stillscan` (published)              | The public SDK; bundles the internal packages                       |
| `packages/model`            | `@syncrea/stillscan-model` (published)        | Our own page detection model, the default                           |
| `packages/model-docaligner` | `@syncrea/stillscan-model-docaligner` (publ.) | DocAligner's page detection model, the alternative                  |
| `packages/ui`               | `@syncrea/stillscan-ui` (published)           | Themeable web components (Lit), also the example app                |
| `apps/docs`                 | `@stillscan/docs` (private app)               | Astro documentation site                                            |
| `apps/lab`                  | `@stillscan/lab` (private app)                | Device lab: measures a phone and scans with it, see its README      |
| `apps/example`              | `@stillscan/example` (private app)            | The scanner component in two looks, on the simulated scanner        |
| `training/`                 | (Python project)                              | Trains our own page detection model, see its README                 |
| `apps/benchmark`            | `@stillscan/benchmark` (private app)          | Runs the real SDK on simulated pages, see `docs/benchmark.md`       |
| `samples/`                  | outside the workspace                         | Small apps with Vite, webpack and Angular that install the packages |
| `docs/`                     |                                               | Architecture, TypeScript guidelines, device lab results             |
| `openspec/`                 |                                               | Requirements (`specs/`) and changes in progress (`changes/`)        |

## Planning

Larger work is planned as an OpenSpec change under `openspec/changes/` and
published as a changebook for review before it is built. Shipped behaviour
lives in `openspec/specs/`.

## Commands

Always run tasks through Nx with pnpm (`pnpm nx ...`), never the tools directly.

| Goal                      | Command                                      |
| ------------------------- | -------------------------------------------- |
| Everything CI runs        | `pnpm check`                                 |
| One project               | `pnpm nx test core` (or `lint`, `typecheck`) |
| Tests in browsers         | `pnpm nx test-browser graphics`              |
| Device lab for phones     | `pnpm lab`                                   |
| Compare phone tests       | `pnpm phone-tests`                           |
| Benchmark                 | `pnpm bench`                                 |
| Sample apps (after build) | `pnpm samples`                               |
| Build the packages        | `pnpm build`                                 |
| Format                    | `pnpm format`                                |
| Release (asks first)      | `pnpm nx release --dry-run`                  |
| Example app               | `pnpm nx dev example`                        |
| Docs site: dev server     | `pnpm nx dev docs`                           |
| Docs site: build          | `pnpm nx build docs`                         |

## Tests

- `*.test.ts` runs in Node, `*.browser.test.ts` in headless Chromium and
  WebKit. Use the browser only for what Node does not have. The browsers come
  from `pnpm exec playwright install chromium-headless-shell webkit`.
- WebKit on Linux has no WebGL in workers (Apple's builds do) and no camera.
  Test shaders on the page there, and never call that "tested on iOS".
- Coordinates, frame ownership and the rules for stages are documented on the
  types in `packages/core/src` (`geometry.ts`, `frame.ts`, `stages.ts`).

## Definition of done

- [ ] `pnpm check` and `pnpm format:check` pass.
- [ ] New behaviour has tests in the library that owns it.
- [ ] Changes to the camera, the GPU or timing name the phone they were tried
      on, or say plainly that they were not tried on one.
- [ ] User-visible changes are reflected in the docs and the package README,
      and public API changes come with TSDoc.
- [ ] Commits use conventional commit messages with no AI attribution:
      no `Co-Authored-By` or session-link trailers in commits or PR
      descriptions.

<!-- nx configuration start-->
<!-- Leave the start & end comments to automatically receive updates. -->

# General Guidelines for working with Nx

- For navigating/exploring the workspace, invoke the `nx-workspace` skill first - it has patterns for querying projects, targets, and dependencies
- When running tasks (for example build, lint, test, e2e, etc.), always prefer running the task through `nx` (i.e. `nx run`, `nx run-many`, `nx affected`) instead of using the underlying tooling directly
- Prefix nx commands with the workspace's package manager (e.g., `pnpm nx build`, `npm exec nx test`) - avoids using globally installed CLI
- You have access to the Nx MCP server and its tools, use them to help the user
- For Nx plugin best practices, check `node_modules/@nx/<plugin>/PLUGIN.md`. Not all plugins have this file - proceed without it if unavailable.
- NEVER guess CLI flags - always check nx_docs or `--help` first when unsure

## Scaffolding & Generators

- For scaffolding tasks (creating apps, libs, project structure, setup), ALWAYS invoke the `nx-generate` skill FIRST before exploring or calling MCP tools

## When to use nx_docs

- USE for: advanced config options, unfamiliar flags, migration guides, plugin configuration, edge cases
- DON'T USE for: basic generator syntax (`nx g @nx/react:app`), standard commands, things you already know
- The `nx-generate` skill handles generator discovery internally - don't call nx_docs just to look up generator syntax

<!-- nx configuration end-->
