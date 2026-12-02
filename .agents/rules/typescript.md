# TypeScript Rules

## Strictness Standards

- Always inherit from `@saas-engine/shared-config/typescript/base` or `@saas-engine/shared-config/typescript/nextjs`.
- Keep `strict: true`, `noImplicitAny: true`, `strictNullChecks: true`, `noUncheckedIndexedAccess: true`, `noUnusedLocals: true`, and `noUnusedParameters: true` enabled.

## Forbidden Patterns

- **No `any`**: Never use `any`. Use `unknown` with explicit type guards or Zod schemas for untrusted data.
- **No `@ts-ignore`**: Never use `@ts-ignore` or `@ts-expect-error` without a documented justification comment explaining why the workaround is unavoidable.
- **No Unsafe Casts**: Never use `as SomeType` or `as unknown as SomeType` to silence compiler errors.
- **No Duplicated Domain Types**: Define each domain contract once and share it; never duplicate interfaces for the same concept.
- **No Speculative Generics**: Avoid premature generic abstractions when concrete types are clearer.

## Preferred Patterns

- Use Zod schemas for runtime validation and infer TypeScript types (`z.infer<typeof schema>`) from those schemas.
- Keep functions small, focused, and explicitly typed at module boundaries.
- Use `import type` for type-only imports (`@typescript-eslint/consistent-type-imports`).
