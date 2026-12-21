# CODI-468 · 正文可写时单独重试标题

基线 `7883c8b`。隔离双后端 Chrome，合成稿《河岸书店走访》。正文正常同步，首次标题元数据 GET 返回 503，暂缓后续响应并连续按两次 Enter。两档都从两次 GET 减到一次。等待时显示进度，按钮保留焦点。原本成功后焦点在 BODY，现在回到标题按钮。

| Chrome | 改前等待中 | 改后失败 | 改后等待中 | 成功回焦 |
| --- | --- | --- | --- | --- |
| 1280 × 850 | [无进度](assets/codi468/before-title-retry-1280.png) | [重试](assets/codi468/after-title-error-1280.png) | [更新中](assets/codi468/after-title-retry-1280.png) | [标题](assets/codi468/after-title-success-1280.png) |
| 320 × 640，减少动态效果 | [提示逐字竖排](assets/codi468/before-title-retry-320.png) | [重试](assets/codi468/after-title-error-320.png) | [更新中](assets/codi468/after-title-retry-320.png) | [标题](assets/codi468/after-title-success-320.png) |

窄屏原提示文本的计算宽度为 0，整块提示高 248 px。现在复用顶部状态区，提示和按钮在一行内高 44 px。打开 54 段长稿，停在第 39 段并在另一端改名，模拟刷新标题失败。

| 视口 | 改前按钮顶边 | 改后按钮顶边 | 第 39 段顶边 |
| --- | --- | --- | --- |
| 1280 | [−864 px](assets/codi468/before-title-deep-1280.png) | [83 px](assets/codi468/after-title-deep-1280.png) | 410 px，位置保持 |
| 320 | [−2130 px](assets/codi468/before-title-deep-320.png) | [103 px](assets/codi468/after-title-deep-320.png) | 292 px，位置保持 |

- 鼠标重试不夺走正文焦点。键盘再次遇 503 时可直接按 Enter。等待期间继续写作并保存，刷新后读回原句。若已回工作台则不改变文档行焦点。
- 两账号跨实例实测，暂缓旧标题回复，另一账号在第二实例改名，真实协作通知触发最新读取。先放旧或先放新都保留新标题。窄屏只读账号主动移到「文档内查找」后仍停在那里。错误编号的标题回复不覆盖当前标题。
- 生产构建、ESLint、前端 522/522 和 Chrome 专项 9/9 通过，覆盖命名、改名冲突、键盘校对、图片及正文重试。115/115 全量对应前一提交，本次未重跑全量，未测实体手机、读屏器和其他浏览器。未增加动效。
