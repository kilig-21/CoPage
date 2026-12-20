# CODI-451 写作时原地重试插图

基线 `dbc22e9`。隔离双后端与 Chrome 合成账号，通过导入在两段正文引用同一张 64 × 64 校样。首次图片请求返回 503，网络恢复后输入「已核对文字」并等到所有修改已保存。改前两处仍为空白，图片请求总计一次，只能刷新页面恢复。

| 视口 | 改前 | 失败位置与入口 | 请求等待中 | 原地恢复 |
| --- | --- | --- | --- | --- |
| 1280 × 850 | [空白](assets/codi451/before-image-error-1280.png) | [提示](assets/codi451/after-image-error-1280.png) | [键盘焦点](assets/codi451/after-image-loading-1280.png) | [两处插图](assets/codi451/after-image-retry-1280.png) |
| 320 × 640 | [空白](assets/codi451/before-image-error-320.png) | [提示](assets/codi451/after-image-error-320.png) | [键盘焦点](assets/codi451/after-image-loading-320.png) | [两处插图](assets/codi451/after-image-retry-320.png) |

两档实测手动重试只增加一次 GET，两处 naturalWidth 均从 0 恢复到 64。前后读取服务端文档，content 一致，revision 均为 1。等待期间主动把焦点移到更多文档操作，成功后仍留在该入口。窄屏启用减少动态效果，未增加动效。

另测首次 503、第一次重试返回 HTTP 200 但 PNG 仅有前 12 字节、第二次重试成功。等待时连续回车不会多发请求，解码失败后能再试。桌面回车成功回到正文原选区，窄屏点击不丢选区。两档共用相同断言，每档三次 GET，保留「校对记录」，刷新后正文和图片可读。

生产构建、ESLint、前端 515/515、隔离 Chrome 专项 9/9 通过。单测另覆盖多路径部分失败、成功图不重读、移除最后引用和卸载时中止请求。浏览器回归覆盖插入、剪贴、说明编辑与打印预览。未跑本轮浏览器全量，未覆盖外链图片、其他浏览器、实体设备及读屏器。
