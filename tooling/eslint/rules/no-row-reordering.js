"use strict";

const REORDERING_METHODS = new Set(["splice", "sort", "slice", "reverse"]);
// The wire row in kernel-wire is its own declaration; EntityWith is an EntityRow whose alias replaces the name.
const ROW_TYPES = [
  { specifier: "@almadar/core", names: ["EntityRow", "EntityWith"] },
  { specifier: "@almadar/core/kernel-wire", names: ["EntityRow"] },
];

const rowSymbolsByProgram = new WeakMap();

function rowSymbols(ts, program, containingFile) {
  const cached = rowSymbolsByProgram.get(program);
  if (cached) return cached;

  const checker = program.getTypeChecker();
  const symbols = new Set();
  for (const { specifier, names } of ROW_TYPES) {
    const { resolvedModule } = ts.resolveModuleName(specifier, containingFile, program.getCompilerOptions(), ts.sys);
    if (!resolvedModule) {
      throw new Error(`no-row-reordering: cannot resolve "${specifier}" from ${containingFile}`);
    }
    const sourceFile = program.getSourceFile(resolvedModule.resolvedFileName);
    // A module no file of the program imports cannot type any of its values.
    if (!sourceFile) continue;
    const moduleSymbol = checker.getSymbolAtLocation(sourceFile);
    const exports = moduleSymbol ? checker.getExportsOfModule(moduleSymbol) : [];
    for (const name of names) {
      const exported = exports.find((s) => s.name === name);
      if (!exported) {
        throw new Error(`no-row-reordering: "${specifier}" exports no ${name}`);
      }
      symbols.add(exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported);
    }
  }
  rowSymbolsByProgram.set(program, symbols);
  return symbols;
}

const constituents = (type) => (type.isUnion() ? type.types : [type]);

module.exports = {
  meta: {
    type: "problem",
    docs: {
      description: "Disallow reordering or cutting an array of core EntityRow in a component",
      requiresTypeChecking: true,
    },
    schema: [],
    messages: {
      noRowReordering:
        "`.{{method}}` on EntityRow[]: a component paints the rows it was given; the program orders, filters and pages them (pillar 3).",
    },
  },

  create(context) {
    const services = context.sourceCode.parserServices;
    if (!services || !services.program) {
      throw new Error("no-row-reordering needs type information: set parserOptions.projectService or parserOptions.project");
    }
    const ts = require("typescript");
    const checker = services.program.getTypeChecker();
    const rows = rowSymbols(ts, services.program, context.filename);

    const isRowArray = (type) =>
      constituents(checker.getNonNullableType(type)).some((member) => {
        if (!checker.isArrayType(member) && !checker.isTupleType(member)) return false;
        const element = checker.getIndexTypeOfType(member, ts.IndexKind.Number);
        if (!element) return false;
        const isRow = (t) => t.aliasSymbol !== undefined && rows.has(t.aliasSymbol);
        const bare = checker.getNonNullableType(element);
        return isRow(bare) || constituents(bare).some(isRow);
      });

    return {
      "CallExpression > MemberExpression.callee[computed=false]"(node) {
        const method = node.property.name;
        if (!REORDERING_METHODS.has(method)) return;
        if (!isRowArray(services.getTypeAtLocation(node.object))) return;
        context.report({ node: node.property, messageId: "noRowReordering", data: { method } });
      },
    };
  },
};
