import { recognize } from "./memory";

console.log(recognize(Buffer.from(await Bun.stdin.arrayBuffer())));
