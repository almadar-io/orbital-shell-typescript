"use strict";
const tsParser = require("@typescript-eslint/parser");
const almadarPlugin = require("@almadar/eslint-plugin");
const reactCompiler = require("eslint-plugin-react-compiler");

module.exports = [
  { ignores: ["dist/**", "node_modules/**", "**/*.test.tsx", "**/*.test.ts", "**/*.generated.ts"] },
  {
    files: ["**/*.ts", "**/*.tsx"],
    languageOptions: {
      parser: tsParser,
      parserOptions: { ecmaFeatures: { jsx: true }, ecmaVersion: "latest", sourceType: "module" },
    },
    plugins: {
      almadar: almadarPlugin,
      "react-compiler": reactCompiler,
    },
    rules: {
      "almadar/no-as-any": "error",
      "almadar/no-json-roundtrip": "error",
      "almadar/no-unknown-type": "error",
      "almadar/no-record-string-unknown": "error",
      "almadar/no-import-generated": "error",
      "almadar/atom-molecule-no-entity-prop": "error",
      "almadar/no-hardcoded-colors": "error",
      // react-compiler: disabled at package level — pre-existing patterns need incremental cleanup
      "react-compiler/react-compiler": "off",
    },
  },
  {
    // Components paint: the kernel decides, so none reaches its engine, its wire decoding or the host seam (P-084 M18).
    files: ["src/components/**/*.ts", "src/components/**/*.tsx"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{
          group: ["@almadar/shell-runtime/kernel/engine", "@almadar/shell-runtime/kernel/decode", "@almadar/shell-runtime/kernel/held-values", "@almadar/shell-runtime/kernel/host", "@almadar/shell-runtime/kernel/wire", "**/kernel/engine", "**/runtime/evaluation/*"],
          message: "A component paints what the kernel answered; it never drives the kernel engine or host seam (pillar 3).",
        }],
      }],
      "no-restricted-syntax": ["error", {
        selector: "CallExpression[callee.object.name='JSON'][callee.property.name='parse'] > CallExpression.arguments[callee.object.callee.name='kernelEvaluator']",
        message: "Kernel JSON is read in lib/ or core/, beside the type the shell declares for it (P-086 one wire); a component paints the typed value.",
      }],
    },
  },
];
