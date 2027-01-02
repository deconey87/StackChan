// A StackChan without the body. It follows the client task of the firmware:
// mac_link_client.cpp, speech_buffer.cpp, microphone.cpp and voice_detector.cpp
// in firmware/main/apps/app_mac_link.
import { firmware } from "./firmware";
import { quiet } from "./sound";

const BYTES_PER_MS = (firmware.sampleRate * 2) / 1000;
const PREROLL_BYTES = (firmware.sampleRate * 2 * 3) / 10;
const REPORT_BYTES = firmware.windowBytes / 10;
const LOOP_MS = 30;
const CHUNK_MS = 20;

type SoundState = "idle" | "playing" | "finished" | "stopped" | "failed";
type Listen = "off" | "ready" | "listening" | "thinking";

/** What a person in front of StackChan would see and hear. */
export type Screen = {
  status: string;
  bubble: string;
  face: string;
  head: string;
  sound: SoundState;
  volume: number | null;
};

const STATUS: Record<Exclude<Listen, "off"> | "waking", string> = {
  ready: "タップして話す",
  waking: "「Hi, StackChan」かタップ",
  listening: "聞いています",
  thinking: "考えています",
};

/** Port of VoiceDetector::add for chunks of 20 ms. */
class VoiceDetector {
  private noise = 0;
  private total = 0;
  private quiet = 0;
  private voice = 0;
  heard = false;

  add(chunk: Buffer): "listening" | "ended" | "no-voice" {
    const count = chunk.length / 2;
    let sum = 0;
    let square = 0;
    for (let i = 0; i < count; i++) {
      const sample = chunk.readInt16LE(i * 2);
      sum += sample;
      square += sample * sample;
    }
    const rms = Math.sqrt(Math.max(square / count - (sum / count) ** 2, 0));
    this.noise =
      this.total === 0 || rms < this.noise ? Math.max(rms, firmware.minNoise) : this.noise * 1.001;
    this.total += CHUNK_MS;
    if (rms > Math.max(this.noise * 2.5, firmware.minVoice)) {
      this.quiet = 0;
      this.voice += CHUNK_MS;
      this.heard ||= this.voice >= firmware.minVoiceMs;
    } else {
      this.quiet += CHUNK_MS;
      this.voice -= Math.min(this.voice, CHUNK_MS / 2);
    }
    if (this.heard && (this.quiet >= firmware.quietMs || this.total >= firmware.maxListenMs))
      return "ended";
    return !this.heard && this.total >= firmware.patienceMs ? "no-voice" : "listening";
  }
}

export type DeviceOptions = {
  url: string;
  token: string;
  /** Pretends to be older firmware. */
  version?: number;
  /** Every message in both directions, and every change of the screen. */
  log?: (entry: object) => void;
};

export class Device {
  private ws: WebSocket | null = null;
  private timer: Timer | null = null;
  private listen: Listen = "off";
  /** Whether the wake word starts a recording too. */
  private wakes = false;
  taps = 0;
  private lastPing = 0;
  private lastScreen = "";

  private speech = { id: 0, state: "idle" as SoundState, played: 0, waiting: 0, ended: false };
  private reported = { id: 0, state: "idle" as SoundState, played: 0 };
  private flowing = false;
  private playedAt = 0;
  private lastAudio = 0;

  private micId = 0;
  private mic: { input: Buffer; at: number; started: number; detector: VoiceDetector; finish: boolean; cancel: boolean; announced: boolean; isFollowUp: boolean } | null = null;
  private thinkingSince = 0;
  private nextSound: Buffer = Buffer.alloc(0);

  readonly screen: Screen = { status: "Connecting to Mac...", bubble: "", face: "neutral", head: "0,0", sound: "idle", volume: null };
  /** What the real firmware would have thrown away. Empty in a healthy run. */
  readonly rejected: string[] = [];
  /** All sound that arrived, by the id of the speech. */
  readonly speeches = new Map<number, Buffer[]>();
  readonly recordings = new Map<number, Buffer[]>();
  /** The most sound that ever waited in the buffer. */
  mostWaiting = 0;
  closeCode: number | null = null;

  constructor(private readonly options: DeviceOptions) {}

  private get version() {
    return this.options.version ?? firmware.protocolVersion;
  }

  /** Opens the link and says hello. Resolves to false when the Mac refuses. */
  connect(): Promise<boolean> {
    return new Promise((resolve) => {
      const ws = new WebSocket(this.options.url, {
        headers: { Authorization: `Bearer ${this.options.token}` },
      } as never);
      ws.binaryType = "arraybuffer";
      this.ws = ws;
      ws.onopen = () => {
        this.lastPing = this.lastAudio = Date.now();
        this.send({ type: "hello", v: this.version });
        this.timer = setInterval(() => this.loop(), LOOP_MS);
      };
      ws.onmessage = ({ data }) => {
        if (typeof data !== "string") return this.receiveSound(Buffer.from(data as ArrayBuffer));
        this.options.log?.({ from: "mac", raw: data });
        if (this.receive(data) === "hello") resolve(true);
      };
      ws.onerror = () => {};
      ws.onclose = ({ code }) => {
        this.closeCode = code;
        this.end();
        resolve(false);
      };
    });
  }

  disconnect() {
    this.ws?.close();
  }

  /** Cuts the connection without a goodbye, as a power loss does. */
  cut() {
    this.ws?.terminate();
  }

  private end() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.mic = null;
    this.listen = "off";
    if (this.speech.state === "playing") this.speech.state = "stopped";
    this.screen.status = "Disconnected, retrying...";
    this.show();
  }

  /** What the microphone hears the next time it is on. Quiet follows it. */
  prepareSound(pcm: Buffer) {
    this.nextSound = pcm;
  }

  tap() {
    this.taps++;
    this.options.log?.({ action: "tap" });
    if (this.listen === "off") return this.send({ type: "tap", count: this.taps });
    if (this.mic) this.mic.finish ||= this.mic.announced;
    else this.startListening(false);
  }

  /**
   * Somebody says the wake word. Recognizing it is up to the robot. This is only
   * what follows, and when the microphone waits for it at all.
   */
  call() {
    this.options.log?.({ action: "call" });
    if (this.wakes && this.speech.state !== "playing") this.startListening(false);
  }

  private startListening(isFollowUp: boolean) {
    if (this.mic || this.listen !== "ready") return;
    this.stopSound("stopped");
    this.report();
    this.mic = { input: this.nextSound, at: 0, started: Date.now(), detector: new VoiceDetector(), finish: false, cancel: false, announced: false, isFollowUp };
    this.nextSound = Buffer.alloc(0);
    this.micId++;
  }

  private send(message: object) {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    const raw = JSON.stringify(message);
    this.options.log?.({ from: "stackchan", raw });
    this.ws.send(raw);
  }

  private show() {
    const { screen } = this;
    if (this.timer)
      screen.status = this.listen === "off" ? "Connected" : STATUS[this.listen === "ready" && this.wakes ? "waking" : this.listen];
    screen.sound = this.speech.state;
    const now = JSON.stringify(screen);
    if (now === this.lastScreen) return;
    this.lastScreen = now;
    this.options.log?.({ screen: { ...screen } });
  }

  private reject(raw: string) {
    this.rejected.push(raw);
    this.options.log?.({ rejected: raw });
  }

  /** Port of parse_message and State::apply. */
  private receive(raw: string): string | null {
    let m: Record<string, any> = {};
    try {
      m = JSON.parse(raw);
    } catch {}
    const isInt = (value: unknown) => Number.isInteger(value);
    const isId = isInt(m.id) && m.id >= 0;
    const fits = Buffer.byteLength(raw) <= firmware.maxMessageBytes;
    const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);

    if (!fits) this.reject(raw);
    else if (m.type === "hello" && m.v === this.version) {
      this.listen = m.listen === true ? "ready" : "off";
      // Version 5 from before the wake word is not simulated.
      this.wakes = this.version >= 5 && m.listen === true && m.wake !== false;
    } else if (m.type === "pong") return m.type;
    else if (m.type === "text" && isId && m.text && Buffer.byteLength(m.text) <= firmware.maxTextBytes) {
      this.screen.bubble = m.text;
      if (this.listen === "thinking") this.listen = "ready";
      this.send({ type: "ack", id: m.id });
    } else if (m.type === "face" && isId && firmware.emotions.includes(m.emotion)) {
      this.screen.face = m.emotion;
      this.send({ type: "ack", id: m.id });
    } else if (m.type === "head" && isId && isInt(m.yaw) && isInt(m.pitch)) {
      const yaw = clamp(m.yaw, -firmware.maxYaw, firmware.maxYaw);
      const pitch = clamp(m.pitch, firmware.minPitch, firmware.maxPitch);
      // The firmware would limit it, but the Mac promises not to ask.
      if (yaw !== m.yaw || pitch !== m.pitch) this.reject(raw);
      this.screen.head = `${yaw},${pitch}`;
      this.send({ type: "ack", id: m.id });
    } else if (m.type === "stop" && isId) {
      this.stopSound("stopped");
      if (this.mic) this.mic.cancel = true;
      if (this.listen === "thinking") this.listen = "ready";
      this.send({ type: "ack", id: m.id });
    } else if (m.type === "audio_start" && isId && isInt(m.volume)) {
      this.speech = { id: m.id, state: "playing", played: 0, waiting: 0, ended: false };
      this.flowing = false;
      this.screen.volume = clamp(m.volume, 0, 100);
      this.speeches.set(m.id, []);
      this.lastAudio = Date.now();
    } else if (m.type === "listen" && isId && this.version >= 5) {
      this.startListening(true);
      this.send({ type: "ack", id: m.id });
    } else if (m.type === "audio_end" && isId) {
      if (m.id === this.speech.id) this.speech.ended = true;
    } else this.reject(raw);
    this.show();
    return m.type ?? null;
  }

  private receiveSound(frame: Buffer) {
    this.lastAudio = Date.now();
    const { speech } = this;
    if (speech.state !== "playing") return;
    if (speech.ended || !frame.length || frame.length % 2 || speech.waiting + frame.length > firmware.windowBytes) {
      this.reject(`sound of ${frame.length} bytes`);
      speech.state = "failed";
      return;
    }
    speech.waiting += frame.length;
    this.mostWaiting = Math.max(this.mostWaiting, speech.waiting);
    this.speeches.get(speech.id)?.push(frame);
  }

  private stopSound(state: SoundState) {
    if (this.speech.state === "playing") this.speech.state = state;
  }

  private play(now: number) {
    const { speech } = this;
    if (speech.state !== "playing") return;
    if (!speech.waiting) {
      this.flowing = false;
      if (speech.ended) speech.state = "finished";
      return;
    }
    if (!this.flowing) {
      if (!speech.ended && speech.waiting < PREROLL_BYTES) return;
      this.flowing = true;
      this.playedAt = now;
    }
    const bytes = Math.min(Math.floor(now - this.playedAt) * BYTES_PER_MS, speech.waiting);
    this.playedAt = now;
    speech.waiting -= bytes;
    speech.played += bytes;
  }

  private report() {
    const { id, state, played } = this.speech;
    const last = this.reported;
    if (id === last.id && state === last.state && played - last.played < REPORT_BYTES) return;
    if (played !== last.played) this.lastAudio = Date.now();
    this.reported = { id, state, played };
    this.send({ type: "audio", id, played, state: state === "idle" ? "playing" : state });
  }

  private record(now: number) {
    const { mic } = this;
    if (!mic) return;
    if (!mic.announced) {
      mic.announced = true;
      mic.started = now;
      this.listen = "listening";
      this.recordings.set(this.micId, []);
      this.send({ type: "mic_start", id: this.micId });
    }
    const chunkBytes = CHUNK_MS * BYTES_PER_MS;
    const chunks: Buffer[] = [];
    let result: "listening" | "ended" | "no-voice" = "listening";
    while (result === "listening" && mic.at * CHUNK_MS < now - mic.started) {
      const heard = mic.input.subarray(mic.at * chunkBytes, (mic.at + 1) * chunkBytes);
      const rest = (chunkBytes - heard.length) / 2 / (firmware.sampleRate / 1000);
      const chunk = rest ? Buffer.concat([heard, quiet(rest)]) : heard;
      mic.at++;
      chunks.push(chunk);
      result = mic.detector.add(chunk);
    }
    const sound = Buffer.concat(chunks);
    for (let at = 0; at < sound.length; at += firmware.micFrameBytes) {
      const frame = sound.subarray(at, at + firmware.micFrameBytes);
      this.recordings.get(this.micId)?.push(frame);
      this.ws?.send(frame);
    }
    if (result === "listening" && !mic.finish && !mic.cancel) return;
    this.mic = null;
    const isDeclined = mic.isFollowUp && !mic.detector.heard;
    if (!mic.cancel && result !== "no-voice" && !isDeclined) {
      this.listen = "thinking";
      this.thinkingSince = now;
      this.send({ type: "mic_end", id: this.micId });
      return;
    }
    this.listen = "ready";
    this.send({ type: "mic_cancel", id: this.micId, reason: mic.cancel ? "stopped" : "no-voice" });
  }

  private loop() {
    const now = Date.now();
    this.record(now);
    this.play(now);
    this.report();
    if (this.listen === "thinking" && now - this.thinkingSince >= firmware.thinkingTimeoutMs)
      this.listen = "ready";
    if (now - this.lastAudio >= firmware.audioTimeoutMs) this.stopSound("failed");
    if (now - this.lastPing >= firmware.pingMs) {
      this.lastPing = now;
      this.send({ type: "ping" });
    }
    this.show();
  }
}
