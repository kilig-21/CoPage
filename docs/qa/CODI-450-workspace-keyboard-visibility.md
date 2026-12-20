# CODI-450 用 Shift+Tab 找回上一份文档

基线 `82aafc9`。在隔离双后端 Chrome 用合成账号建立 15 篇走访稿，从文档列表最后一篇标题按 Shift+Tab 反向经过标题和更多操作。工作台则从第六篇返回第一篇，再经过全部文档、模板和新建。每一步读取当前焦点矩形与实际导航底缘，统计焦点中心落在吸顶导航下的次数。

| 页面 | 视口 | 改前 | 改后 |
| --- | --- | --- | --- |
| 我的文档 | 1280 × 850 | [4 次](assets/codi450/before-backtab-docs-1280.png) | [0 次](assets/codi450/after-backtab-docs-1280.png) |
| 我的文档 | 320 × 640 | [6 次](assets/codi450/before-backtab-docs-320.png) | [0 次](assets/codi450/after-backtab-docs-320.png) |
| 工作台 | 1280 × 850 | [0 次](assets/codi450/before-backtab-home-1280.png) | [0 次](assets/codi450/after-backtab-home-1280.png) |
| 工作台 | 320 × 640 | [2 次](assets/codi450/before-backtab-home-320.png) | [0 次](assets/codi450/after-backtab-home-320.png) |

窄屏启用减少动态效果。改前第 6 稿标题位于 y=6 至 50，继续编辑位于 y=0 至 105，均完全藏在 115 px 导航内。改后两档所有步骤的焦点上缘都露在导航下方。工作区按实际导航高度为键盘焦点预留滚动空间，保留浏览器原生焦点顺序，不监听滚轮，也不改变编辑器和弹窗的滚动。

生产构建、前端 512/512、ESLint 和双后端 Chrome 专项 14/14 通过，覆盖前进及反向切换、工作台空态与失败重试、分页、菜单、回收站、项目与原条目回焦。未跑浏览器全量，未实测其他浏览器、实体设备和读屏器。
