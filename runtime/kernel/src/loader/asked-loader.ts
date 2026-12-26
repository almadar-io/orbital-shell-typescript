/**
 * A `SchemaLoader` that asks for each lazy program when a route first needs it: a split guest's viewer opens a lazy page
 * by asking its guest for that page's client program by file (`program/lazy`, EXEC-LOAD-2), and the answer arrives later
 * through `answer`.
 *
 * @packageDocumentation
 */

import type { OrbitalSchema } from "@almadar/core";
import type { IslandSpec } from "@almadar/core/kernel-wire";
import type { LoadResult, LoadedSchema, SchemaLoader } from "./schema-loader.js";

/** One answered ask: the file and its client program, or why the guest refused it. */
export interface LazyAnswer {
  file: string;
  program?: OrbitalSchema;
  islands?: IslandSpec[];
  error?: string;
}

export class AskedLoader implements SchemaLoader {
  private readonly loaded = new Map<string, { program: OrbitalSchema; islands?: IslandSpec[] }>();
  private readonly waiting = new Map<string, Array<(answer: LazyAnswer) => void>>();

  constructor(private readonly ask: (file: string) => void) {}

  /** The file the kernel asks for is already joined to its importer's folder. */
  resolvePath(importPath: string): LoadResult<string> {
    return { success: true, data: importPath };
  }

  async load(importPath: string): Promise<LoadResult<LoadedSchema>> {
    const file = importPath;
    const held = this.loaded.get(file);
    const answer: LazyAnswer = held !== undefined ? { file, program: held.program, ...(held.islands === undefined ? {} : { islands: held.islands }) } : await this.asked(file);
    return answer.program === undefined
      ? { success: false, error: answer.error ?? `The guest answered no program for ${file}` }
      : { success: true, data: { schema: answer.program, sourcePath: file, importPath, ...(answer.islands === undefined ? {} : { islands: answer.islands }) } };
  }

  /** Settle every load waiting on `answer.file`; false when none was. */
  answer(answer: LazyAnswer): boolean {
    const waiters = this.waiting.get(answer.file);
    if (waiters === undefined) return false;
    this.waiting.delete(answer.file);
    if (answer.program !== undefined) this.loaded.set(answer.file, { program: answer.program, ...(answer.islands === undefined ? {} : { islands: answer.islands }) });
    waiters.forEach((settle) => settle(answer));
    return true;
  }

  private asked(file: string): Promise<LazyAnswer> {
    return new Promise((settle) => {
      const waiters = this.waiting.get(file);
      if (waiters !== undefined) {
        waiters.push(settle);
        return;
      }
      this.waiting.set(file, [settle]);
      this.ask(file);
    });
  }

  clearCache(): void {
    this.loaded.clear();
  }

  getCacheStats(): { size: number } {
    return { size: this.loaded.size };
  }
}
