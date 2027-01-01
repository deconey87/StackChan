// Loaded into mac-link on machines that are not a Mac. It sends the calls of
// macOS programs to the stand-ins beside this file and leaves the rest alone.
import { join } from "node:path";

const STAND_INS: Record<string, string> = {
  "/usr/bin/say": "say.ts",
  "/usr/bin/xcrun": "xcrun.ts",
  scutil: "scutil.ts",
};

delete process.env.BUN_OPTIONS;

function redirect<T extends (command: string[], ...rest: any[]) => any>(spawn: T): T {
  return ((command: string[], ...rest: unknown[]) => {
    const standIn = STAND_INS[command[0] ?? ""];
    const actual = standIn
      ? [process.execPath, join(import.meta.dir, standIn), ...command.slice(1)]
      : command;
    return spawn(actual, ...rest);
  }) as T;
}

Bun.spawn = redirect(Bun.spawn as never);
Bun.spawnSync = redirect(Bun.spawnSync as never);
