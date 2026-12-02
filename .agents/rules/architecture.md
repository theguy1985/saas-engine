# Architecture Rules

## Core Principles

- **Modular Monolith First**: Build cohesive, well-bounded modules inside the monorepo before introducing distributed services. Do not introduce microservices without a documented architectural decision record (ADR).
- **Product-Agnostic Core**: Core platform packages and shared infrastructure must remain completely product-agnostic. Product-specific business logic must never leak into shared infrastructure.
- **Dependency Boundaries**:
  - `scope:app` may depend on `scope:shared`, `scope:core`, and `scope:module`.
  - `scope:module` may depend on `scope:shared` and `scope:core`.
  - `scope:core` may depend on `scope:shared` and `scope:core`.
  - `scope:shared` may depend only on `scope:shared`.
  - `type:config` may depend only on `type:config`.
- **No Circular Dependencies**: Circular imports between packages or modules are forbidden and enforced via `@nx/enforce-module-boundaries`.
- **Intentional Public APIs**: Import packages exclusively through their declared `package.json` exports. Never import another package's internal files directly.
- **Composition Over Inheritance**: Prefer small, composable functions and explicit interfaces over deep class hierarchies or speculative abstractions.

## Testing & Documentation Discipline

- **Tests Required**: Every new module, utility, or endpoint requires unit tests; user-facing flows require E2E tests.
- **Security Negative Tests**: Security-sensitive paths (input validation, auth, tenant isolation) require explicit negative tests verifying rejection.
- **Real Behavior Verification**: Never mock away the exact behavior a test is intended to verify.
- **Synchronized Docs**: Update `docs/architecture.md`, `docs/development.md`, and ADRs in `docs/decisions/` alongside architectural changes.
