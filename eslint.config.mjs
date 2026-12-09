import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Agent skill packs and generated Prisma artifacts:
    ".agents/**",
    ".claude/**",
    ".cursor/**",
    ".devin/**",
    "migrations/**",
    "src/prisma/contract.d.ts",
    // Throwaway probes. `scratchpad/` is Git-ignored and must never make
    // `npm run check` fail while an agent is debugging.
    "scratchpad/**",
  ]),
]);

export default eslintConfig;
