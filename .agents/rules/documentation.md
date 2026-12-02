# Documentation Rules

## Mandatory Synchronization

Developer documentation is part of the deliverable for every code or configuration change. A task or pull request is **incomplete** if code behavior, commands, environment variables, endpoints, or architecture change without updating the corresponding documentation in the same change.

## Required Update Matrix

Whenever you modify any of the following areas, update the matching documentation files:

| Change Area                                            | Documentation to Update                                                  |
| ------------------------------------------------------ | ------------------------------------------------------------------------ |
| Root/app scripts, toolchain, `.nvmrc`, Docker, or CI   | `README.md`, `docs/development.md`                                       |
| Environment variables, Zod schemas, or `.env.example`  | `docs/environment.md`, `.env.example`                                    |
| Health endpoints, diagnostics, or runtime probes       | `docs/health-monitoring.md`, `docs/architecture.md`                      |
| Monorepo packages, Nx tags/boundaries, or new apps     | `docs/architecture.md`, `README.md`, `docs/README.md`                    |
| Significant architectural or security trade-offs       | New ADR in `docs/decisions/NNNN-title.md` + register in `docs/README.md` |
| Supabase config, migrations, seed, or typegen workflow | `docs/development.md`, `.agents/rules/database.md` (if policy changes)   |
| New guide or reference file under `docs/`              | Register in `docs/README.md` (and `README.md` if top-level)              |

## Quality & Accuracy Standards

1. **Catalogue Integrity**: Every markdown document under `docs/` (including ADRs in `docs/decisions/`) must be listed in `docs/README.md` with an accurate summary and working relative link.
2. **Verified Commands & Paths Only**: Every CLI command, script name, environment variable, API route, and file path in documentation must match the actual repository at the time of the commit.
3. **Current State vs. Roadmap**: Clearly separate implemented capabilities from planned future milestones. Never document unimplemented features as available today.
4. **Security Hygiene**: Never include real credentials, tokens, internal production hostnames, or sensitive values in examples or documentation.
5. **Formatting**: Run `pnpm format` / `pnpm format:check` after modifying markdown files so Prettier checks pass in CI.
