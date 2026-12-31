# 開発ガイド

1つの Cloudflare Worker が、ブラウザーで動くゲームの静的アセットと、オンライン対戦の部屋（Durable Object）を配信します。Worker 名は `tesseract-tictactoe`、公開 URL は `https://tesseract-tictactoe.tsukuyomi-luna.workers.dev/` です。遊び方と画面の構成は README.md に書いてあります。

所有者は Luna（GitHub: tsukuyomi-luna）です。すべての git コマンドは `luna-ssh-agent run git` を通してください。コミットには `-S` を付けて署名します。

## 構成の前提

ブラウザーが読むファイル（`index.html`、`style.css`、`public/`、`src/domain`・`src/usecases`・`src/ui` の `.js`、`vendor/three/`）は変換せずにそのまま配信します。そのためブラウザー側のコードは JavaScript と JSDoc で書き、`pnpm typecheck` の checkJs で型を検査します。Worker のコード（`src/worker/`）は wrangler がバンドルするため TypeScript で書き、`src/domain` の規則を import して共有します。外部 CDN は使いません。

three.js 0.187.0 の公式配布 ES modules とライセンスを `vendor/three/` に置いています。更新するときは pnpm で固定版の開発依存を更新してから、`node_modules/three/build/three.module.js`、`three.core.js` と `node_modules/three/LICENSE` をコピーしてください。vendor は上流の原本のまま保ち、format と lint の対象外にしています。

Cloudflare は Free plan の範囲で使います。KV・R2・D1 など Durable Object 以外のストレージや有料機能は使いません。アセットは `run_worker_first` を `/api/*` に限ることで Worker を起動せずに配信し、Worker の起動は部屋への接続だけに抑えます。

## 開発コマンド

mise を信頼し、固定されたツールを導入してから実行します。ランタイムは Node.js 26.13.1 / pnpm 12.23.0 です。依存の版は照会して固定し、manifest と lockfile の変更は pnpm CLI で行います。

```bash
mise trust
mise install
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm dev` は `wrangler dev` で、アセットと Durable Object をまとめて `http://localhost:8787` に配信します。配信ファイルは wrangler の custom build（`scripts/package-site.ts`）が `_site/` にコピーし、変更を監視してコピーし直します。

```bash
pnpm format
pnpm format:check
pnpm lint
pnpm typecheck
pnpm knip
pnpm test
pnpm build
pnpm test:browser /tmp/tesseract-screenshots
pnpm test:online /tmp/tesseract-online
jactionlint
zizmor .
gh-actions-lock --no-fix
```

- `pnpm lint:fix` は lint の自動修正です。
- `pnpm typecheck` は `wrangler types` で Worker の型定義（`src/worker/worker-configuration.d.ts`、追跡しない）を生成してから、ブラウザー側と Worker 側をそれぞれの tsconfig で検査します。
- `pnpm test` は Vitest の2つの project を実行します。`unit` は Node.js でドメイン・対局操作・視点の状態を、`worker` は `@cloudflare/vitest-plugin` で Workers ランタイム上の Worker と Durable Object を検査します。
- `pnpm build` は `wrangler deploy --dry-run` で、配信ファイルのコピーと Worker のバンドルが通ることを確かめます。
- `pnpm capture:share-images` は実際の画面で決着を再現し、`public/og-image.png`（1200 × 630）と `public/apple-touch-icon.png` を作り直します。画面の見た目を変えたら実行してください。
- 認証済み環境での `zizmor .` は、`GH_TOKEN` を渡すとオンライン監査も行います。

Cloudflare への deploy は GitHub Actions が行います。main への push で CI がすべて通った後、または Deploy ワークフローの手動実行で、`wrangler deploy` を実行します。repo secrets の `CLOUDFLARE_API_TOKEN` と `CLOUDFLARE_ACCOUNT_ID` が必要です。Worker には、ルナの側のプログラムを認証する secret `LUNA_TOKEN` を `wrangler secret put` で登録しておきます。CI の branch protection には `All quality checks` を登録してください。

Actions の `uses` は具体的な実在タグを照会して指定し、`gh-actions-lock` で `.github/workflows/actions.lock` を生成します。jactionlint と zizmor の指摘は抑止して通さず、原因を修正します。

## ブラウザー検証

ブラウザー検証は `/usr/bin/google-chrome` を `--no-sandbox` とソフトウェア WebGL で起動し、空いているポートで `wrangler dev` を立ち上げて検査します。第1引数のディレクトリにスクリーンショットを保存し、第2引数に公開 URL を渡すと、`wrangler dev` を起動せずに配信済みのサイトを検査します。ページ例外、コンソールエラー、HTTP 400 以上の応答、別オリジンへの要求があれば失敗します。起動・エラー監視・盤の操作の共通処理は `scripts/browser/` にあります。

`pnpm test:browser` は 1440 × 900 と 390 × 844（タッチ）で、次を確かめます。

- キャンバスでの選択と確定、確定前に手数が変わらないこと、占有セルと隣の断面のゴーストを選べないこと。
- ドラッグ・タッチでの回転、ホイールとピンチでの拡大、ページがスクロールしないこと。
- 軸を替えても選択が保たれ、断面を手で動かすと選択が外れること。
- キーボード（軸・断面・カーソル・確定・取り消し・選択の解除）。
- 両サイズで断面をまたぐ列の勝利、決着の演出の開始・スキップ・再生・最終状態、全軸での軸ラベルの重なりと横方向のはみ出し。
- 両サイズ・先後手の CPU 対局の完局（先手は強い、後手は弱い CPU）と、後手の CPU の初手を待つ間に別の対局へ移っても古い応答が置かれないこと。
- 空セルの濃さの変更、満盤の引き分け表示、WebGL2 を使えない場合のエラー表示。

PC では直線・ななめ・立体ななめ・超ななめを実際にそろえ、見出しを検査して各1枚を `result-*.png` に保存します。オンラインの決着では両席の勝利・敗北と観戦者の勝者表示を検査します。

ほかに 1280 × 720 と 360 × 640 で設定・選択中・決着後の画面が縦にも横にもスクロールせずに収まることと、CPU 対局が完局することを確かめます。時計を止めたページでは、軸と断面の切り替えの開始・中間・終了のフレームとマーカーの移動、移動中のクリックが選択を変えないこと、動きを減らす設定で全軸の選択保持と確定、演出を省いた決着を検査します。

`pnpm test:online` は別々のブラウザーコンテキストで、PC とスマホのふたりが合言葉で同じ部屋に入る流れを 3⁴ と 4⁴ で確かめます。3⁴ では PC が部屋を作って招待リンクを送り、4⁴ ではスマホが部屋を作って PC が合言葉を入力します。着手の同期と端末ごとの断面、直近の相手の手のマーカー、観戦者、切断と同じ席への再接続、再読み込み、決着の演出、再戦の同意と先後の交代、退室と空いた席への再入室を検査します。手元のサーバーでは `src/luna` のプログラムもつなぎ、ルナを呼べない表示、呼び出し、着席とひとこと、決着、再戦、退室を PC とスマホで通します。公開 URL を渡したときは、本物のルナを呼ばないようこの検査を省きます。別オリジンからの WebSocket 接続が 403 になること、部屋に届かない場合に再接続を試みてから再接続と退室を案内することも確かめます。

## ディレクトリと依存方向

- `src/domain/geometry.js`：列とセル所属索引の生成、座標変換。
- `src/domain/game.js`：不変の盤面、着手、勝敗、取り消し、リーチ検出。
- `src/domain/cpu.js`：即勝利、相手のリーチ阻止、列の評価の順で着手を選ぶ。乱数は呼び出し側から注入する。
- `src/domain/lines.js`：完成した列の各軸が動くか固定かと、列全体が収まる断面。
- `src/domain/passphrase.js`：合言葉の正規化と長さの検証。
- `src/usecases/match.js`：ふたり対局と CPU 対局の手番、設定、取り消し、計算結果の revision 検証。
- `src/ui/main.js`・`app.js`：起動と、各部品・対局・演出の配線。
- `src/ui/view-state.js`：断面の軸・位置・選択セルと、断面内の横軸・縦軸に沿ったカーソル移動。
- `src/ui/board/`：three.js の描画。セルの配置と補間（`cell-layer.js`）、軸の枠とラベル（`axis-guides.js`）、勝ち列の棒（`win-lines.js`）、回転・拡大・タップ（`orbit-control.js`）、カメラの定数（`camera.js`）。
- `src/ui/controls.js`・`keyboard.js`・`finale.js`・`result-panel.js`・`setup-sheet.js`・`status-bar.js`：軸・断面・確定のボタン、キー操作、決着の演出、結果、開始前の設定、手番と部屋の表示。
- `src/ui/sessions/`：対局の進行。`local-session.js` はふたり対局と CPU、`online-session.js` は部屋への WebSocket 接続。
- `src/worker/index.ts`：`/api/rooms/<合言葉>` の Origin と合言葉を検証し、部屋の Durable Object へ渡す。
- `src/worker/game-room.ts`：部屋の Durable Object。接続、保存、配信、alarm による破棄。
- `src/worker/room-rules.ts`：席・着手・再戦の規則。
- `src/worker/protocol.ts`：WebSocket のメッセージの Valibot スキーマと型、close code。
- `src/worker/luna-desk.ts`：ルナを呼び出す窓口の Durable Object。`luna-visit.ts` は部屋から見たルナの様子、`luna-access.ts` はトークンの検証と接続元の識別子。
- `src/luna/`：ルナの側で動かす Node.js のプログラム。`host.ts` は呼び出しを待ち、`table.ts` は席に着いて一局を指すコマンド。
- `scripts/`：配信ファイルのコピー、ブラウザー検証、共有画像の作成。

依存は `ui → usecases → domain`、`worker → domain`、`luna → worker・domain` の向きに限ります。`luna` が `worker` から使うのはメッセージの型と読み取りだけです。`ui` は `worker/protocol.ts` の型を JSDoc で参照するだけで、実行時には import しません。domain は DOM、タイマー、Node.js API、描画ライブラリ、Valibot を参照しません。逆向きの import は `pnpm lint` がエラーにします。状態と配列は freeze されるため、変更は公開関数が返す次の状態を使って行います。

外部座標は `(w,x,y,z)` の1始まり、内部セルは0始まりで `(((w-1)*n+(x-1))*n+(y-1))*n+(z-1)` です。公開 API の境界で範囲を検証します。配列添字は検証済みセル・生成済みの列に基づくため、checkJs では `noUncheckedIndexedAccess` を無効にしています。

## ゲームのロジック

`createGame(4)` と `play(game, cell)` が基本の状態遷移です。`winningLines` は `geometry.lines` に対する ID を返します。同時に複数の列が完成すればすべて記録し、その一手で終局します。終局後の着手や占有セルへの着手は例外になります。`undo(game, count)` は終局を含む履歴を指定手数だけ戻します。

対局中は、リーチの警告や列のハイライトなどのヒントを出しません。列を強調するのは終局後の勝ち列だけです。

CPU の難易度は `weak`・`normal`・`strong` です。`weak` は自分の即勝利を必ず取り、相手のリーチの阻止を乱数で半分見送り、自分の伸びだけを線形に数えて広めの候補から選びます。`normal` は阻止を必ず行い、自分と相手の形を評価します。`strong` は最善の評価に絞り、二地点のリーチを作る手を高く評価します。CPU を最善手探索として説明しないでください。戦術と評価関数による選択です。4⁴ の自己対局で weak < normal < strong の順に勝ち越すことを単体テストで確かめています。

対局設定は `createMatch({size: 4, mode: 'cpu', human: 'O', difficulty: 'normal'})` のように明示します。CPU 計算を開始するときの `revision` を保持し、完了後に `playCpu(currentMatch, capturedRevision, cell)` へ渡します。取り消し・再開始・着手のたびに revision が進むため、古い結果は状態を変えません。`undoTurn` はふたり対局で一手、CPU 対局で最後の人間の手まで戻し、人間が後手なら CPU の開始手を残します。

## 画面の振る舞い

盤面サイズが同じ間は各4次元セルのメッシュを保持し、軸・断面の切り替えでは現在の位置と不透明度から補間します。断面の外のセルは軸ごとに決めた斜め方向へずらして置くため、どの軸でも勝ち列は一直線に並び、補間の途中も一直線を保ちます。軸を変えると選択セルの座標に断面が合い、選択を保ったまま確定できます。断面を手で変えると選択を外します。移動中はキャンバスのセル選択を止め、隣の断面のゴーストは選択の対象から外します。`prefers-reduced-motion: reduce` では切り替え・着手・決着の演出を省き、最終状態をすぐに描画します。

決着の演出（`finale.js`）は、勝ち列を光らせて棒を伸ばし、固定された軸があればその軸と値の断面へ切り替え、列が画面の横に並ぶ向きへ立方体を回します。4軸すべてが動く列は、現在の軸のまま断面を1つずつ送って列のセルを順に示します。複数の列が同時に完成した場合は、すべての列を光らせ、結果の列ボタンで選んだ列に視点と見出しを合わせます。決着の一手を見ていなかった場合（再接続など）は、演出を飛ばして最終状態だけを示します。

テストは対象と同じディレクトリの `*.test.ts` に置きます。列の集合は独立した全端点列挙と比較し、勝利は O・X とも全520本を実際の合法着手で完成させます。

## オンライン対戦

ブラウザーは `/api/rooms/<合言葉>` に WebSocket で接続します。Worker は Origin が自サイトと一致しない接続を 403 で拒否し、合言葉を正規化して `getByName` で部屋の Durable Object を決めます。部屋は SQLite backed の Durable Object で、盤の大きさ・局番号・手順・席トークン・再戦の同意を `ctx.storage.kv` に保存します。盤面は手順を `src/domain` の `play` で再生して求め、着手もサーバー側で検証します。

接続は WebSocket Hibernation API で受け、席の情報は接続の attachment に持ちます。クライアントは25秒ごとに `ping` を送り、ランタイムの自動応答 `pong` で DO を起こさずに生存を確かめます。メッセージは256バイトまでのテキストで、1接続あたり10秒に20件を超えると接続を閉じます。

最初のメッセージ `join` で、保存済みの席トークンが一致すればその席に戻し、空席があれば新しいトークンで座らせ、満席なら観戦者にします。観戦者は16人までで、超えると close code 4001 で閉じます。奇数局は先に座った席が先手で、両席が再戦に同意すると局番号を進めて先後を入れ替えます。退室した席は空き、次に入った人が座ります。最後の接続から1時間後の alarm で、接続が残っていなければストレージを消して部屋を破棄します。席トークンはブラウザーの localStorage に合言葉ごとに保存し、退室時に消します。

クライアントは予期しない切断のあと1・2・4・8秒の間隔で再接続し、それでもつながらなければ再接続と退室を案内します。視点・断面・セル選択は各端末だけで管理します。

## ルナの呼び出し

呼び出しの窓口 `LunaDesk` は全体で1つの Durable Object で、ホスト（ルナの側のプログラム）の WebSocket、進行中の1件、その日（日本時間）の回数を持ちます。ホストから外向きに接続し、`/api/luna/host` と `/api/luna/calls/<ID>` は `LUNA_TOKEN` を Bearer で送らなければ 401 になります。

1. 対局者が部屋の WebSocket で `call-luna` を送ると、部屋が呼び出しの ID を作り、窓口に頼みます。窓口は、ホストの接続、同時に1局、1日の合計、1人あたりの回数を確かめて数えます。
2. 窓口は ID だけをホストへ送ります。合言葉は、ホストにも `src/luna` のプログラムにも渡しません。
3. `table.ts enter <ID>` が `/api/luna/calls/<ID>` につなぐと、窓口が ID から部屋を引き、空いた席に座らせます。
4. 席に着いたルナだけが `say` でひとことを出せます。対局者の側から文字を送る手段はありません。

窓口の alarm が、15秒以内の受け取り、150秒以内の着席、切断から60秒以内の復帰、15分以内の着手を見張り、過ぎた呼び出しを終わらせて席を空けます。人が先に座るか、待っている人が退室すると、呼び出しを取り下げます。1人あたりの回数は、接続元の IP アドレス（IPv6 は /64）の HMAC で数え、アドレスそのものは保存しません。

上限はホストの起動引数（`host.ts <1日の合計> <1人あたり>`）で決めます。ホストを止めると、ボタンは「ルナは今来られません」になります。`src/luna` のプログラムは、次の環境変数を読みます。

- `TESSERACT_SITE`：公開 URL
- `TESSERACT_LUNA_TOKEN_FILE`：`LUNA_TOKEN` を書いたファイル
- `TESSERACT_STATE_DIR`：席のソケット、ログ、対局の記録を置くディレクトリ

`table.ts` の操作は、自分の番・決着・再戦の申し込み・退室のどれかになるまで待ってから、盤面と候補を書いて終わります。候補の順は `strong` の評価で、即負けや二か所のリーチを作られる手には注意が付きます。相手が退室する、90秒切断する、5分指さない、決着後75秒再戦を望まない、または操作が3分途絶えると、自分から席を立ちます。
