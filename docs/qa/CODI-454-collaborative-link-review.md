# CODI-454 核对协作者刚改过的链接

基线 `386dcbe`。隔离双后端 Chrome 双账号编辑同一篇走访资料。林舟在「书店资料」上按 Ctrl+K，将 example.com 的地址从 /first 改为 /draft，保持编辑框打开。夏然将同一处地址改为 /new 并保存。等林舟的正文已经收到 /new，再在旧编辑框按回车。

| 视口 | 改前 | 改后 |
| --- | --- | --- |
| 1280 × 850 | [无提示](assets/codi454/before-link-remote-1280.png) → [回车直接覆盖](assets/codi454/before-link-enter-1280.png) | [回车保留输入](assets/codi454/after-link-enter-1280.png) · [链接已移除](assets/codi454/after-link-clear-1280.png) · [部分清除](assets/codi454/after-link-mixed-1280.png) |
| 320 × 640 | [无提示](assets/codi454/before-link-remote-320.png) → [回车直接覆盖](assets/codi454/before-link-enter-320.png) | [回车保留输入](assets/codi454/after-link-enter-320.png) · [链接已移除](assets/codi454/after-link-clear-320.png) · [部分清除](assets/codi454/after-link-mixed-320.png) |

两档均读取两个浏览器的正文 href，并在夏然端刷新重读。改前这三次都是 /draft。改后三次都是 /new，林舟输入框仍有 /draft。保存按钮和回车都要先核对新地址。点击「已核对，继续编辑」只返回地址框，仍需主动保存。Esc 可回正文。

同伴第二次改动会再次提示。只清除「书店」的格式时，「资料」仍指向 /first，旧窗口提示重新选择。预览中的旧移除入口也会收起。另一段追加文字、仅将锚文本加粗，均不阻塞正常编辑。

生产构建、ESLint、前端 520/520 和双后端 Chrome 专项 7/7 通过。窄屏开启减少动态效果，未增加动画。仅防止覆盖已同步到本页的改动，未模拟双方在收到对方操作之前同时提交，未覆盖实体设备、其他浏览器或读屏器。
