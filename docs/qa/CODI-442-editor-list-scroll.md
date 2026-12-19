# CODI-442 从长列表重开尚未翻页的稿件

基线 `d6314da`。在隔离双后端用合成账号创建 48 段走访稿，再加入 10 篇资料。筛选列表后滚到原稿，按 Enter 打开，停在第一段返回，从已回焦的标题按 Enter 再开。首次打开均正常，下表记录再次打开时的页面滚动距离。

| Chrome 入口 | 改前 | 改后 |
| --- | --- | --- |
| 我的文档，320 × 640 | [857 px，首个完整段落为第 15 段](assets/codi442/before-warm-library-320.png) | [0 px，第 1 段](assets/codi442/after-warm-library-320.png) |
| 项目，320 × 640 | [2097 px，第 37 段](assets/codi442/before-warm-project-320.png) | [0 px，第 1 段](assets/codi442/after-warm-project-320.png) |
| 我的文档，1280 × 850 | [0 px，第 1 段](assets/codi442/before-warm-library-1280.png) | [0 px，第 1 段](assets/codi442/after-warm-library-1280.png) |
| 项目，1280 × 850 | [0 px，第 1 段](assets/codi442/before-warm-project-1280.png) | [0 px，第 1 段](assets/codi442/after-warm-project-1280.png) |

工作台、我的文档和项目列表主动打开正文时，在绘制前即时归零。同步完成后仍按已保存的版本和用户阅读动作判断是否续读。浏览器历史导航、搜索命中与分享章节不执行这次归零。窄屏启用减少动态效果，第一段顶部从 −650 px 和 −1890 px 回到 207 px。

双后端 Chrome 相关 8/8，覆盖两档键盘重开、页内返回、浏览器后退、慢同步时主动阅读、跨入口续读、项目新建、搜索和分享章节。生产构建、前端测试 511/511 和 ESLint 通过。本项未跑全量浏览器用例，未覆盖其他浏览器、实体触屏和屏幕阅读器。
