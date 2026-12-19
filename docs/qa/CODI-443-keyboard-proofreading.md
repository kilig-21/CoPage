# CODI-443 用键盘向上校对长稿

在隔离双后端 Chrome 打开 80 段合成走访稿。将第 40 段放在工具栏下约 70 px 处，点击同一个字位。第一轮按五次 ↑ 后输入 A，第二轮按五次 Shift + ↑。基线 `54e254c` 在两轮中都把第 35 段藏到了吸顶区内。

| 视口和格式工具 | 工具栏下缘 | 输入后插入点顶部 | 反向选文移动端顶部 |
| --- | ---: | --- | --- |
| 1280 × 850 | 160 px | [89](assets/codi443/before-type-1280.png) → [168 px](assets/codi443/after-type-1280.png) | [89](assets/codi443/before-select-1280.png) → [168 px](assets/codi443/after-select-1280.png) |
| 320 × 640，收起 | 146 px | [75](assets/codi443/before-type-320.png) → [154 px](assets/codi443/after-type-320.png) | [75](assets/codi443/before-select-320.png) → [154 px](assets/codi443/after-select-320.png) |
| 320 × 640，展开 | 299 px | [228](assets/codi443/before-type-320-expanded.png) → [307 px](assets/codi443/after-type-320-expanded.png) | [228](assets/codi443/before-select-320-expanded.png) → [307 px](assets/codi443/after-select-320-expanded.png) |

正文按键后，读取原生选区移动端的位置。被挡住时按当前工具栏或查找面板下缘即时调整，保留 8 px 间距。三种布局的反向选文均为 85 个字符。光标和选区两种状态下，用滚轮往下读 420 px 后页面都停在新位置。窄屏开启减少动态效果。

自动用例还检查了打开查找后回正文、选区锚点仍在第 40 段、实际命中正文和插入后删除字符。第一版页面级滚动留白导致点击格式按钮后页面移动过多，已移除并保留原格式测试阈值。

生产构建、前端 511/511、ESLint、双后端 Chrome 相关 14/14 通过，包含格式收展、延迟插图、协作选区、查找替换、分享章节与续读。未跑浏览器全量，未覆盖其他浏览器、实体软键盘、输入法候选窗及屏幕阅读器。
