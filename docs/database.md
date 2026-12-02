# 1. Apply local database migrations
pnpm exec supabase migration up

# 2. Regenerate TypeScript types
pnpm supabase:types

# 3. Check TypeScript
pnpm typecheck

# 4. Run tests
pnpm test