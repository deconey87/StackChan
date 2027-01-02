# mac-link

StackChan の Mac.Link アプリとつながる、Mac 側の小さなサーバーです。Mac から文字を送って吹き出しに出し、声で読み上げ、表情と首の向きを変えます。画面のタップは Mac で受け取ります。

## 使い方

[Bun](https://bun.sh) が必要です。

```bash
bun install
```

最初に一度だけ、接続先と共有トークンを設定します。

```bash
bun run setup
```

このコマンドは次の2つのファイルに書き込みます。どちらも Git の管理対象外です。

- `mac-link/.env`: 共有トークン
- `firmware/sdkconfig.defaults.local`: Mac の接続先（`ws://<Macの名前>.local:8765/device`）と共有トークン

設定後にファームウェアをビルドし、StackChan に書き込みます。Mac の IP アドレスが変わっても設定し直す必要はありません。Mac の名前（ローカルホスト名）を変えたときは、もう一度 `bun run setup` とビルド、書き込みをしてください。

サーバーを起動します。

```bash
bun run start
```

StackChan で Mac.Link を開くとつながります。ターミナルに次のどれかを入力して Enter を押します。

| 入力 | 動き |
|---|---|
| `こんにちは` | 吹き出しに出し、声で読み上げる（100文字まで。長い文字は横に流れ、しばらくすると消える） |
| `/happy` `/angry` `/sad` `/doubt` `/sleepy` `/neutral` | 表情を変える |
| `/look left` `/look right` `/look up` `/look center` | 首を向ける。左右は StackChan から見た向き |
| `/look -10 5` | 首を角度で向ける。左右は-45〜45（マイナスが左）、上下は0〜45の整数 |
| `/stop` | 首と声をその場で止める |
| `/voice off` `/voice on` | 声を出さない、出す |
| `/volume 30` | 次からの声の大きさ。0〜100の整数 |
| `/help` | 命令の一覧を出す |

Mac から送る首の角度は本体側でも同じ範囲に制限し、速さは本体側で固定しています。接続が切れたときと Mac.Link を閉じたときは、首を止めます。

プログラムから使うときは、`src/server.ts` の `startLinkServer` が返す `sendText`、`sendSpeech`、`setFace`、`look`、`halt` を呼びます。

## StackChan が自分からする動き

Mac から何も送らなくても、本体だけで次のように動きます。部品は AI.AGENT と同じです。

| きっかけ | 動き |
|---|---|
| 頭をなでる（前後にすべらせる） | 喜んでハートを出し、首も動かす |
| 本体を振る | 目を回す |
| 会話が終わって約5秒 | あたりを見回し、視線や口元も変える |
| そのまま約5分 | 首を水平に戻して眠る。タップする、なでる、振る、Mac から何か送ると起きる |

- 見回すことと眠ることは、声で会話できるとき（`bun run chat` と `bun run gemini`）だけです。`bun run start` では、首は Mac から送った向きのままです。
- 見回すときの首の範囲は、Mac から送れる範囲より少し広くなります。頻度は SETUP の AI.AGENT の設定と共通で、切ることもできます。
- `/stop` を送ると、次に触るか何か送るまで、自分からは首を動かしません。
- 聞いている間は、首の音がマイクに入らないように、なでても反応しません。
- LED は、聞いている間は緑、声を出している間は青に光ります。

## 声

声は macOS の `say` で作ります。無料で、文字を外部に送りません。作った音声は一時ファイルに書き、送る前に消します。声を作れなかったときは、文字だけを送ります。

次の設定を `mac-link/.env` に書くと、起動時に使います。

| 設定 | 意味 | 既定 |
|---|---|---|
| `MAC_LINK_VOICE` | `off` で声を出さない | 出す |
| `MAC_LINK_VOICE_NAME` | 声の名前。`say -v '?'` で一覧を出せる。ない名前を書くと Mac の既定の声になる | `Kyoko` |
| `MAC_LINK_VOICE_RATE` | 読む速さ（1分あたりの語数、50〜500） | 声ごとの標準 |
| `MAC_LINK_VOLUME` | 声の大きさ（0〜100） | `50` |

大きさの100は、本体の SETUP で決めた音量と同じです。それより大きくはならず、本体の設定も書き換えません。

ほかの音声合成を使うときは、`src/voice.ts` の `Voice` を実装して `src/terminal.ts` で差し替えます。

## Claude と会話する

ターミナルに文字を入力するか、StackChan に声で話しかけると、Claude が返事を考え、声と吹き出し、表情、首の動きで答えます。最初に一度だけ、Claude API を使えるようにします。

```bash
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
```

`bun run start` の代わりに、次のコマンドで起動します（2つを同時には動かせません）。

```bash
bun run chat
```

ふつうの文字は Claude への発言になります。`/happy` や `/stop` などの命令もそのまま使え、返事を待っている間もすぐに動きます。

### 声で話しかける

1. StackChan の画面をタップする。上の表示が「タップして話す」から、赤い「聞いています」に変わる
2. 話す。1.2秒ほど黙るか、もう一度タップすると終わる
3. 「考えています」に変わり、しばらくすると返事をする

- マイクは、「聞いています」と出ている間だけ動きます。最長は15秒です。6秒間声がなければ、何も送らずにやめます。
- 返事を読み終わると、タップしなくてももう一度「聞いています」に変わる。続けて話せる（下の「タップなしで続ける」）
- 読み上げている途中でタップすると、読み上げを止めて聞き始めます。考えている間のタップは無視します。
- 聞き取った文字はターミナルに出ます。声が入っていない録音では、Claude を呼び出しません。
- `bun run start` ではマイクを使いません。タップはこれまでどおり通知だけです。

### タップなしで続ける

`bun run chat` と `bun run gemini` では、声での問いかけに答え終わると、StackChan が自分から聞き始めます。最初の1回だけタップすれば、あとは続けて話せます。

- 6秒間声がなければ「タップして話す」に戻り、会話が終わります。すぐに終えたいときは、「聞いています」の間に画面をタップするか、ターミナルに `/stop` と入力します。
- StackChan が話している間は聞きません。返事の途中で割り込むときは、今までどおりタップします。
- 聞き始めるのは、返事の声を最後まで出したときだけです。文字で話しかけたとき、`/voice off` のとき、返事を途中で止めたときは聞きません。
- `bun run chat` で言葉を聞き取れず「もう一度言ってくれる？」と言った後は、もう1回だけ聞きます。`bun run gemini` では、もう一度タップしてください。
- テレビの声などにも答えることがあり、そのたびに利用料がかかります。歯止めとして、タップなしで続くのは20回までです。
- 毎回タップする動きに戻すには、`.env` に `MAC_LINK_FOLLOW_UP=off` と書きます。
- 版5のファームウェアが必要です。古い版では、今までどおり毎回タップします。

声は、macOS 26 以降に入っている音声認識（SpeechTranscriber）で文字にします。Mac の中だけで処理し、声を外部に送らず、ファイルにも残しません。Mac のマイクは使わないので、マイクの許可は要りません。日本語の認識モデルと、Xcode か Command Line Tools が必要です。最初の起動時に `native/transcribe.swift` を `.build/` にビルドします。準備できないときは、その旨を表示し、文字の入力だけで動きます。

ほかの音声認識を使うときは、`src/ears.ts` の `Ears` を実装して `src/chat.ts` で差し替えます。

### 料金と送る内容

- **料金:** 1回話しかけるごとに Claude API を1回呼び出し、Claude Console の組織に従量課金されます。使ったトークン数は返事の横に出ます。単価は [料金表](https://platform.claude.com/docs/en/about-claude/pricing) を確認してください。StackChan がつながっていないときは呼び出しません。
- **送る内容:** 入力した文字と、声から起こした文字、直近10回分のやり取り、`persona.md` の内容を Anthropic に送ります。声そのもの、タップ、接続先の情報は送りません。会話は Mac に保存せず、終了すると忘れます。
- **人格:** `persona.md` を書き換えて起動し直すと、話し方や性格が変わります。
- **モデル:** 環境変数 `MAC_LINK_MODEL` で変えられます。既定のモデルは `src/claude.ts` にあります。

安全のための判定で断られた発言は、API が別のモデルで自動的に答え直すことがあります。

## Gemini と声で会話する

`bun run gemini` では、Gemini Live が StackChan のマイクの声を直接聞き、自分の声で答えます。macOS の音声認識と Kyoko の声、Claude は使いません。タップして話す操作と、タップなしで続ける操作は `bun run chat` と同じです。

[Google AI Studio](https://aistudio.google.com/apikey) で API キーを作り、`mac-link/.env` に書きます。

```bash
GEMINI_API_KEY=...
```

```bash
bun run gemini
```

| 設定 | 意味 | 既定 |
|---|---|---|
| `MAC_LINK_GEMINI_MODEL` | モデル。無料枠のキーで `gemini-live-1` が使えないときは `gemini-4-live` を試す | `gemini-live-1` |
| `MAC_LINK_GEMINI_VOICE` | 声の名前（`Kore`、`Puck` など） | モデルの既定 |

声と話し方は、会話しながら変えられます。変えるとすぐに、その声であいさつします（1回分の利用料がかかります）。

| 入力 | 動き |
|---|---|
| `/voices` | VOICEVOX の声と、Gemini の日本語向けの声をすべて出す |
| `/voice 3` | `/voices` で出た3番の声にする |
| `/voice Puck` | Gemini の別の声にする。Google AI Studio に出る名前でも選べる。[一覧](https://ai.google.dev/gemini-api/docs/speech-generation)にある名前を使える |
| `/style 早口で元気いっぱいに` | Gemini の声の出し方を言葉で指示する |
| `/voice ずんだもん` | Gemini の返事を VOICEVOX に読ませる。`/voice ずんだもん あまあま` のようにスタイルも選べる |

ずんだもんの声のときは、口調も「〜なのだ」になります。ほかの声にすると `persona.md` の口調に戻ります。

VOICEVOX の声を使うには、[VOICEVOX](https://voicevox.hiroshiba.jp/) と、その合成エンジンを Mac に入れて起動しておきます。0.26 からは、エンジンを含まない版もあります。ブラウザで <http://127.0.0.1:50021/docs> が開けば、エンジンは動いています。声を作る時間だけ、返事は遅くなります。待ち時間を短くするため、最初の「、」か「。」まで言葉が届いたら、作りながら話し始めます。声ごとに利用規約があります。

気に入った声は `.env` に書くと、次の起動から使います: `MAC_LINK_GEMINI_VOICE`、`MAC_LINK_GEMINI_STYLE`、`MAC_LINK_VOICEVOX_NAME`（例: `ずんだもん`）。両方の声を書くと、VOICEVOX の声になります。

- **返事の速さ:** 聞き終わってから最初の声が届くまでの秒数を、返事の横に出します。黙ったことを本体が判断するまでの約1.2秒は含みません。VOICEVOX の声では内訳も出します。Gemini の声が届いた時点、読み始める言葉が届いた時点、VOICEVOX の声ができた時点を、どれも聞き終わってからの秒数で並べます。
- **送る内容:** 声が入っている録音、入力した文字、`persona.md` の内容を Google に送ります。無料枠では、Google の製品改善に使われます。声がない録音は送りません。
- **会話の記憶:** 話した内容は Gemini 側で続きとして扱われ、長くなると古いものから忘れます。終了したり、声や話し方を変えたりすると、続きには戻れません。
- **料金:** 毎回、覚えている会話の分も課金されます。単価は [料金表](https://ai.google.dev/gemini-api/docs/pricing) を確認してください。

## つながらないとき

- Mac と StackChan が同じネットワークにいるか確認してください。StackChan が使うのは 2.4GHz の Wi-Fi です。来客用 Wi-Fi などでは、機器どうしの通信が禁止されていることがあります。
- Mac のファイアウォールが有効なときは、Bun への接続を許可してください。

## 通信の仕様

WebSocket のテキストフレームに JSON を1つずつ、バイナリフレームに音声を載せます。接続時に `Authorization: Bearer <トークン>` ヘッダーを確認し、合わなければ 401 を返します。

| 向き | メッセージ | 意味 |
|---|---|---|
| StackChan → Mac | `{"type":"hello","v":5}` | 接続直後の挨拶。`v` は仕様の版 |
| Mac → StackChan | `{"type":"hello","v":5,"listen":true}` | 受け入れ。同じ版を返す。ここで「接続済み」になる。`listen` があれば、タップで録音を始める |
| Mac → StackChan | `{"type":"text","id":1,"text":"…"}` | 吹き出しに出す文字 |
| Mac → StackChan | `{"type":"face","id":2,"emotion":"happy"}` | 表情 |
| Mac → StackChan | `{"type":"head","id":3,"yaw":-30,"pitch":0}` | 首の向き（度） |
| Mac → StackChan | `{"type":"stop","id":4}` | 首と声と録音を止める |
| Mac → StackChan | `{"type":"audio_start","id":5,"volume":50}` | 声の始まり。前の声が残っていれば捨てる |
| Mac → StackChan | バイナリフレーム | 声の中身。1つ1,920バイト（40ミリ秒）まで |
| Mac → StackChan | `{"type":"audio_end","id":5}` | 声の終わり |
| Mac → StackChan | `{"type":"listen","id":6}` | タップなしで録音を始める。録音中と「考えています」の間は何もしない |
| StackChan → Mac | `{"type":"audio","id":5,"played":9600,"state":"playing"}` | 再生したバイト数と状態（`playing`、`finished`、`stopped`、`failed`） |
| StackChan → Mac | `{"type":"ack","id":1}` | 文字や命令を受け取った（動き終わったことは示さない） |
| StackChan → Mac | `{"type":"tap","count":1}` | 画面がタップされた（`listen` がないとき）。`count` はアプリを開いてからの回数 |
| StackChan → Mac | `{"type":"mic_start","id":1}` | 録音の始まり。続けてバイナリフレームで声を送る |
| StackChan → Mac | `{"type":"mic_end","id":1}` | 録音の終わり。本体は次の `text` か `stop` まで（最長90秒）「考えています」と出す |
| StackChan → Mac | `{"type":"mic_cancel","id":1,"reason":"no-voice"}` | 録音をやめた。`reason` は `no-voice`、`stopped`、`failed` |
| StackChan → Mac | `{"type":"ping"}` | 5秒ごとの生存確認 |
| Mac → StackChan | `{"type":"pong"}` | 生存確認への返事 |

声は、どちらの向きも、本体のスピーカーとマイクに合わせた 24kHz、16bit、モノラルの PCM（リトルエンディアン）です。変換も圧縮もしないので、本体の処理が軽く、途中で壊れにくくなります。通信量は約 384kbps です。Mac は、まだ再生していない分が 96,000 バイト（2秒）を超えないように、`played` を見ながら送ります。本体は 0.3 秒分たまってから鳴らし始めます。

版2で `face`、`head`、`stop`、版3で読み上げ、版4で録音、版5で `listen` を加えました。古い版の本体には、その版で使えるものだけを送れます。新しい版の本体は、古い版のサーバーにはつながりません。

知らない種類や壊れたデータは、どちらの側も無視します。つながる StackChan は1台だけで、新しい接続が来ると古い接続を閉じます。

通信は暗号化していません。自宅など、信頼できるネットワークで使ってください。トークンはビルドした `stack-chan.bin` にも入るので、このファイルは公開しないでください。

## テスト

```bash
bun test
```

```bash
bun run check
```

サーバーを実際に起動し、模擬の StackChan をつないで、文字、表情、首、声、会話をまとめて確かめることもできます。リポジトリの一番上で実行します。本体と Claude の利用料は使いません。

```bash
.claude/skills/verify-mac-link/scripts/control.ts run
```

確かめられる内容と記録の場所は、[手順書](../.claude/skills/verify-mac-link/SKILL.md)にあります。
