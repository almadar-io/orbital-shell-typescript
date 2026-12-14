import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { installKernelEvaluator, lazyKernelExports } from '@almadar/core';
import * as kernel from '@almadar/kernel';

installKernelEvaluator(
  lazyKernelExports(() => {
    kernel.initSync({ module: readFileSync(createRequire(import.meta.url).resolve('@almadar/kernel/kernel.wasm')) });
    return kernel;
  }),
);
