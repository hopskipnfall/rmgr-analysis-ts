import js from "@eslint/js";
import tseslint from "typescript-eslint";
import eslintConfigPrettier from "eslint-config-prettier";

/** Forbids every static import path matching `regex`. */
const importsOnly = (regex, message) => ({
  "no-restricted-imports": ["error", { patterns: [{ regex, message }] }],
});

export default tseslint.config(
  { ignores: ["dist/**", "coverage/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  eslintConfigPrettier,
  {
    files: ["src/**/*.ts"],
    ignores: ["**/*.test.ts"],
    rules: importsOnly(
      "^(?!\\./|@hopskipnfall/rmgr$)",
      "The library may import only itself and @hopskipnfall/rmgr.",
    ),
  },
);
