// What the simulated StackChan takes from the real firmware sources, so that it
// cannot quietly disagree with them.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const REPO = join(import.meta.dir, "../../../..");
const APP = join(REPO, "firmware/main/apps/app_mac_link");

const source = (file: string) => readFileSync(join(APP, file), "utf8");

function constant(file: string, name: string): number {
  const value = source(file).match(new RegExp(`constexpr \\w+ ${name}\\s*=\\s*(\\d+);`))?.[1];
  if (!value) throw new Error(`${name} is gone from ${file}. Update the simulated device.`);
  return Number(value);
}

export const firmware = {
  protocolVersion: constant("mac_link_protocol.h", "ProtocolVersion"),
  maxTextBytes: constant("mac_link_protocol.h", "MaxTextBytes"),
  maxMessageBytes: constant("mac_link_protocol.h", "MaxMessageBytes"),
  maxYaw: constant("mac_link_protocol.h", "MaxYaw"),
  minPitch: constant("mac_link_protocol.h", "MinPitch"),
  maxPitch: constant("mac_link_protocol.h", "MaxPitch"),
  sampleRate: constant("speech_buffer.h", "SpeechSampleRate"),
  windowBytes: constant("speech_buffer.h", "SpeechWindowBytes"),
  pingMs: constant("mac_link_client.cpp", "PingIntervalMs"),
  audioTimeoutMs: constant("mac_link_client.cpp", "AudioTimeoutMs"),
  thinkingTimeoutMs: constant("mac_link_client.cpp", "ThinkingTimeoutMs"),
  micFrameBytes: constant("mac_link_client.cpp", "MicFrameBytes"),
  quietMs: constant("voice_detector.h", "QuietMs"),
  patienceMs: constant("voice_detector.h", "PatienceMs"),
  maxListenMs: constant("voice_detector.h", "MaxMs"),
  minNoise: constant("voice_detector.cpp", "MinNoise"),
  minVoice: constant("voice_detector.cpp", "MinVoice"),
  minVoiceMs: constant("voice_detector.cpp", "MinVoiceMs"),
  emotions: [...source("mac_link_protocol.cpp").matchAll(/\{"(\w+)", Emotion::/g)].map((m) => m[1]!),
};
