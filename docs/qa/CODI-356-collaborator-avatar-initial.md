# CODI-356 在线协作者头像首字符

在线头像按昵称的第一个完整可见字符取缩写，保留原来的拉丁字母大写。普通汉字与缺少昵称时的「协作者」退回沿用原显示规则。浏览器支持 `Intl.Segmenter` 时按字素切分，较旧浏览器至少保留完整 Unicode 码点。[ECMAScript 字素分段规范](https://tc39.es/ecma402/#sec-intl.segmenter.prototype.segment)

## 同一双会话的前后对比

以 `b164e86` 为基线。在隔离双后端用同一个编辑器文档和三种合成昵称，在真实 Chrome 的 1280×850 与 320×640 读取头像中文字。320px 启用减少动效。

| 昵称 | 两档改前 → 改后 | 画面 |
| --- | --- | --- |
| 👩‍💻编辑 | 乱码 → 👩‍💻 | 桌面 [改前](assets/codi356/emoji-before-1280.png) · [改后](assets/codi356/emoji-after-1280.png)，窄屏 [改前](assets/codi356/emoji-before-320.png) · [改后](assets/codi356/emoji-after-320.png) |
| 𠮷田编辑 | 乱码 → 𠮷 | 窄屏 [改前](assets/codi356/ideograph-before-320.png) · [改后](assets/codi356/ideograph-after-320.png) |
| éditeur | E → É | 窄屏 [改前](assets/codi356/accent-before-320.png) · [改后](assets/codi356/accent-after-320.png) |

基线中 `👩‍💻` 与 `𠮷` 的头像各保留了半个 UTF-16 代理对，导致页面绘制替换字符。重音昵称在头像里保留了大写 E，丢掉组合重音。候选的六组观察均保留完整首字符。Enter 展开名单后能看到完整昵称，Escape 关闭并回到原触发点。成员退出后头像随实况更新，两档均无横向溢出。

定向 Chrome、502 项前端测试、ESLint 和前端构建通过。使用既有本地非 root 验收镜像，未专项验证其他浏览器、实体触屏或无 `Intl.Segmenter` 的环境。

将三类昵称保留为一项端到端回归。最终双后端 Chrome 80 项通过，耗时约 7.3 分钟。跨实例协作恢复和 30 条编辑确认通过，三次临时容器、网络和数据卷均已清理。
