import { expect, test } from "bun:test";
import { createFollowUp, MAX_FOLLOW_UPS } from "../src/follow-up";

function start(isOn?: boolean) {
  let listens = 0;
  const followUp = createFollowUp({ listen: () => ({ ok: true, id: ++listens }) }, isOn);
  return {
    followUp,
    listens: () => listens,
    record: () => followUp.onEvent({ type: "listening" }),
    finish: (id: number) => followUp.onEvent({ type: "speech", id, state: "finished" }),
  };
}

test("it listens when the answer has been heard to its end", () => {
  const { followUp, listens, record, finish } = start();
  record();
  followUp.answered({ speech: 5 });
  finish(4);
  expect(listens()).toBe(0);
  finish(5);
  expect(listens()).toBe(1);

  record();
  followUp.answered({ speech: 6 });
  followUp.onEvent({ type: "speech", id: 6, state: "stopped" });
  followUp.answered({});
  finish(7);
  expect(listens()).toBe(1);
});

test("a typed line keeps it quiet until the next question by voice", () => {
  const { followUp, listens, record, finish } = start();
  record();
  followUp.answered({ speech: 1 });
  followUp.pause();
  finish(1);
  followUp.answered({ speech: 2 });
  finish(2);
  expect(listens()).toBe(0);
  record();
  followUp.answered({ speech: 3 });
  finish(3);
  expect(listens()).toBe(1);
});

test("noise is asked about twice and then left alone until something is understood", () => {
  const { followUp, listens, record, finish } = start();
  const noise = (speech: number) => {
    record();
    followUp.askedAgain({ speech });
    finish(speech);
  };
  noise(1);
  noise(2);
  expect(listens()).toBe(1);
  // After a tap
  noise(3);
  expect(listens()).toBe(2);
  record();
  followUp.answered({ speech: 4 });
  finish(4);
  noise(5);
  expect(listens()).toBe(4);
});

test("a conversation without taps ends at some point, and a tap begins a new one", () => {
  const { followUp, listens, record, finish } = start();
  const talk = () => {
    for (let id = 0; id <= MAX_FOLLOW_UPS; id++) {
      record();
      followUp.answered({ speech: id });
      finish(id);
    }
  };
  talk();
  expect(listens()).toBe(MAX_FOLLOW_UPS);
  talk();
  expect(listens()).toBe(2 * MAX_FOLLOW_UPS);
});

test("it can be switched off", () => {
  const { followUp, listens, record, finish } = start(false);
  record();
  followUp.answered({ speech: 1 });
  finish(1);
  expect(listens()).toBe(0);
});
