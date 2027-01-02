// One isolated run of the real mac-link, with a simulated StackChan and a
// stand-in for the Claude API around it.
import { createHash } from "node:crypto";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Reply, startClaudeApi } from "./claude-api";
import { Device } from "./device";
import { startGeminiApi } from "./gemini-api";
import { REPO } from "./firmware";
import { standInSpeech, wav } from "./sound";
import { recognize, remember } from "./stand-ins/memory";

export const MODES = ["start", "chat", "gemini"] as const;
export type Mode = (typeof MODES)[number];
export type Place = "terminal" | "screen" | "wire";
export const isMac = process.platform === "darwin";
export const MAC_LINK = join(REPO, "mac-link");
const COPIED = ["src", "native", ".build", "package.json", "persona.md", "tsconfig.json"];

/** Changes whenever the code under test does. */
export function sourceHash(root: string): string {
  const hash = createHash("sha256");
  for (const part of ["src", "native"])
    for (const file of readdirSync(join(root, part)).sort())
      hash.update(file).update(readFileSync(join(root, part, file)));
  return hash.update(readFileSync(join(root, "persona.md"))).digest("hex").slice(0, 12);
}

/** Polls, because the events come from another process. */
export async function until<T>(what: string, check: () => T | Promise<T>, timeoutMs = 5000): Promise<NonNullable<T>> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value as NonNullable<T>;
    if (Date.now() >= end) throw new Error(`waited ${timeoutMs / 1000} s in vain for ${what}`);
    await Bun.sleep(20);
  }
}

/** Only what mac-link needs. No key, sign-in or proxy of the user gets through. */
function cleanEnv(extra: Record<string, string>): Record<string, string> {
  const kept = ["PATH", "HOME", "USER", "LANG", "LC_ALL", "DEVELOPER_DIR"];
  return {
    ...Object.fromEntries(kept.flatMap((name) => (process.env[name] ? [[name, process.env[name]!]] : []))),
    ...extra,
  };
}

export class Session {
  device: Device | null = null;
  port = 0;
  exitCode: number | null = null;
  private terminal = "";
  private wire: string[] = [];
  private mark = { terminal: 0, wire: 0 };
  private readonly began = Date.now();
  private app!: ReturnType<Session["spawn"]>;
  private readonly claude = startClaudeApi((entry) => this.write("claude.jsonl", entry));
  private readonly gemini = startGeminiApi((entry) => this.write("gemini.jsonl", entry));

  private constructor(
    readonly mode: Mode,
    readonly evidence: string,
    readonly scratch: string,
  ) {}

  /** Copies the checkout, runs its setup and starts it. Resolves when it waits for StackChan. */
  static async launch(mode: Mode, evidence: string, settings: Record<string, string> = {}): Promise<Session> {
    if (!existsSync(join(MAC_LINK, "node_modules")))
      throw new Error("mac-link has no node_modules. Run `bun install --frozen-lockfile` in mac-link first.");
    mkdirSync(evidence, { recursive: true });
    const scratch = realpathSync(mkdtempSync(join(tmpdir(), "verify-mac-link-")));
    const session = new Session(mode, evidence, scratch);
    try {
      mkdirSync(join(scratch, "tmp"));
      mkdirSync(join(scratch, "firmware"));
      mkdirSync(join(scratch, "mac-link"));
      for (const part of COPIED)
        if (existsSync(join(MAC_LINK, part)) && (isMac || part !== ".build"))
          cpSync(join(MAC_LINK, part), join(session.root, part), { recursive: true, preserveTimestamps: true });
      symlinkSync(join(MAC_LINK, "node_modules"), join(session.root, "node_modules"));
      await session.setup();
      session.app = session.spawn(["run", mode], settings);
      session.follow();
      // chat compiles the speech recognizer on its first start
      const ready = mode === "start" ? "/help で命令の一覧" : "Ctrl+C で終了します。";
      await until(`"${ready}" in the terminal`, () => session.exited() || session.terminal.includes(ready), 120_000);
      session.port = Number(session.terminal.match(/ポート (\d+) で/)?.[1]);
      return session;
    } catch (error) {
      await session.close();
      throw error;
    }
  }

  get root() {
    return join(this.scratch, "mac-link");
  }

  private env(settings: Record<string, string> = {}) {
    return cleanEnv({
      TMPDIR: join(this.scratch, "tmp"),
      MAC_LINK_PORT: "0",
      ANTHROPIC_BASE_URL: this.claude.url,
      ANTHROPIC_API_KEY: "verify-only",
      ANTHROPIC_CONFIG_DIR: join(this.scratch, "no-sign-in"),
      GEMINI_API_KEY: "verify-only",
      MAC_LINK_GEMINI_URL: this.gemini.url,
      MAC_LINK_VOICEVOX_URL: this.gemini.url.replace("ws:", "http:"),
      VERIFY_MEMORY: join(this.scratch, "memory"),
      ...(!isMac && { BUN_OPTIONS: `--preload=${join(import.meta.dir, "stand-ins/preload.ts")}` }),
      ...settings,
    });
  }

  private spawn(args: string[], settings?: Record<string, string>) {
    return Bun.spawn([process.execPath, ...args], {
      cwd: this.root,
      env: this.env(settings),
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      // `bun run` starts a second process, and both have to go.
      detached: true,
    });
  }

  /** `bun run setup`, as the README asks for before the first start. */
  async setup(): Promise<string> {
    const run = this.spawn(["run", "setup"]);
    run.stdin.end();
    const [out, error, code] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text(), run.exited]);
    this.print(`$ bun run setup\n${out}`);
    if (code !== 0) throw new Error(`bun run setup ended with ${code}: ${error}`);
    return out;
  }

  /** What setup gave to the firmware. */
  firmwareConfig() {
    const path = join(this.scratch, "firmware/sdkconfig.defaults.local");
    const config = readFileSync(path, "utf8");
    const value = (key: string) => config.match(new RegExp(`^CONFIG_STACKCHAN_MAC_LINK_${key}="(.*)"$`, "m"))?.[1] ?? "";
    return { url: value("URL"), token: value("TOKEN"), mode: statSync(path).mode & 0o777 };
  }

  private follow() {
    this.print(`$ bun run ${this.mode}\n`);
    const read = async (stream: ReadableStream<Uint8Array>) => {
      const decoder = new TextDecoder();
      for await (const chunk of stream) this.print(decoder.decode(chunk, { stream: true }));
    };
    read(this.app.stdout);
    read(this.app.stderr);
    this.app.exited.then((code) => {
      this.exitCode = code;
      this.print(`[exit ${code}]\n`);
    });
  }

  private exited(): false {
    if (this.exitCode !== null) throw new Error(`mac-link ended with ${this.exitCode}:\n${this.terminal}`);
    return false;
  }

  isRunning = () => this.exitCode === null;

  private print(text: string) {
    this.terminal += text;
    appendFileSync(join(this.evidence, "terminal.txt"), text);
  }

  private write(file: string, entry: object) {
    const line = JSON.stringify({ ms: Date.now() - this.began, ...entry });
    if (file === "device.jsonl") this.wire.push(line);
    appendFileSync(join(this.evidence, file), `${line}\n`);
  }

  /** Later expectations look only at what follows. */
  private act() {
    this.mark = { terminal: this.terminal.length, wire: this.wire.length };
  }

  /** Types one line and presses Enter. */
  type(line: string) {
    this.act();
    this.print(`> ${line}\n`);
    this.app.stdin.write(`${line}\n`);
    this.app.stdin.flush();
  }

  /** Opens Mac.Link on a StackChan that was built with the values from setup. */
  async connect(options: { version?: number; token?: string } = {}): Promise<Device> {
    this.act();
    const config = this.firmwareConfig();
    const url = new URL(config.url);
    url.hostname = "127.0.0.1";
    url.port = String(this.port);
    const device = new Device({
      url: url.href,
      token: options.token ?? config.token,
      version: options.version,
      log: (entry) => this.write("device.jsonl", entry),
    });
    const accepted = await device.connect();
    if (accepted || !this.device) this.device = device;
    return device;
  }

  get stackchan(): Device {
    if (!this.device) throw new Error("no StackChan is connected");
    return this.device;
  }

  tap() {
    this.act();
    this.stackchan.tap();
  }

  disconnect() {
    this.act();
    this.stackchan.disconnect();
  }

  /** Waits for its turn, taps the screen and lets the microphone hear the sound. */
  async hear(pcm: Buffer) {
    await this.ready();
    this.stackchan.prepareSound(pcm);
    this.tap();
  }

  /** The same with the wake word instead of the tap. */
  async call(pcm: Buffer) {
    await this.ready();
    this.stackchan.prepareSound(pcm);
    this.act();
    this.stackchan.call();
  }

  private async ready() {
    await until("StackChan to be ready", () => this.exited() || /^status: (「Hi, StackChan」か)?タップ/.test(this.screenText()), 20_000);
  }

  /** What the microphone hears when it goes on without a tap. */
  prepareReply(pcm: Buffer) {
    this.stackchan.prepareSound(pcm);
  }

  /** A voice that says the text: the one of macOS, or the stand-in. */
  async voiceOf(text: string): Promise<Buffer> {
    if (!isMac) {
      const pcm = standInSpeech(text);
      process.env.VERIFY_MEMORY = join(this.scratch, "memory");
      remember(text, pcm);
      return pcm;
    }
    const { createSayVoice } = await import(join(MAC_LINK, "src/voice.ts"));
    return Buffer.from(await createSayVoice({ name: "Kyoko" }).synthesize(text, new AbortController().signal));
  }

  /** Writes down sound that StackChan received. Needs chat on a Mac, which builds the recognizer. */
  async transcribe(pcm: Buffer): Promise<string> {
    if (!isMac) {
      process.env.VERIFY_MEMORY = join(this.scratch, "memory");
      return recognize(pcm);
    }
    const run = Bun.spawn([join(this.root, ".build/transcribe")], { stdin: new Blob([new Uint8Array(pcm)]), stderr: "ignore" });
    return (await new Response(run.stdout).text()).trim();
  }

  prepareAnswer(reply: Reply) {
    if (this.mode === "gemini") this.gemini.prepare(reply);
    else this.claude.prepare(reply);
  }

  get questions() {
    return this.claude.requests;
  }

  /** What Gemini was asked, as sound or text. */
  get spokenQuestions() {
    return this.gemini.questions;
  }

  /** What Gemini was told about itself on the last connection. */
  get instructions() {
    return this.gemini.instructions();
  }

  get readings() {
    return this.gemini.readings;
  }

  screenText(): string {
    const { status, bubble, face, head, sound, volume } = this.stackchan.screen;
    return `status: ${status} | bubble: ${bubble} | face: ${face} | head: ${head} | sound: ${sound} | volume: ${volume ?? "-"}`;
  }

  read(place: Place): string {
    if (place === "screen") return this.screenText();
    return place === "terminal"
      ? this.terminal.slice(this.mark.terminal)
      : this.wire.slice(this.mark.wire).join("\n");
  }

  /** The terminal and the wire since the last action, or the screen as it is now. */
  async expect(place: Place, text: string, timeoutMs?: number): Promise<void> {
    await until(`"${text}" in the ${place}`, () => this.exited() || this.read(place).includes(text), timeoutMs).catch((error: Error) => {
      throw new Error(`${error.message}. It showed: ${this.read(place).slice(-600) || "nothing"}`);
    });
  }

  /** Recordings of voices that were not deleted. */
  leftovers(): string[] {
    return readdirSync(join(this.scratch, "tmp")).filter((name) => name.startsWith("mac-link-"));
  }

  /** Ends mac-link the way the user does, and keeps the evidence. */
  async close(): Promise<number | null> {
    for (const [id, frames] of this.device?.speeches ?? []) writeFileSync(join(this.evidence, `speech-${id}.wav`), wav(Buffer.concat(frames)));
    for (const [id, frames] of this.device?.recordings ?? []) writeFileSync(join(this.evidence, `recording-${id}.wav`), wav(Buffer.concat(frames)));
    if (this.app && this.isRunning()) {
      this.signal("SIGINT");
      await Promise.race([this.app.exited, Bun.sleep(3000)]);
      if (this.isRunning()) this.signal("SIGKILL");
      await this.app.exited;
    }
    this.device?.disconnect();
    this.claude.stop();
    this.gemini.stop();
    rmSync(this.scratch, { recursive: true, force: true });
    return this.exitCode;
  }

  private signal(name: NodeJS.Signals) {
    try {
      process.kill(-this.app.pid, name);
    } catch {
      // It ended in the meantime.
    }
  }
}
