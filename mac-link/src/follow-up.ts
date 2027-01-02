import type { LinkEvent, LinkServer } from "./server";

/** A television would otherwise keep a conversation going, and each answer costs money. */
export const MAX_FOLLOW_UPS = 20;

type Spoken = { speech?: number };

/** Lets StackChan listen again after it has answered a voice, without a tap. */
export function createFollowUp(link: Pick<LinkServer, "listen">, isOn = true) {
  /** The speech after which it listens. */
  let awaited: number | undefined;
  /** From a question by voice until something else comes up. */
  let isTalking = false;
  let left = MAX_FOLLOW_UPS;
  let isInvited = false;
  let hasAskedAgain = false;

  return {
    answered({ speech }: Spoken) {
      awaited = isTalking ? speech : undefined;
      hasAskedAgain = false;
    },
    /** Nothing was understood. Noise may be the reason, so it listens only once more. */
    askedAgain({ speech }: Spoken) {
      awaited = isTalking && !hasAskedAgain ? speech : undefined;
      hasAskedAgain = true;
    },
    /** The user has typed something, so the microphone stays off until the next tap. */
    pause() {
      isTalking = false;
      awaited = undefined;
    },
    onEvent(event: LinkEvent) {
      if (event.type === "listening") {
        if (!isInvited) {
          left = MAX_FOLLOW_UPS;
          hasAskedAgain = false;
        }
        isInvited = false;
        isTalking = true;
      } else if (event.type === "speech" && event.state === "finished" && event.id === awaited) {
        if (!isOn || left === 0) return;
        left--;
        isInvited = link.listen().ok;
      }
    },
  };
}
