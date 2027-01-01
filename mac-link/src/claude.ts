import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { type Brain, HEAD_MOVES, type Thought, type Turn } from "./brain";
import { EMOTIONS, MAX_TEXT_CHARS } from "./protocol";

export const DEFAULT_MODEL = "claude-opus-5-6";

const AnswerSchema = z.object({
  reply: z.string().describe("吹き出しに出す返事"),
  emotion: z.enum(EMOTIONS).describe("返事に合う表情"),
  head: z.enum(HEAD_MOVES).describe("首の動き。none は今の向きのまま"),
});

const RULES = `返事は小さな画面の吹き出しに1行で出ます。
- reply は日本語で、${MAX_TEXT_CHARS}文字以内。ふだんは40文字くらいまで。改行、絵文字、Markdown は使わない。
- emotion は気持ちに合うものを選ぶ。特になければ neutral。
- head はふだん none。考えるときは up、照れたり迷ったりしたら left か right、相手に向き直るときは center。左右は自分から見た向き。`;

const HEARING = `相手の言葉は、音声認識で文字にしたものかもしれません。
- 聞き間違いらしい言葉は、話の流れから読み取る。「スタッフちゃん」など、スタックチャンに似た言葉は自分の名前と考える。
- 意味がわからないときは、短く聞き返す。
- 周りの音は届かないので、聞こえているふりはしない。`;

const SIGN_IN =
  "ターミナルで `ant auth login` を実行してサインインするか、ANTHROPIC_API_KEY を設定してください";

function explain(error: unknown): string {
  if (
    error instanceof Anthropic.CredentialsError ||
    error instanceof Anthropic.AuthenticationError
  )
    return `Claude API の認証ができません。${SIGN_IN}`;
  if (error instanceof Anthropic.PaymentRequiredError)
    return "支払いに問題があります。Claude Console の Billing を確認してください";
  if (error instanceof Anthropic.PermissionDeniedError)
    return "この認証情報では使えません。Claude Console の権限を確認してください";
  if (error instanceof Anthropic.NotFoundError)
    return "指定したモデルが見つかりません。MAC_LINK_MODEL を確認してください";
  if (error instanceof Anthropic.RateLimitError)
    return error.errorCode === "enforced_spend_limit_reached"
      ? "今月の利用上限に達しています。Claude Console で確認してください"
      : "利用が集中しています。少し待ってから話しかけてください";
  // Too little credit is a 400 that only its message tells apart.
  if (error instanceof Anthropic.BadRequestError)
    return `リクエストが受け付けられませんでした（残高不足のこともあります）: ${error.apiMessage ?? "詳細なし"}`;
  if (error instanceof Anthropic.APIConnectionError)
    return "Claude API に接続できません。ネットワークを確認してください";
  if (error instanceof Anthropic.APIError)
    return `Claude API でエラーが起きました（${error.status ?? "不明"}）。少し待ってから話しかけてください`;
  // The SDK raises other errors of its own while renewing a sign-in.
  if (error instanceof Anthropic.AnthropicError)
    return `Claude API の準備に失敗しました。サインインの期限切れかもしれません。${SIGN_IN}`;
  throw error;
}

function parseAnswer(text: string) {
  try {
    return AnswerSchema.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null;
  }
}

export type ClaudeOptions = {
  persona: string;
  model?: string;
  client?: Anthropic;
};

export function createClaudeBrain(options: ClaudeOptions): Brain {
  // Without arguments the SDK finds the sign-in or the key on its own.
  const client = options.client ?? new Anthropic({ timeout: 60_000 });
  const system = `${options.persona.trim()}\n\n${RULES}\n\n${HEARING}`;

  return {
    async think(history: readonly Turn[], user: string): Promise<Thought> {
      let response: Anthropic.Beta.BetaMessage;
      try {
        response = await client.beta.messages.create({
          model: options.model ?? DEFAULT_MODEL,
          max_tokens: 4000,
          system,
          messages: [
            ...history.flatMap((turn): Anthropic.Beta.BetaMessageParam[] => [
              { role: "user", content: turn.user },
              { role: "assistant", content: turn.reply },
            ]),
            { role: "user", content: user },
          ],
          output_config: {
            effort: "low",
            format: betaZodOutputFormat(AnswerSchema),
          },
          // Lets another model answer when a safety check declines the request.
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
        });
      } catch (error) {
        return { ok: false, message: explain(error) };
      }

      const { usage: used } = response;
      const usage = {
        input:
          used.input_tokens +
          (used.cache_creation_input_tokens ?? 0) +
          (used.cache_read_input_tokens ?? 0),
        output: used.output_tokens,
      };
      if (response.stop_reason === "refusal")
        return { ok: false, message: "この話題には答えられないそうです", usage };
      if (response.stop_reason !== "end_turn")
        return {
          ok: false,
          message: `返事を最後まで作れませんでした（${response.stop_reason}）。もう一度話しかけてください`,
          usage,
        };
      const text = response.content.findLast((block) => block.type === "text");
      const answer = text && parseAnswer(text.text);
      if (!answer?.reply.trim())
        return { ok: false, message: "返事の形が正しくありませんでした。もう一度話しかけてください", usage };
      return { ok: true, answer, usage };
    },
  };
}
