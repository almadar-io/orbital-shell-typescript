"use strict";

const path = require("node:path");
const test = require("node:test");
const { RuleTester } = require("eslint");
const tsParser = require("@typescript-eslint/parser");
const rule = require("../rules/no-row-reordering");

const fixtureDir = path.join(__dirname, "fixtures", "row-types");
const filename = path.join(fixtureDir, "file.ts");

const ruleTester = new RuleTester({
  languageOptions: {
    parser: tsParser,
    parserOptions: { project: "./tsconfig.json", tsconfigRootDir: fixtureDir },
  },
});

const head = 'import type { EntityRow } from "@almadar/core";\n';
const wireHead = 'import type { EntityRow } from "@almadar/core/kernel-wire";\n';
const at = (code) => ({ code, filename });
const flagged = (code, method) => ({ code, filename, errors: [{ messageId: "noRowReordering", data: { method } }] });

test("almadar/no-row-reordering", { timeout: 60000 }, () => {
  ruleTester.run("no-row-reordering", rule, {
    valid: [
      at("export const f = (rows: string[]) => rows.slice(0, 2);"),
      at("export const f = (text: string) => text.slice(0, 2);"),
      at("type Row = { id?: string } & Record<string, string>;\nexport const f = (rows: Row[]) => rows.sort();"),
      at("type EntityRow = { id?: string };\nexport const f = (rows: EntityRow[]) => rows.reverse();"),
      at(`${head}export const f = (rows: readonly EntityRow[]) => rows.map((r) => r.id).sort();`),
      at(`${head}export const f = (rows: readonly EntityRow[]) => rows.filter((r) => r.id !== undefined);`),
      at(`${head}export const f = (row: EntityRow) => String(row.title).slice(0, 2);`),
    ],
    invalid: [
      flagged(`${head}export const f = (rows: readonly EntityRow[]) => rows.slice(0, 2);`, "slice"),
      flagged(`${head}export const f = (rows: EntityRow[]) => rows.sort();`, "sort"),
      flagged(`${head}export const f = (rows: EntityRow[]) => rows.splice(0, 1);`, "splice"),
      flagged(`${head}export const f = (rows: readonly EntityRow[]) => [...rows].reverse();`, "reverse"),
      flagged(`${head}export const f = (rows?: readonly EntityRow[]) => rows?.slice(1);`, "slice"),
      flagged(`${head}declare const painted: (EntityRow | null)[];\nexport const x = painted.slice();`, "slice"),
      flagged('import type { EntityWith } from "@almadar/core";\nexport const f = (rows: readonly EntityWith<{ title: string }>[]) => rows.slice(0, 2);', "slice"),
      flagged(`${wireHead}export const f = (rows: EntityRow[]) => rows.sort();`, "sort"),
    ],
  });
});
