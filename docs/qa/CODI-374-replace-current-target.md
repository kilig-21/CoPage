# CODI-374 保住「替换当前」的目标

在 `49e57a5` 打开两份独立 Chrome 会话。书店、花市、画室三段都有「待确认」，作者选择第二处花市，展开替换，准备填「已约稿」。

- 同伴先把花市改成「待校对」，作者的高亮直接落到画室，计数由 2 / 3 变成 2 / 2。按「替换当前」会改掉画室。
- 即便同伴没动正文，作者在替换框用中文组合输入也会回到 1 / 3，实际改掉书店。两种误改都同步到同伴，重载仍在。

| 场景 | 1280 × 850 | 320 × 640，减少动态效果 |
| --- | --- | --- |
| 同伴改写花市 | [自动跳到画室](assets/codi374/before-find-change-1280.png) · [等待重选](assets/codi374/after-find-change-1280.png) | [改前](assets/codi374/before-find-change-320.png) · [改后](assets/codi374/after-find-change-320.png) |
| 中文组合输入后 | [回到书店](assets/codi374/before-ime-change-1280.png) · [留在花市](assets/codi374/after-ime-change-1280.png) | [改前](assets/codi374/before-ime-change-320.png) · [改后](assets/codi374/after-ime-change-320.png) |
| 按下替换后核对正文 | [误改书店](assets/codi374/before-ime-result-1280.png) · [仅改花市](assets/codi374/after-ime-result-1280.png) | [改前](assets/codi374/before-ime-result-320.png) · [改后](assets/codi374/after-ime-result-320.png) |

现在随正文变更核对原命中的起止位置。前文插字仍跟随花市。原命中消失时清掉高亮并停用单处替换，保留替换框焦点和输入。主动按「下一处」后才选中画室。没有剩余匹配时显示空态。全部替换未写入时也不会暗中选定第一处。

回归时还发现，从正文选区打开查找，同伴删掉整处文字后按 Esc，旧选区会跨过换行选中「画室」。修复后两档的原生选区均收拢到花市段的偏移 3，输入「新」后仍有三段。用户主动移动过的写作光标优先保留。

隔离双后端、生产构建，Chrome 查找、替换、选区和组合输入回归 7/7，前端测试 510/510，ESLint 通过。另用双账号逐段核对同步和刷新结果。组合输入用 Chrome DevTools 协议驱动，未覆盖实体输入法候选窗、其他浏览器或屏幕阅读器。未改主要动效，未跑浏览器全量。
