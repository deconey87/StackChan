// Stands in for `xcrun swiftc -O -o <output> <source>`: the "compiled" helper
// runs transcribe.ts.
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const output = process.argv[process.argv.indexOf("-o") + 1]!;
writeFileSync(output, `#!/bin/sh\nexec '${process.execPath}' '${join(import.meta.dir, "transcribe.ts")}'\n`);
chmodSync(output, 0o755);
