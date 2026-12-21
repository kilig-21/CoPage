# CODI-473 · 核对原创建后，键盘能接着操作

基线 `f2e9e8f`。隔离双后端 Chrome 和合成账号。模拟新建响应 503，再从「待确认的创建」核对。两档分别走两种真实结果。

1. 后端已建成，原文档随后被移入回收站。原先记录消失，焦点落在页面主体，按 Tab 跳过「查看回收站」。现在先读到文档编号与状态，链接有清晰焦点，按 Enter 能进入回收站。没有自动恢复。
2. 没有创建收据。原先核对失败丢失焦点，打开结束等待确认框后按 Tab 会跳出确认框。结束等待后 320 px 文档库的提示上沿在 y=97，低于 114 px 的导航高度。现在核对失败仍停在原按钮，Tab 后可打开确认框。先聚焦「继续保留」，Escape 或 Enter 可安全取消并回焦。Tab 可选「结束等待」。确认后结果上沿在 y=131，再按 Tab 可到文档分类，工作台则到「全部文档」。

| 文档库 | 桌面 1280 × 850 | 窄屏 320 × 640，减少动态效果 |
| --- | --- | --- |
| 已在回收站 | [之前](assets/codi473/before-confirmed-trash-1280.png) → [之后](assets/codi473/after-confirmed-trash-1280.png) | [之前](assets/codi473/before-confirmed-trash-320.png) → [之后](assets/codi473/after-confirmed-trash-320.png) |
| 结束等待 | [之前](assets/codi473/before-confirmed-missing-1280.png) → [之后](assets/codi473/after-confirmed-missing-1280.png) | [之前](assets/codi473/before-confirmed-missing-320.png) → [之后](assets/codi473/after-confirmed-missing-320.png) |

- 两档在工作台和文档库分别核对以上两种结果。另见[窄屏确认框](assets/codi473/after-end-320.png)、[工作台回收站入口](assets/codi473/home-confirmed-trash-320.png)、[工作台结束等待](assets/codi473/home-confirmed-missing-320.png)。
- 暂缓查询请求，连续按两次 Enter 只发出一次核对。改去输入「新的搜索词」后再放行响应，焦点仍在标题筛选框、内容未变。仅在操作仍持有焦点或原按钮消失后回焦，并重新核对当前会话。
- 隔离 Chrome 专项 8/8、前端测试 524/524、生产构建、ESLint 通过。没有新增动效。

未验证实体设备、读屏器、其他浏览器、本地存储损坏及全量端到端。最后一条核对结束后仍会显示原有的待确认面板说明，本轮只处理操作和结果的焦点及可见性。
