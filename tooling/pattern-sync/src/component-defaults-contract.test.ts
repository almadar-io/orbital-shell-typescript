import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { DESIGN_SYSTEM_DIR, PATTERNS_DIR } from './config.js';
import { literalExpressionToValue } from './parser.js';

type Literal = string | number | boolean;
type PropsSchema = Record<string, { default?: unknown }>;
type PatternRegistry = { patterns: Record<string, { sourceFile: string; propsSchema: PropsSchema }> };
type ComponentMapping = { mappings: Record<string, { component: string }> };

function parse(fileName: string, text: string): ts.SourceFile {
  return ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}

type Component = ts.FunctionLikeDeclaration | ts.ClassDeclaration;

/** The function or class behind a top-level component name, through `memo`/`forwardRef` and local aliases. */
function findComponent(sourceFile: ts.SourceFile, name: string): Component | undefined {
  function unwrap(node: ts.Expression): Component | undefined {
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return node;
    if (ts.isIdentifier(node)) return findComponent(sourceFile, node.text);
    if (ts.isAsExpression(node) || ts.isParenthesizedExpression(node)) return unwrap(node.expression);
    if (ts.isCallExpression(node) && node.arguments.length > 0) return unwrap(node.arguments[0]);
    return undefined;
  }
  for (const statement of sourceFile.statements) {
    if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name?.text === name) {
      return statement;
    }
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.name.text === name && declaration.initializer) {
        return unwrap(declaration.initializer);
      }
    }
  }
  return undefined;
}

/** `const {…} = <source>` statements of a body. */
function destructuresOf(body: ts.Node | undefined, source: string): ts.ObjectBindingPattern[] {
  if (!body || !ts.isBlock(body)) return [];
  return body.statements.filter(ts.isVariableStatement).flatMap((statement) =>
    statement.declarationList.declarations.flatMap(({ name, initializer }) =>
      ts.isObjectBindingPattern(name) && initializer?.getText() === source ? [name] : [],
    ),
  );
}

/** Where the component destructures its props: the parameter, `= props` in its body, or `= this.props` in a method. */
function propBindings(component: Component): ts.ObjectBindingPattern[] {
  if (ts.isClassDeclaration(component)) {
    return component.members
      .filter(ts.isMethodDeclaration)
      .flatMap((method) => destructuresOf(method.body, 'this.props'));
  }
  const parameter = component.parameters[0]?.name;
  if (parameter === undefined) return [];
  if (ts.isObjectBindingPattern(parameter)) return [parameter];
  return ts.isIdentifier(parameter) ? destructuresOf(component.body, parameter.text) : [];
}

function literalDefaults(component: Component): Map<string, Literal> {
  const out = new Map<string, Literal>();
  for (const pattern of propBindings(component)) {
    for (const element of pattern.elements) {
      const key = element.propertyName ?? element.name;
      if (!element.initializer || !(ts.isIdentifier(key) || ts.isStringLiteral(key))) continue;
      const value = literalExpressionToValue(element.initializer);
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        out.set(key.text, value);
      }
    }
  }
  return out;
}

function checkDefaults(
  pattern: string,
  component: Component,
  propsSchema: PropsSchema,
): { compared: number; mismatches: string[] } {
  const mismatches: string[] = [];
  const defaults = literalDefaults(component);
  for (const [prop, value] of defaults) {
    const schema = propsSchema[prop];
    const where = `${pattern}.${prop}: component ${JSON.stringify(value)}, registry`;
    if (schema === undefined) mismatches.push(`${where} has no such prop`);
    else if (schema.default === undefined) mismatches.push(`${where} states no default`);
    else if (schema.default !== value) mismatches.push(`${where} ${JSON.stringify(schema.default)}`);
  }
  return { compared: defaults.size, mismatches };
}

function readPatternsJson<T>(file: string): T {
  return JSON.parse(readFileSync(join(PATTERNS_DIR, file), 'utf8')) as T;
}

describe('component prop defaults contract', () => {
  it('every literal prop default in a pattern component is the one the registry states', () => {
    const registry = readPatternsJson<PatternRegistry>('patterns-registry.json');
    const { mappings } = readPatternsJson<ComponentMapping>('component-mapping.json');
    const mismatches: string[] = [];
    let compared = 0;
    for (const [pattern, { sourceFile, propsSchema }] of Object.entries(registry.patterns)) {
      const path = join(DESIGN_SYSTEM_DIR, sourceFile);
      const name = mappings[pattern]?.component;
      const component = name === undefined
        ? undefined
        : findComponent(parse(path, readFileSync(path, 'utf8')), name);
      if (component === undefined) {
        mismatches.push(`${pattern}: component ${name ?? '(unmapped)'} not found in ${sourceFile}`);
        continue;
      }
      const result = checkDefaults(pattern, component, propsSchema);
      compared += result.compared;
      mismatches.push(...result.mismatches.map((line) => `${line} (${sourceFile})`));
    }
    console.log(`compared ${compared} component defaults`);
    expect(mismatches).toEqual([]);
    expect(compared).toBeGreaterThan(300);
  }, 30_000);

  const control = (source: string, propsSchema: PropsSchema) => {
    const component = findComponent(parse('control.tsx', source), 'Card');
    if (component === undefined) throw new Error('control component not found');
    return checkDefaults('card', component, propsSchema).mismatches;
  };

  it('catches a differing value', () => {
    expect(control(
      `export const Card = React.memo(({ size = 'md', open: isOpen = true }) => null);`,
      { size: { default: 'lg' }, open: { default: true } },
    )).toEqual(['card.size: component "md", registry "lg"']);
  });

  it('catches an unstated value and an absent prop, ignoring private helpers', () => {
    expect(control(
      `function Row({ depth = 1 }) { return null; }
       export function Card(props) { const { gap = 2, tone = 'info' } = props; return null; }`,
      { gap: {} },
    )).toEqual([
      'card.gap: component 2, registry states no default',
      'card.tone: component "info", registry has no such prop',
    ]);
  });
});
