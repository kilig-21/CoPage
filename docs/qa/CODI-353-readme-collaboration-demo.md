# CODI-353 README 双人协作演示复核

README 原图展示旧版欢迎页和另一份会议纪要。当前工作台突出最近文档与资料索引。用同一套「校园阅读节」演示资料重拍工作台、编辑器和历史版本，让读者能对照图片走完 README 的演示步骤。[原工作台](https://github.com/kilig-21/CoPage/blob/42b3b35203fe5cbfa10c65257044329c0d1ab3f8/docs/media/copage-workspace.png) · [原编辑器](https://github.com/kilig-21/CoPage/blob/42b3b35203fe5cbfa10c65257044329c0d1ab3f8/docs/media/copage-editor.png) · [原历史版本](https://github.com/kilig-21/CoPage/blob/42b3b35203fe5cbfa10c65257044329c0d1ab3f8/docs/media/copage-history.png)

在随机命名的隔离 Compose 项目中获取当前前端构建。后端沿用本地验收镜像 `copage-backend:codi316-local`。验收数据库初始无账号，先注册与本地启动脚本同名的两个样例账号，再运行 README 中的 `node scripts/demo-seed.mjs` 命令，后端使用随机回环端口。Chrome 用两个独立会话在 1280×850 和 320×640 下复验，窄屏开启系统减少动态效果。

| 场景 | 实测结果 | 当前画面 |
| --- | --- | --- |
| 工作台与导入 | 导入前两人都看到最近文档空态。首次导入三份，`testA` 看见三份，`testB` 看见两份。在两档分别延迟文档概览请求并模拟 503，可看见加载与失败反馈，用 Enter 重试能读回真实结果。 | [桌面](../media/copage-workspace.png) · [窄屏](assets/codi353/workbench-320.png) |
| 正文搜索和权限 | 从工作台用 Enter 打开搜索并查询「报名」。`testA` 有三篇结果，`testB` 有两篇。活动方案可共同编辑，现场清单对 `testB` 显示只读且正文不可编辑，筹备会议未进入其结果。从编辑器返回时焦点回到活动方案。 | [窄屏搜索](assets/codi353/search-320.png) · [窄屏只读](assets/codi353/readonly-320.png) |
| 双人写作 | 两个账号各输入一句，两边在刷新前看见对方的新增内容。等到保存确认后重跑样例脚本，确认保留原三份，重载后新增正文仍在。 | [桌面](../media/copage-editor.png) · [窄屏](assets/codi353/editor-320.png) |
| 历史预览 | `testA` 用键盘打开历史版本，选择版本 0，看到导入时的正文，未出现后续编辑。在窄屏，返回版本列表按钮完整可见。 | [桌面](../media/copage-history.png) · [窄屏](assets/codi353/history-320.png) |

隔离演示通过 1 项 Chrome 端到端用例，该次验收也通过了前端构建、双实例协作恢复和 30 条编辑确认。两次专用验收的临时容器、网络和数据卷均已清理。当前提交只更新 README、真实截图和验收记录。本轮使用预构建后端镜像，覆盖范围为 Chrome 和隔离环境。

另记一处可独立复验的前端现象。320px 下同伴的光标标签靠右时，标签右沿可到 345px，导致页面额外产生 25px 可横移距离。记录这一现象供单独修复。
