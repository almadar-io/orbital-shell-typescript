"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { isStoryFile, isTemplateFile, isOrganism } = require("../utils/helpers");

/**
 * Check if a file is inside a molecules/ directory.
 */
function isMolecule(filename) {
  return /\/molecules\//.test(filename);
}

/**
 * Check if a file is inside an atoms/ directory (but NOT molecules/).
 */
function isAtom(filename) {
  return /\/atoms\//.test(filename) && !isMolecule(filename);
}

module.exports = {
  meta: {
    type: "suggestion",
    docs: {
      description: "Require useTranslate import in organism and molecule components for i18n",
      category: "Almadar Architecture",
    },
    messages: {
      missingUseTranslate:
        "Component '{{name}}' should import useTranslate for i18n. Add: const { t } = useTranslate();",
      untranslatedLiteral:
        "User-facing text '{{text}}' is not routed through t().",
      missingLocaleKey:
        "Translation key '{{key}}' is missing from locale table '{{locale}}'.",
    },
    schema: [
      {
        type: "object",
        properties: {
          checkLiterals: { type: "boolean" },
          localeFiles: { type: "array", items: { type: "string" } },
          literalAttributes: { type: "array", items: { type: "string" } },
        },
        additionalProperties: false,
      },
    ],
  },

  create(context) {
    const filename = context.filename;

    // Only applies to .tsx files in design-system/ or renderers/web/src/components/
    if (!/\.(tsx)$/.test(filename)) return {};
    if (!/(design-system|renderers\/web\/src\/components)\//.test(filename)) return {};

    // Skip story files, atom files, template files
    if (isStoryFile(filename)) return {};
    if (isAtom(filename)) return {};
    if (isTemplateFile(filename)) return {};

    // Only check organisms and molecules
    if (!isOrganism(filename) && !isMolecule(filename)) return {};

    let hasUseTranslateImport = false;
    const exportedComponents = [];

    const options = context.options[0] || {};
    const literalAttributes = new Set(
      options.literalAttributes || ["label", "placeholder", "aria-label", "title"],
    );
    const locales = (options.localeFiles || []).map((file) => {
      const resolved = path.resolve(context.cwd, file);
      return { file, keys: new Set(Object.keys(JSON.parse(fs.readFileSync(resolved, "utf8")))) };
    });

    function hasLetters(text) {
      return /\p{L}/u.test(text);
    }

    return {
      JSXText(node) {
        if (!options.checkLiterals) return;
        const text = node.value.trim();
        if (text === "" || !hasLetters(text)) return;
        context.report({ node, messageId: "untranslatedLiteral", data: { text } });
      },

      JSXAttribute(node) {
        if (!options.checkLiterals) return;
        if (node.name.type !== "JSXIdentifier" || !literalAttributes.has(node.name.name)) return;
        const value = node.value;
        if (!value) return;
        const text =
          value.type === "Literal" && typeof value.value === "string"
            ? value.value
            : value.type === "JSXExpressionContainer" &&
                value.expression.type === "Literal" &&
                typeof value.expression.value === "string"
              ? value.expression.value
              : null;
        if (text === null || text.trim() === "" || !hasLetters(text)) return;
        context.report({ node, messageId: "untranslatedLiteral", data: { text } });
      },

      CallExpression(node) {
        if (locales.length === 0) return;
        if (node.callee.type !== "Identifier" || node.callee.name !== "t") return;
        const arg = node.arguments[0];
        if (!arg || arg.type !== "Literal" || typeof arg.value !== "string") return;
        for (const locale of locales) {
          if (!locale.keys.has(arg.value)) {
            context.report({
              node: arg,
              messageId: "missingLocaleKey",
              data: { key: arg.value, locale: locale.file },
            });
          }
        }
      },

      // Check for import of useTranslate from @almadar/shell-web/core or the relative core barrel
      ImportDeclaration(node) {
        const source = node.source.value;
        if (
          source === "@almadar/shell-web/core" ||
          /(^|\/)core(\/index)?$/.test(source) ||
          /useTranslate/.test(source)
        ) {
          for (const specifier of node.specifiers) {
            if (
              specifier.type === "ImportSpecifier" &&
              specifier.imported.name === "useTranslate"
            ) {
              hasUseTranslateImport = true;
            }
          }
        }
      },

      // Track exported components: export const Foo = ...
      ExportNamedDeclaration(node) {
        if (node.declaration && node.declaration.type === "VariableDeclaration") {
          for (const decl of node.declaration.declarations) {
            if (
              decl.id.type === "Identifier" &&
              /^[A-Z]/.test(decl.id.name)
            ) {
              exportedComponents.push(decl.id);
            }
          }
        }
        // export function Foo
        if (
          node.declaration &&
          node.declaration.type === "FunctionDeclaration" &&
          node.declaration.id &&
          /^[A-Z]/.test(node.declaration.id.name)
        ) {
          exportedComponents.push(node.declaration.id);
        }
      },

      "Program:exit"() {
        if (hasUseTranslateImport) return;
        if (exportedComponents.length === 0) return;

        // Report on the first exported component
        context.report({
          node: exportedComponents[0],
          messageId: "missingUseTranslate",
          data: { name: exportedComponents[0].name },
        });
      },
    };
  },
};
