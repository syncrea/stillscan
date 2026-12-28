# Contributing to stillscan

Thanks for helping. For anything security-related, please follow
[SECURITY.md](SECURITY.md) instead of opening an issue.

## Setup

You need Node.js 22.12 or newer and pnpm (the version is pinned in
`package.json`; `corepack enable` picks it up).

```sh
pnpm install
pnpm check          # lint, typecheck, test and build
pnpm docs:dev       # the documentation site at http://localhost:4321
```

The repository is an Nx monorepo. [AGENTS.md](AGENTS.md) maps the packages and
lists the commands for single projects.

## Pull requests

- **Add tests** in the package that owns the behaviour.
- **Follow the code style** in [docs/typescript.md](docs/typescript.md):
  functional, immutable, named exports. `pnpm format` runs Prettier.
- **Name the phone** you tried it on when you touch the camera, the GPU or
  timing.
- **Never attach real documents.** Use fictional ones in issues, tests and
  screenshots.
- **Use conventional commit messages** (`feat:`, `fix:`, `docs:`, ...). They
  drive the version bump and the changelog.
