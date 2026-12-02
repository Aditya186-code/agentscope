#!/usr/bin/env node
// Runs the TypeScript CLI (and lets eval entry files be .ts) via tsx.
import { tsImport } from "tsx/esm/api";

await tsImport("../src/main.ts", import.meta.url);
