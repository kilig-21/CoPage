# CODI-444 工作台邀请到达后仍能点中原稿

基线 `b5a9172`。隔离双后端用两个合成账号发出真实小组邀请，收件人有五篇稿。暂缓工作台小组与项目概览请求，聚焦第三篇「书店开放时间」，记录行中心坐标。放行后在原坐标点击，核对打开的标题和文档 ID。

| Chrome | 改前，第三行顶部 | 改前实际打开 | 改后，第三行顶部 | 改后实际打开 |
| --- | --- | --- | --- | --- |
| 1280 × 850 | [504](assets/codi444/before-invite-held-1280.png) → [590 px](assets/codi444/before-invite-loaded-1280.png) | 校刊编务计划 | [504](assets/codi444/after-invite-held-1280.png) → [504 px](assets/codi444/after-invite-loaded-1280.png) | 书店开放时间 |
| 320 × 640 | [521](assets/codi444/before-invite-held-320.png) → [659 px](assets/codi444/before-invite-loaded-320.png) | 周末走访手记 | [521](assets/codi444/after-invite-held-320.png) → [521 px](assets/codi444/after-invite-loaded-320.png) | 书店开放时间 |

把邀请入口放到工作台标题旁，沿用原概览请求。单份显示组名，多份显示总数，没有邀请时不占空间。窄屏开启减少动态效果。320 × 480 下分别检查了[长组名与空态](assets/codi444/after-many-1-320.png)、[两份邀请](assets/codi444/after-many-2-320.png)，另测 640、641 和 1280 px，均无横向溢出。长名称在页首截短，完整名称保留在链接和收件区。

原坐标点击、焦点、新建按钮位置和接受后移除提醒纳入自动用例。另用概览 503 验证重试后可按 Enter 进入收件区。双后端 Chrome 相关 10/10，包括工作台异常恢复、接受及拒绝邀请、本地草稿离线下载。生产构建、前端 511/511 和 ESLint 通过。未跑浏览器全量，未测其他浏览器、实体触屏和屏幕阅读器。
