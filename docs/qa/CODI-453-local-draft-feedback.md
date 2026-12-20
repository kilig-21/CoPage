# CODI-453 长草稿清单里的操作反馈

基线 `a317e57`。在隔离双后端 Chrome 中用两个标签为同一篇书店访谈分别留下本地草稿，再用合成记录扩充到六条。滚到最后一条，按 Enter 下载富文本副本。模拟另一个标签移除了这条草稿，再按 Enter 继续处理。改前两次提示都在清单顶部，按钮仍在原位，看不到操作结果。

| 视口 | 改前 | 改后 | 消息文字的 y 范围 |
| --- | --- | --- | --- |
| 1280 × 850 | [下载](assets/codi453/before-drawer-download-1280.png) · [缺失](assets/codi453/before-drawer-gone-1280.png) | [下载](assets/codi453/after-drawer-download-1280.png) · [缺失](assets/codi453/after-drawer-gone-1280.png) | −310 至 −287 → 697 至 720 px |
| 320 × 640 | [下载](assets/codi453/before-drawer-download-320.png) · [缺失](assets/codi453/before-drawer-gone-320.png) | [下载](assets/codi453/after-drawer-download-320.png) · [缺失](assets/codi453/after-drawer-gone-320.png) | −1311 至 −1265 → 505 至 551 px |

清单只在当前操作的记录下方展示结果。按钮和提示一起保持可见，焦点留在原按钮。模拟下载链接第一次抛错，[桌面](assets/codi453/after-drawer-fail-1280.png)和[窄屏](assets/codi453/after-drawer-fail-320.png)均显示重试提示，再次回车后读回副本「街角书店采访提纲」。切换记录和刷新清单都会清除旧反馈。离线时继续入口说明可先保存副本，恢复联网后仍可继续处理。账号或整份清单读取失败保留全局提示。

窄屏开启减少动态效果，未新增动效。生产构建、ESLint、前端 519/519、双后端 Chrome 草稿专项 6/6 通过。未测试浏览器下载管理器中手动取消、磁盘写满、其他浏览器、实体设备及读屏器。
