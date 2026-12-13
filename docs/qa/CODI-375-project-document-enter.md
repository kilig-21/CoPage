# CODI-375 项目里直接起名并按 Enter 开写

在 `506afc9` 从项目详情用键盘打开新建文档，等一秒后两档焦点都在弹窗容器。移到标题，填「校刊选题会」按 Enter，空白文档和会议纪要都没有发出请求。点击「新建并开始编辑」才提交一次。

复用模板中心的标题表单。打开弹窗选中「未命名文档」，直接输入即可改名。标题和页脚共用创建逻辑，选择起始内容时不会提交。下表为隔离双后端真实 Chrome 和合成账号截图。

| 视口 | 打开弹窗 | 提交后 |
| --- | --- | --- |
| 1280 × 850 | [改前](assets/codi375/before-project-focus-1280.png) · [改后](assets/codi375/after-project-focus-1280.png) | [等待](assets/codi375/after-project-busy-1280.png) · [确认原创建](assets/codi375/after-project-lost-1280.png) |
| 320 × 640，减少动态效果 | [改前](assets/codi375/before-project-focus-320.png) · [改后](assets/codi375/after-project-focus-320.png) | [等待](assets/codi375/after-project-busy-320.png) · [确认原创建](assets/codi375/after-project-lost-320.png) |

- 空标题和组合输入中的 Enter 不提交。有效标题按 Enter 进入等待，保留标题焦点并设为只读。再次按键仍只有一次创建请求。
- 让后端实际完成创建，再将第一次回复替换为 503。标题和模板锁定，焦点落在「确认原创建」。按 Enter 后请求体、幂等键和文档 ID 均与首次一致，原项目只有一条同名链接。桌面为空白正文，窄屏含会议纪要的「议题与讨论」。
- 生产前端构建通过，Chrome 项目与模板相关 9/9，含预览等待和失败、页脚提交、文档及小组往返。前端测试 510/510，ESLint 通过。组合按键使用模拟事件，未覆盖实体输入法、触屏和屏幕阅读器。本项提交前未跑浏览器全量，未新增主要动效。
