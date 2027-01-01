// Creates the shared token and points the firmware at this Mac. Both values
// stay in git-ignored files.
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_PORT, DEVICE_PATH } from "./protocol";

const root = join(import.meta.dir, "..");
const envPath = join(root, ".env");
const firmware = join(root, "../firmware");

/** Replaces the line that sets `key`, or appends it. */
export function setLine(source: string, key: string, line: string): string {
  const lines = source.split("\n");
  const index = lines.findIndex((l) => l.startsWith(`${key}=`));
  if (index >= 0) lines[index] = line;
  else {
    while (lines.at(-1) === "") lines.pop();
    lines.push(line, "");
  }
  return lines.join("\n");
}

function update(path: string, values: Record<string, string>) {
  let source = existsSync(path) ? readFileSync(path, "utf8") : "";
  for (const [key, value] of Object.entries(values))
    source = setLine(source, key, `${key}=${value}`);
  writeFileSync(path, source, { mode: 0o600 });
}

if (import.meta.main) {
  const host = Bun.spawnSync(["scutil", "--get", "LocalHostName"])
    .stdout.toString()
    .trim();
  if (!host) throw new Error("この Mac の LocalHostName を取得できません");

  const saved = existsSync(envPath) ? readFileSync(envPath, "utf8") : "";
  const token =
    saved.match(/^MAC_LINK_TOKEN=(\w+)$/m)?.[1] ??
    Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("hex");
  update(envPath, { MAC_LINK_TOKEN: token });
  chmodSync(envPath, 0o600);

  const config = {
    CONFIG_STACKCHAN_MAC_LINK_URL: `"ws://${host}.local:${DEFAULT_PORT}${DEVICE_PATH}"`,
    CONFIG_STACKCHAN_MAC_LINK_TOKEN: `"${token}"`,
  };
  const overlay = join(firmware, "sdkconfig.defaults.local");
  update(overlay, config);
  chmodSync(overlay, 0o600);
  // An existing sdkconfig wins over the defaults, so keep it in step.
  const generated = join(firmware, "sdkconfig");
  if (
    existsSync(generated) &&
    readFileSync(generated, "utf8").includes("CONFIG_STACKCHAN_MAC_LINK_URL=")
  )
    update(generated, config);

  console.log("接続先とトークンを設定しました。ファームウェアをビルドし直してください。");
}
