# 開発ガイド

単一の3Dキューブを描画し、任意の1次元をスライダーで切り替えます。3×3×3×3と4×4×4×4を選べます。座標は常に (w,x,y,z) の順序、キューブには残り3軸の方向と両端を表示します。セル選択後に明示的な確定操作で着手します。直線の強調は終局時だけです。

盤面サイズが同じ間は各4次元セルのメッシュを保持し、軸・スライスの切り替えでは現在の位置と不透明度から補間します。軸を変えると選択セルの座標にスライスが合い、選択を保ったまま確定できます。スライスを手動で変えると選択を解除します。移動中はキャンバスのセル選択を止め、隣のスライスの駒を示すゴーストは選択・着手の対象から外します。`prefers-reduced-motion: reduce` では切り替えと着手のアニメーションを省き、最終状態をすぐに描画します。

three.js 0.187.0 の公式配布 ES modules とライセンスを `vendor/three/` に保持します。更新時は pnpm で固定版の開発依存を更新してから、`node_modules/three/build/three.module.js`、`three.core.js` と `node_modules/three/LICENSE` をコピーしてください。vendor は上流の原本を保持し、format/lint の対象外です。ビルドと外部 CDN は使いません。

所有者は Luna（GitHub: tsukuyomi-luna）です。すべての git コマンドは `luna-ssh-agent run git` を通してください。

## 開発コマンド

mise を信頼し、固定されたツールを導入してから実行します。ランタイムは Node.js 26.13.1 / pnpm 12.23.0 です。依存の版は照会して固定し、manifest と lockfile の変更は pnpm CLI で行います。

```bash
mise trust
mise install
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm dev` は `http://127.0.0.1:4173` を配信します。

```bash
pnpm format
pnpm format:check
pnpm lint
pnpm typecheck
pnpm knip
pnpm test
pnpm package:site
pnpm test:browser /tmp/tesseract-screenshots
jactionlint
zizmor .
gh-actions-lock --no-fix
```

`pnpm lint:fix` は lint の自動修正です。`pnpm package:site` は `_site/` を作り直して配信対象だけをコピーします。変換やバンドルはしません。ブラウザーテストは `/usr/bin/google-chrome` を使い、引数に指定したディレクトリへデスクトップ・モバイルのスクリーンショットを保存します。対象は実際のキャンバス選択・確定、回転、ホイールとタッチピンチ、全スライダー軸、スライスをまたぐ勝利、両サイズ・先後手のCPU完局、外部リクエスト・エラーの不存在、横方向のはみ出しです。軸・スライス切り替えの開始・中間・終了フレームとマーカーの移動、移動中とゴースト上のクリック、動きを減らす設定での全軸の選択保持と確定も検査します。ほかに空セルの不透明度、引き分け表示、WebGL2 を使えない場合のエラー表示を確認します。Chrome は `--no-sandbox` とソフトウェア WebGL を使います。

Actions の `uses` は具体的な実在タグを照会して指定し、`gh-actions-lock` で `.github/workflows/actions.lock` を生成します。jactionlint と zizmor の指摘は抑止して通さず原因を修正します。認証済み環境での `zizmor .` はオンライン監査も行います。CI の branch protection は `All quality checks` を登録してください。

## ディレクトリと依存方向

- `src/domain/geometry.js`：直線とセル所属索引の生成、座標変換。
- `src/domain/game.js`：不変の盤面、着手、勝敗、取り消し、リーチ検出。
- `src/domain/cpu.js`：即勝利、相手のリーチ阻止、直線評価の順で着手を選ぶ。strong は二地点以上のリーチ形成も評価する。乱数は呼び出し側から注入する。
- `src/usecases/match.js`：対人・CPU の手番、設定、対局単位の取り消し、計算結果の revision 検証。
- `scripts/`：Node.js の静的サーバー、配信ファイルのコピー、ブラウザー検証。
- `src/ui/renderer.js`：three.js 描画、軸ラベル、投影座標でのセル選択と回転・拡大。
- `src/ui/controller.js`：DOM と対局の接続、CPU の非同期応答。
- `src/ui/main.js`：起動。
- `index.html` / `style.css`：日本語UIとレスポンシブレイアウト。

`ui → usecases → domain` の依存方向を維持します。domain は DOM、タイマー、Node.js API、描画ライブラリを参照しません。逆向きの import は `pnpm lint` で検査します。状態と配列は freeze されるため、変更は公開関数が返す次の状態を使って行います。

外部座標は `(w,x,y,z)` の1始まり、内部セルは0始まりで `(((w-1)*n+(x-1))*n+(y-1))*n+(z-1)` です。公開 API の境界で範囲を検証します。配列添字は検証済みセル・生成済み直線に基づくため、checkJs では `noUncheckedIndexedAccess` を無効にしています。

## ロジックの接続

`createGame(4)` と `play(game, cell)` が基本の状態遷移です。`winningLines` は `geometry.lines` に対する ID を返します。同時に複数の直線が完成すればすべて記録し、その一手で終局します。終局後の着手や占有セルへの着手は例外になります。`undo(game, count)` は終局を含む履歴を指定手数だけ戻します。

対局設定は `createMatch({size: 4, mode: 'cpu', human: 'O', difficulty: 'strong'})` のように明示します。設定変更は `restart(match, settings)` で盤面ごと再開始します。CPU 計算を開始するときの `revision` を保持し、完了後に `playCpu(currentMatch, capturedRevision, cell)` へ渡します。取り消し・再開始・着手のたびに revision が進むため、古い結果は状態を変えません。コントローラーの CPU タイマーは、キャンセルに加えてこの検証を通します。

`undoTurn` はローカル対局で一手、CPU 対局で最後の人間の手まで戻します。人間後手の場合は CPU の開始手を残します。まだ人間が置いていない場合は盤面を変えず、revision を進めます。取り消し後も CPU 手番なら、呼び出し側は新しい revision で計算を開始します。

テストは同じディレクトリの `*.test.ts` に置きます。直線集合は独立した全端点列挙と比較し、勝利は O・X とも全520本を実際の合法着手で完成させます。CPU を最善手探索として説明しないでください。現状は戦術と評価関数による選択です。

## オンライン対局

`src/usecases/online.js` は双方の着手と再戦同意を検証します。再接続時は各座席の操作履歴を突き合わせ、合法手を再生して盤面を復元します。自分が記録していない自分の操作は相手から追加できません。視点・スライス・セル選択は各端末だけで管理します。

PeerJS はオンライン開始時にだけ読み込みます。固定版の開発依存を pnpm で更新し、`node_modules/peerjs/dist/peerjs.min.js` と `node_modules/peerjs/LICENSE` を `vendor/peerjs/` にコピーします。公開シグナリングを使う実ブラウザー検証はパッケージ作成後に実行します。デスクトップのホストとモバイルのゲストで、両サイズの招待・着手同期、端末ごとの表示軸と直近の相手の着手マーカー、再接続、第三者の参加拒否、勝利、再戦同意と先後交代、退出後の部屋への再接続結果を確認します。勝利時と再戦の初手同期後は、座標一覧を閉じてアニメーションの完了を待ち、両端末の画面を保存します。ホストとゲストではページ例外、コンソールエラー、HTTP 400 以上の応答を監視します。シグナリングを意図的に遮断するケースでは、ページ例外を監視し、再接続案内と退出操作を確認します。第2引数に公開 URL を渡すと配信済みサイトを検査します。

```bash
pnpm test:online /tmp/tesseract-online
pnpm test:online /tmp/tesseract-online https://tsukuyomi-luna.github.io/tesseract-tictactoe/
```
