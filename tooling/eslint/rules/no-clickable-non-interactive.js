"use strict";

module.exports = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow onClick on non-interactive containers unless the element is made operable (role and keyboard handler, or a pressable helper spread).",
      category: "Almadar Accessibility",
    },
    messages: {
      clickableNonInteractive:
        "'{{name}}' is a non-interactive container with onClick. Spread pressableProps(handler) or add role and onKeyDown.",
    },
    schema: [
      {
        type: "object",
        properties: {
          containers: { type: "array", items: { type: "string" } },
          pressableHelpers: { type: "array", items: { type: "string" } },
        },
        required: ["containers", "pressableHelpers"],
        additionalProperties: false,
      },
    ],
  },

  create(context) {
    const options = context.options[0];
    if (!options) return {};
    const containers = new Set(options.containers);
    const helpers = new Set(options.pressableHelpers);

    function elementName(nameNode) {
      return nameNode.type === "JSXIdentifier" ? nameNode.name : null;
    }

    function attrName(attr) {
      return attr.type === "JSXAttribute" && attr.name.type === "JSXIdentifier"
        ? attr.name.name
        : null;
    }

    function isHelperSpread(attr) {
      if (attr.type !== "JSXSpreadAttribute") return false;
      const arg = attr.argument;
      return (
        arg.type === "CallExpression" &&
        arg.callee.type === "Identifier" &&
        helpers.has(arg.callee.name)
      );
    }

    return {
      JSXOpeningElement(node) {
        const name = elementName(node.name);
        if (name === null || !containers.has(name)) return;
        const attrs = node.attributes;
        const click = attrs.find((a) => attrName(a) === "onClick");
        if (!click) return;
        if (attrs.some(isHelperSpread)) return;
        const hasRole = attrs.some((a) => attrName(a) === "role");
        const hasKey = attrs.some((a) => {
          const n = attrName(a);
          return n === "onKeyDown" || n === "onKeyUp" || n === "onKeyPress";
        });
        if (hasRole && hasKey) return;
        context.report({ node: click, messageId: "clickableNonInteractive", data: { name } });
      },
    };
  },
};
