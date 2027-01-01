import { SPEECH_SAMPLE_RATE } from "./protocol";
import { pcmFromWav, type Voice } from "./voice";

export const DEFAULT_VOICEVOX_URL = "http://127.0.0.1:50021";

type Character = { name: string; styles: { name: string; id: number }[] };
export type VoicevoxStyle = { name: string; label: string; id: number };

/** VOICEVOX always writes the shortest header. */
const WAV_HEADER_BYTES = 44;

const simplify = (text: string) => text.replace(/[\s（）()・]/g, "").toLowerCase();

/** StackChan starts to play after 0.3 seconds of sound, so the first piece is just enough. */
const PIECE_SECONDS = "0.4";
const STREAMING = "/streaming_synthesis";

/** The samples of a WAV file that is still arriving. */
async function* samplesOf(wav: AsyncIterable<Uint8Array>) {
  let rest: Uint8Array = new Uint8Array();
  let isPastHeader = false;
  for await (const chunk of wav) {
    rest = Buffer.concat([rest, chunk]);
    if (!isPastHeader) {
      if (rest.length < WAV_HEADER_BYTES) continue;
      pcmFromWav(rest); // Throws when it is another format.
      rest = rest.subarray(WAV_HEADER_BYTES);
      isPastHeader = true;
    }
    const whole = rest.length - (rest.length % 2);
    if (whole) yield rest.subarray(0, whole);
    rest = rest.subarray(whole);
  }
}

/** The voices of VOICEVOX, which has to run on this Mac. */
export function createVoicevox(url = DEFAULT_VOICEVOX_URL) {
  /** Engines before 0.26 make the whole sound at once. */
  let canStream = true;

  async function call(path: string, query: Record<string, string>, init: RequestInit = {}) {
    const response = await fetch(`${url}${path}?${new URLSearchParams(query)}`, {
      signal: AbortSignal.timeout(5000),
      ...init,
    });
    if (!response.ok && !(response.status === 404 && path === STREAMING)) throw new Error(`VOICEVOX answered ${response.status}`);
    return response;
  }

  async function speak(id: number, text: string, signal: AbortSignal) {
    const speaker = String(id);
    const limit = AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
    const asked = await call("/audio_query", { text, speaker }, { method: "POST", signal: limit });
    const query = (await asked.json()) as object;
    const init = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...query, outputSamplingRate: SPEECH_SAMPLE_RATE, outputStereo: false }),
      signal: limit,
    };
    if (canStream) {
      const spoken = await call(STREAMING, { speaker, segment_length: PIECE_SECONDS }, init);
      if (spoken.ok) return spoken;
      canStream = false;
    }
    return call("/synthesis", { speaker }, init);
  }

  async function characters(): Promise<Character[]> {
    // The engine leaves out the styles that can only sing.
    return (await (await call("/speakers", {})).json()) as Character[];
  }

  return {
    characters,
    /** Finds "ずんだもん" or "ずんだもん あまあま". The first style is the usual one. */
    async find(wanted: string): Promise<VoicevoxStyle | null> {
      const key = simplify(wanted);
      for (const { name, styles } of await characters()) {
        const style =
          styles.find((each) => simplify(name + each.name) === key) ??
          (simplify(name) === key ? styles[0] : undefined);
        if (style) return { name, label: `${name}（${style.name}）`, id: style.id };
      }
      return null;
    },
    /** Loads the voice, which otherwise delays its first words. */
    async prepare(id: number) {
      await call("/initialize_speaker", { speaker: String(id), skip_reinit: "true" }, {
        method: "POST",
        signal: AbortSignal.timeout(60_000),
      });
    },
    voice: (id: number): Voice => ({
      async synthesize(text, signal) {
        return pcmFromWav(new Uint8Array(await (await speak(id, text, signal)).arrayBuffer()));
      },
      async *stream(text, signal) {
        const { body } = await speak(id, text, signal);
        if (body) yield* samplesOf(body);
      },
    }),
  };
}
