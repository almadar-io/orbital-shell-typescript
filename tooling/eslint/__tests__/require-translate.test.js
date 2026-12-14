"use strict";

const test = require("node:test");
const path = require("node:path");
const { RuleTester } = require("eslint");
const tsParser = require("@typescript-eslint/parser");
const rule = require("../rules/require-translate");

const ruleTester = new RuleTester({
  languageOptions: {
    parser: tsParser,
    parserOptions: { ecmaVersion: "latest", sourceType: "module", ecmaFeatures: { jsx: true } },
  },
});

const filename = "/repo/renderers/web/src/components/core/molecules/Thing.tsx";
const importLine = "import { useTranslate } from '../../../core';\n";
const localeFile = path.relative(process.cwd(), path.join(__dirname, "fixtures", "locale-en.json"));
const literals = [{ checkLiterals: true }];
const keys = [{ localeFiles: [localeFile] }];

test("almadar/require-translate", () => {
  ruleTester.run("require-translate", rule, {
    valid: [
      { filename, code: importLine + "export const A = () => <div>{t('common.save')}</div>;", options: literals },
      { filename, code: importLine + "export const A = () => <input placeholder={t('common.save')} />;", options: literals },
      { filename, code: importLine + "export const A = () => <div>{'...'}</div>;", options: literals },
      { filename, code: importLine + "export const A = () => t('common.save');", options: keys },
      { filename, code: importLine + "export const A = () => <div>Plain</div>;" },
    ],
    invalid: [
      { filename, code: importLine + "export const A = () => <div>Save now</div>;", options: literals, errors: [{ messageId: "untranslatedLiteral" }] },
      { filename, code: importLine + "export const A = () => <input placeholder='Name' />;", options: literals, errors: [{ messageId: "untranslatedLiteral" }] },
      { filename, code: importLine + "export const A = () => <input aria-label={'Name'} />;", options: literals, errors: [{ messageId: "untranslatedLiteral" }] },
      { filename, code: importLine + "export const A = () => t('common.nope');", options: keys, errors: [{ messageId: "missingLocaleKey" }] },
      { filename, code: "export const A = () => null;", errors: [{ messageId: "missingUseTranslate" }] },
    ],
  });
});
