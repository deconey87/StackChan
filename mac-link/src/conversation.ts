import { type Brain, poseOf, type Turn, type Usage } from "./brain";
import { MAX_TEXT_CHARS } from "./protocol";
import type { LinkServer, SendError } from "./server";
import type { SayResult, Speaker } from "./speaker";

/** Older exchanges are forgotten, which also limits the cost of each call. */
const MAX_TURNS = 10;

export type Outcome =
  | { type: "answered"; reply: string; usage: Usage; undelivered?: SendError; voiced?: boolean; speech?: number }
  | { type: "failed"; message: string; usage?: Usage }
  | { type: "not-connected" };

/** Fits a reply into the one-line speech bubble. */
export function fitReply(reply: string): string {
  const chars = [...reply.replace(/\s+/g, " ").trim()];
  return chars.length <= MAX_TEXT_CHARS
    ? chars.join("")
    : `${chars.slice(0, MAX_TEXT_CHARS - 1).join("")}…`;
}

type Link = Pick<LinkServer, "isConnected" | "setFace" | "look">;

export function createConversation(brain: Brain, link: Link, say: Speaker["say"]) {
  const history: Turn[] = [];
  let last: Promise<unknown> = Promise.resolve();

  async function answer(user: string): Promise<Outcome> {
    // Nobody would see the reply, so do not pay for one.
    if (!link.isConnected()) return { type: "not-connected" };
    const thought = await brain.think(history, user);
    if (!thought.ok)
      return { type: "failed", message: thought.message, usage: thought.usage };

    const reply = fitReply(thought.answer.reply);
    history.push({ user, reply });
    if (history.length > MAX_TURNS) history.shift();

    const pose = poseOf(thought.answer.head);
    const moves = [
      link.setFace(thought.answer.emotion),
      ...(pose ? [link.look(pose)] : []),
    ];
    const said = await say(reply);
    const results: SayResult[] = [...moves, said];
    const failed = results.find((result) => !result.ok);
    return {
      type: "answered",
      reply,
      usage: thought.usage,
      undelivered: failed && !failed.ok ? failed.reason : undefined,
      voiced: said.voiced,
      speech: said.speech,
    };
  }

  return {
    /** Answers one at a time, in the order of the calls. */
    say(user: string): Promise<Outcome> {
      const outcome = last.then(() => answer(user));
      last = outcome.catch(() => {});
      return outcome;
    },
    /** Resolves when everything said so far is answered. */
    settled: () => last,
  };
}
