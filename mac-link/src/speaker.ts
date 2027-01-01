import type { LinkServer, SendResult } from "./server";
import type { Voice } from "./voice";

/** `voiced` is false when only the bubble was sent though a voice was wanted. */
export type SayResult = SendResult & { voiced?: boolean };

type Link = Pick<LinkServer, "canSpeak" | "sendText" | "sendSpeech">;

/** Shows texts in the bubble and speaks them. */
export function createSpeaker(link: Link, voice: Voice, settings: { on: boolean; volume: number }) {
  let current = new AbortController();
  let last: Promise<unknown> = Promise.resolve();

  async function say(text: string, signal: AbortSignal): Promise<SayResult> {
    if (!settings.on || !text.trim() || !link.canSpeak()) return link.sendText(text);
    let sound: Uint8Array | null = null;
    try {
      if (!signal.aborted) sound = await voice.synthesize(text, signal);
    } catch {
      // The bubble still works without the sound.
    }
    const shown = link.sendText(text);
    if (!shown.ok || signal.aborted) return shown;
    return { ...shown, voiced: !!sound?.length && link.sendSpeech(sound, settings.volume).ok };
  }

  return {
    settings,
    /** The sound of a newer text replaces that of an older one. */
    say(text: string): Promise<SayResult> {
      current.abort();
      current = new AbortController();
      const { signal } = current;
      const result = last.then(() => say(text, signal));
      last = result.catch(() => {});
      return result;
    },
    /** Drops a voice that is still being made. */
    cancel: () => current.abort(),
    /** Resolves when every text so far has been sent. */
    settled: () => last,
  };
}

export type Speaker = ReturnType<typeof createSpeaker>;
