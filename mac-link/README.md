# mac-link

StackChan の Mac.Link アプリとつながる、Mac 側の小さなサーバーです。Mac から文字を送って吹き出しに出し、表情と首の向きを変えます。画面のタップは Mac で受け取ります。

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
| `こんにちは` | 吹き出しに出す（100文字まで。長い文字は横に流れ、しばらくすると消える） |
| `/happy` `/angry` `/sad` `/doubt` `/sleepy` `/neutral` | 表情を変える |
| `/look left` `/look right` `/look up` `/look center` | 首を向ける。左右は StackChan から見た向き |
| `/look -10 5` | 首を角度で向ける。左右は-45〜45（マイナスが左）、上下は0〜45の整数 |
| `/stop` | 首をその場で止める |
| `/help` | 命令の一覧を出す |

首の角度は本体側でも同じ範囲に制限し、速さは本体側で固定しています。接続が切れたときと Mac.Link を閉じたときは、首を止めます。

プログラムから使うときは、`src/server.ts` の `startLinkServer` が返す `sendText`、`setFace`、`look`、`stopHead` を呼びます。

## Claude と会話する

ターミナルに文字を入力すると（声は聞き取れません）、Claude が返事を考え、吹き出し、表情、首の動きで答えます。最初に一度だけ、Claude API を使えるようにします。

```bash
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
```

`bun run start` の代わりに、次のコマンドで起動します（2つを同時には動かせません）。

```bash
bun run chat
```

ふつうの文字は Claude への発言になります。`/happy` や `/stop` などの命令もそのまま使え、返事を待っている間もすぐに動きます。

- **料金:** 1回話しかけるごとに Claude API を1回呼び出し、Claude Console の組織に従量課金されます。使ったトークン数は返事の横に出ます。単価は [料金表](https://platform.claude.com/docs/en/about-claude/pricing) を確認してください。StackChan がつながっていないときは呼び出しません。
- **送る内容:** 入力した文字、直近10回分のやり取り、`persona.md` の内容を Anthropic に送ります。タップや接続先の情報は送りません。会話は Mac に保存せず、終了すると忘れます。
- **人格:** `persona.md` を書き換えて起動し直すと、話し方や性格が変わります。
- **モデル:** 環境変数 `MAC_LINK_MODEL` で変えられます。既定のモデルは `src/claude.ts` にあります。

安全のための判定で断られた発言は、API が別のモデルで自動的に答え直すことがあります。

## つながらないとき

- Mac と StackChan が同じネットワークにいるか確認してください。StackChan が使うのは 2.4GHz の Wi-Fi です。来客用 Wi-Fi などでは、機器どうしの通信が禁止されていることがあります。
- Mac のファイアウォールが有効なときは、Bun への接続を許可してください。

## 通信の仕様

WebSocket のテキストフレームに JSON を1つずつ載せます。接続時に `Authorization: Bearer <トークン>` ヘッダーを確認し、合わなければ 401 を返します。

| 向き | メッセージ | 意味 |
|---|---|---|
| StackChan → Mac | `{"type":"hello","v":2}` | 接続直後の挨拶。`v` は仕様の版 |
| Mac → StackChan | `{"type":"hello","v":2}` | 受け入れ。同じ版を返す。ここで「接続済み」になる |
| Mac → StackChan | `{"type":"text","id":1,"text":"…"}` | 吹き出しに出す文字 |
| Mac → StackChan | `{"type":"face","id":2,"emotion":"happy"}` | 表情 |
| Mac → StackChan | `{"type":"head","id":3,"yaw":-30,"pitch":0}` | 首の向き（度） |
| Mac → StackChan | `{"type":"stop","id":4}` | 首を止める |
| StackChan → Mac | `{"type":"ack","id":1}` | 文字や命令を受け取った（動き終わったことは示さない） |
| StackChan → Mac | `{"type":"tap","count":1}` | 画面がタップされた。`count` はアプリを開いてからの回数 |
| StackChan → Mac | `{"type":"ping"}` | 5秒ごとの生存確認 |
| Mac → StackChan | `{"type":"pong"}` | 生存確認への返事 |

版2で `face`、`head`、`stop` を加えました。版1の本体には文字だけを送れます。版2の本体は、版1のサーバーにはつながりません。

知らない種類や壊れたデータは、どちらの側も無視します。つながる StackChan は1台だけで、新しい接続が来ると古い接続を閉じます。

通信は暗号化していません。自宅など、信頼できるネットワークで使ってください。トークンはビルドした `stack-chan.bin` にも入るので、このファイルは公開しないでください。

## テスト

```bash
bun test
```

```bash
bun run check
```
