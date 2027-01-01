# mac-link

StackChan の Mac.Link アプリとつながる、Mac 側の小さなサーバーです。Mac から文字を送って StackChan の画面に出し、画面のタップを Mac で受け取ります。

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

StackChan で Mac.Link を開くとつながります。ターミナルに文字を入力して Enter を押すと、StackChan の画面に出ます（100文字まで）。

## つながらないとき

- Mac と StackChan が同じネットワークにいるか確認してください。StackChan が使うのは 2.4GHz の Wi-Fi です。来客用 Wi-Fi などでは、機器どうしの通信が禁止されていることがあります。
- Mac のファイアウォールが有効なときは、Bun への接続を許可してください。

## 通信の仕様

WebSocket のテキストフレームに JSON を1つずつ載せます。接続時に `Authorization: Bearer <トークン>` ヘッダーを確認し、合わなければ 401 を返します。

| 向き | メッセージ | 意味 |
|---|---|---|
| StackChan → Mac | `{"type":"hello","v":1}` | 接続直後の挨拶。`v` は仕様の版 |
| Mac → StackChan | `{"type":"hello","v":1}` | 受け入れ。ここで「接続済み」になる |
| Mac → StackChan | `{"type":"text","id":1,"text":"…"}` | 画面に出す文字 |
| StackChan → Mac | `{"type":"ack","id":1}` | 文字を受け取った |
| StackChan → Mac | `{"type":"tap","count":1}` | 画面がタップされた。`count` はアプリを開いてからの回数 |
| StackChan → Mac | `{"type":"ping"}` | 5秒ごとの生存確認 |
| Mac → StackChan | `{"type":"pong"}` | 生存確認への返事 |

知らない種類や壊れたデータは、どちらの側も無視します。つながる StackChan は1台だけで、新しい接続が来ると古い接続を閉じます。

通信は暗号化していません。自宅など、信頼できるネットワークで使ってください。トークンはビルドした `stack-chan.bin` にも入るので、このファイルは公開しないでください。

## テスト

```bash
bun test
```

```bash
bun run check
```
