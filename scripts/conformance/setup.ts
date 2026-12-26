import { basename } from "node:path";
import { afterAll, expect } from "vitest";
import { flush } from "./record.js";

afterAll(() => flush(basename(expect.getState().testPath!, ".test.ts")));
