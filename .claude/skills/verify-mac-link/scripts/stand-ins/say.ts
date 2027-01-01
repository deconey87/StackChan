// Stands in for `say`: writes a WAV file of beeps that belong to the text.
import { remember } from "./memory";
import { standInSpeech, wav } from "../sound";

const args = process.argv.slice(2);
const option = (name: string) => args[args.indexOf(name) + 1];
if (!args.includes("--file-format=WAVE") || !args.includes("--data-format=LEI16@24000"))
  throw new Error(`unexpected arguments: ${args.join(" ")}`);
const text = (await Bun.stdin.text()).trim();
const pcm = standInSpeech(text);
remember(text, pcm);
await Bun.write(option("-o")!, wav(pcm));
