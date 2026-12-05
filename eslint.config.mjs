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
    // Legacy CommonJS utility scripts (unreferenced by the app):
    "add-depts.js",
    "add-employees.js",
    "check.js",
    "create-admin.js",
    "seed-temp.js",
    "scripts/clean-today.js",
    "scripts/get-mobile-url.js",
  ]),
]);

export default eslintConfig;
