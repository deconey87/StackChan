#!/usr/bin/env bun
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import type { Reply } from "./claude-api";
import { firmware, REPO } from "./firmware";
import { journeys, runJourney } from "./journeys";
import { isMac, MAC_LINK, MODES, type Mode, type Place, Session, sourceHash, until } from "./session";
import { knock, quiet } from "./sound";

const USAGE = `control.ts doctor                       is everything fit to be driven?
control.ts run [feature...]             prove features on their own instances (default: all)
control.ts launch start|chat|gemini [NAME=value...]
                                        start mac-link and keep it running, with settings
control.ts connect [version]            open Mac.Link on the simulated StackChan
control.ts disconnect                   close it
control.ts type "<line>"                type a line into the terminal of mac-link
control.ts tap                          tap the screen
control.ts hear "<text>"                tap, then say the text into the microphone
control.ts call "<text>"                say the wake word, then the text
control.ts hear --silence | --knock     tap, then say nothing | make a noise
control.ts reply "<text>"               say the text the next time it listens without a tap
control.ts answer '<json>'              decide the next answer of Claude:
                                        {"reply","emotion","head","delayMs","status","stopReason"}
control.ts expect terminal|screen|wire "<text>" [seconds]
                                        wait for it (terminal and wire: since the last action)
control.ts show terminal|screen|wire    print it
control.ts stop                         end mac-link and keep the evidence
Features: ${Object.keys(journeys).join(", ")}
With several instances, set VERIFY_RUN to the name that launch printed.`;

const EVIDENCE = join(REPO, ".verify/mac-link");
const RUNS = join(tmpdir(), `verify-mac-link-runs-${process.getuid?.() ?? 0}`);
/** A forgotten instance ends on its own. */
const IDLE_MS = 30 * 60_000;

type Run = { name: string; pid: number; control: string; port: number; source: string; evidence: string };

const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};
const newName = () => `${new Date().toISOString().replace(/[-:]|\..*/g, "")}-${process.pid}`;
const isAlive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

function liveRuns(): Run[] {
  if (!existsSync(RUNS)) return [];
  return readdirSync(RUNS)
    .filter((file) => file.endsWith(".json"))
    .map((file) => JSON.parse(readFileSync(join(RUNS, file), "utf8")) as Run)
    .filter((run) => isAlive(run.pid));
}

function currentRun(): Run {
  const runs = liveRuns();
  const named = process.env.VERIFY_RUN;
  const found = named ? runs.filter((run) => run.name === named) : runs;
  if (found.length === 1) return found[0]!;
  return fail(
    found.length
      ? `Several instances are running. Set VERIFY_RUN to one of: ${found.map((run) => run.name).join(", ")}`
      : "No instance is running. Start one with `control.ts launch start`.",
  );
}

async function launch(mode: string, settings: string[]) {
  const known = MODES.find((name) => name === mode);
  if (!known) fail(USAGE);
  mkdirSync(RUNS, { recursive: true, mode: 0o700 });
  const name = newName();
  const file = join(RUNS, `${name}.json`);
  const logPath = join(RUNS, `${name}.log`);
  const log = openSync(logPath, "w");
  const keeper = Bun.spawn([process.execPath, import.meta.path, "keep", name, mode, ...settings], {
    stdin: "ignore",
    stdout: log,
    stderr: log,
    detached: true,
  });
  closeSync(log);
  keeper.unref();
  await until("mac-link to start", () => existsSync(file) || keeper.exitCode !== null, 130_000);
  const errors = readFileSync(logPath, "utf8");
  rmSync(logPath);
  if (!existsSync(file)) fail(errors);
  const run = JSON.parse(readFileSync(file, "utf8")) as Run;
  console.log(`${run.name}: \`bun run ${mode}\` waits for StackChan on port ${run.port}\nevidence: ${run.evidence}`);
}

/** Runs in the background and holds the instance between the commands. */
async function keep(name: string, mode: Mode, settings: string[]) {
  const evidence = join(EVIDENCE, name);
  const env = Object.fromEntries(settings.map((setting) => setting.split(/=(.*)/s).slice(0, 2)));
  const session = await Session.launch(mode, evidence, env);
  const file = join(RUNS, `${name}.json`);
  const source = sourceHash(session.root);
  const end = async () => {
    rmSync(file, { force: true });
    return await session.close();
  };
  let idle = setTimeout(() => {}, 0);
  const rest = () => {
    clearTimeout(idle);
    idle = setTimeout(() => end().then(() => process.exit()), IDLE_MS);
  };
  rest();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 255,
    async fetch(request) {
      rest();
      // A web page could send a request here, but not with this header.
      if (request.headers.get("x-verify") !== name) return new Response("no", { status: 403 });
      const [verb, ...args] = (await request.json()) as string[];
      try {
        const text = await act(session, verb!, args);
        if (verb === "stop") {
          const code = await end();
          setTimeout(() => process.exit(), 100);
          return new Response(`mac-link ended (${code}). Evidence: ${evidence}`);
        }
        return new Response(text);
      } catch (error) {
        return new Response((error as Error).message, { status: 400 });
      }
    },
  });
  const run: Run = { name, pid: process.pid, control: server.url.href, port: session.port, source, evidence };
  writeFileSync(file, JSON.stringify(run), { mode: 0o600 });
}

async function act(session: Session, verb: string, args: string[]): Promise<string> {
  const [first = "", second = "", third] = args;
  switch (verb) {
    case "connect": {
      const device = await session.connect(first ? { version: Number(first) } : {});
      if (device.closeCode !== null) throw new Error(`refused (${device.closeCode})`);
      return session.screenText();
    }
    case "disconnect":
      session.disconnect();
      return "disconnected";
    case "type":
      session.type(first);
      return `typed: ${first}`;
    case "tap":
      session.tap();
      return "tapped";
    case "hear":
      await session.hear(
        first === "--silence" ? quiet(100) : first === "--knock" ? knock() : Buffer.concat([quiet(300), await session.voiceOf(first)]),
      );
      return `tapped, and the microphone hears: ${first}`;
    case "call":
      await session.call(Buffer.concat([quiet(300), await session.voiceOf(first)]));
      return `called, and the microphone hears: ${first}`;
    case "reply":
      session.prepareReply(Buffer.concat([quiet(300), await session.voiceOf(first)]));
      return `the microphone will hear: ${first}`;
    case "answer":
      session.prepareAnswer(JSON.parse(first) as Reply);
      return `the next answer is ${first}`;
    case "expect":
      await session.expect(first as Place, second, third ? Number(third) * 1000 : undefined);
      return `seen in the ${first}: ${second}`;
    case "show":
      return session.read(first as Place);
    case "health":
      return JSON.stringify({ running: session.isRunning(), rejected: session.device?.rejected ?? [] });
    case "stop":
      return "";
    default:
      throw new Error(USAGE);
  }
}

async function ask(run: Run, command: string[]) {
  const response = await fetch(run.control, {
    method: "POST",
    headers: { "x-verify": run.name },
    body: JSON.stringify(command),
  });
  return { ok: response.ok, text: await response.text() };
}

async function doctor() {
  let healthy = true;
  const report = (ok: boolean, text: string) => {
    healthy &&= ok;
    console.log(`${ok ? "ok  " : "BAD "} ${text}`);
  };
  report(existsSync(join(MAC_LINK, "node_modules/zod")), "the packages of mac-link are installed (else: bun install --frozen-lockfile in mac-link)");
  const mac = await import(join(MAC_LINK, "src/protocol.ts"));
  const pairs: [string, unknown, unknown][] = [
    ["protocol version", mac.PROTOCOL_VERSION, firmware.protocolVersion],
    ["emotions", [...mac.EMOTIONS].sort().join(), [...firmware.emotions].sort().join()],
    ["head limits", Object.values(mac.HEAD_LIMITS).join(), [firmware.maxYaw, firmware.minPitch, firmware.maxPitch].join()],
    ["sample rate", mac.SPEECH_SAMPLE_RATE, firmware.sampleRate],
    ["sound window", mac.SPEECH_WINDOW_BYTES, firmware.windowBytes],
    ["longest text in bytes", mac.MAX_TEXT_CHARS * 4, firmware.maxTextBytes],
  ];
  for (const [what, ours, theirs] of pairs)
    report(ours === theirs, `${what}: ${ours} on the Mac, ${theirs} in the firmware`);
  console.log(
    isMac
      ? "info voice and recognition: the real ones of macOS"
      : "info voice and recognition: STAND-INS, because this is not a Mac. They prove the path of the sound, not how it sounds or what is understood",
  );
  const runs = liveRuns();
  if (!runs.length) console.log("info no instance is running");
  for (const run of runs) {
    const answer = await ask(run, ["health"]).catch(() => null);
    const health = answer?.ok ? (JSON.parse(answer.text) as { running: boolean; rejected: string[] }) : null;
    report(!!health?.running, `${run.name}: mac-link is running`);
    const status = await fetch(`http://127.0.0.1:${run.port}/device`).then((r) => r.status, () => 0);
    report(status === 401, `${run.name}: port ${run.port} turns strangers away`);
    report(run.source === sourceHash(MAC_LINK), `${run.name}: runs the code of this checkout (else: stop and launch again)`);
    report(!health?.rejected.length, `${run.name}: the firmware would accept everything it was sent`);
  }
  if (!healthy) process.exit(1);
}

async function run(names: string[]) {
  const features = names.length ? names : Object.keys(journeys);
  const unknown = features.filter((name) => !journeys[name]);
  if (unknown.length) fail(`Unknown feature: ${unknown.join(", ")}\n${USAGE}`);
  const evidence = join(EVIDENCE, newName());
  let failures = 0;
  // Each has its own instance, so they do not disturb each other.
  await Promise.all(
    features.map(async (feature) => {
      const { checks } = await runJourney(feature, join(evidence, feature));
      failures += checks.filter((check) => !check.ok).length;
      console.log([`\n${feature}`, ...checks.map(({ id, ok, error }) => `  ${ok ? "PASS" : "FAIL"} ${id}${error ? `: ${error}` : ""}`)].join("\n"));
    }),
  );
  console.log(`\n${failures ? `${failures} FAILED` : "all passed"}${isMac ? "" : " (voice and recognition were stand-ins)"}\nevidence: ${relative(process.cwd(), evidence) || evidence}`);
  process.exit(failures ? 1 : 0);
}

const [verb, ...args] = process.argv.slice(2);
if (verb === "doctor") await doctor();
else if (verb === "run") await run(args);
else if (verb === "launch") await launch(args[0] ?? "", args.slice(1));
else if (verb === "keep") await keep(args[0]!, args[1] as Mode, args.slice(2));
else if (!verb || verb === "help" || verb === "--help") console.log(USAGE);
else {
  const { ok, text } = await ask(currentRun(), [verb, ...args]);
  if (!ok) fail(text);
  console.log(text);
}
