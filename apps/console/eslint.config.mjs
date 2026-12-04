import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import baseConfig from "@saas-engine/shared-config/eslint";

const __dirname = dirname(fileURLToPath(import.meta.url));

const eslintConfig = [
  {
    ignores: [
      ".next/**",
      "out/**",
      "build/**",
      "coverage/**",
      "playwright-report/**",
      "test-results/**",
      "next-env.d.ts",
    ],
  },
  ...baseConfig,
  ...nextVitals,
  ...nextTs,
  {
    files: [
      "src/lib/auth/**/*.{ts,tsx}",
      "src/lib/organizations/**/*.{ts,tsx}",
      "src/lib/profiles/**/*.{ts,tsx}",
      "src/lib/subscriptions/**/*.{ts,tsx}",
      "src/lib/supabase/**/*.{ts,tsx}",
      "src/lib/platform/contracts*.ts",
      "src/lib/platform/catalog*.ts",
      "src/lib/platform/modules.ts",
      "src/components/console-shell.tsx",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/lib/projects/*", "@/components/projects/*", "@/modules/projects/*"],
              message:
                "Platform core modules must stay independent of product module internals; compose via src/lib/platform/registry.ts manifests.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/modules/!(projects)/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/lib/projects/*", "@/components/projects/*", "@/modules/projects/*"],
              message:
                "Product modules must not import another product module's internals; consume shared platform contracts instead.",
            },
          ],
        },
      ],
    },
  },
  {
    settings: {
      next: {
        rootDir: __dirname,
      },
    },
  },
];

export default eslintConfig;
