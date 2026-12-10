# CODI-335 CoPage 全站视觉与动效改版

以 `9d6e877` 为基线，使用隔离双后端、真实 Chrome 和等价的合成文档、项目、小组。改版前后均查看登录、工作台、文档列表、搜索、内置与个人模板、小组、项目、回收站、账号和编辑器。实际保存一段正文、按标题搜索、预览内置模板，并用编辑器内查找。以模板中心试调后再推广共享规则。

## 前后对照

| 页面 | 1280 × 850 | 320 × 640 |
| --- | --- | --- |
| 模板中心 | [改前](assets/codi335/before-templates-1280.png) · [改后](assets/codi335/after-templates-1280.png) | [改前](assets/codi335/before-templates-320.png) · [改后](assets/codi335/after-templates-320.png) |
| 工作台 | [改前](assets/codi335/before-home-1280.png) · [改后](assets/codi335/after-home-1280.png) | [改前](assets/codi335/before-home-320.png) · [改后](assets/codi335/after-home-320.png) |
| 我的文档 | [改前](assets/codi335/before-documents-1280.png) · [改后](assets/codi335/after-documents-1280.png) | [改前](assets/codi335/before-documents-320.png) · [改后](assets/codi335/after-documents-320.png) |
| 编辑器 | [改前](assets/codi335/before-editor-1280.png) · [改后](assets/codi335/after-editor-1280.png) | [改前](assets/codi335/before-editor-320.png) · [改后](assets/codi335/after-editor-320.png) |

320px 额外状态画面覆盖 [模板预览](assets/codi335/template-preview-320.png)、[无匹配](assets/codi335/template-empty-320.png)、[读取中](assets/codi335/template-loading-320.png) 和 [读取失败](assets/codi335/template-failure-320.png)。失败来自挂起模板读取并返回 503，按 Enter 重试读取真实响应。

## 视觉和动作

- 页面基底为 `#EFEFF4`，内容面为 `#FFFFFF`，正文为 `#1D1D1F`。共用系统无衬线、8 / 12 / 16 / 24 / 32px 的常用间距、细边框和浅阴影。蓝色集中在主要操作、链接、选中和焦点。模板分类保留文字并去除徽章边框，主要页面的辅助筛选按钮使用中性色。
- 按钮按下缩至 97.5%，反馈用 160ms。分段筛选的白色胶囊用 240ms 位移。带动效的弹窗向上进入，时长 260ms。窄屏「更多」菜单顺着触发点展开。轻微毛玻璃用在编辑器浮动格式工具和窄屏「更多」菜单。
- 分段筛选继续使用原生单选控件。Chrome 两档实测方向键切换、筛选结果更新、Escape 关闭预览并回到原按钮。启用减少动态效果后，选中状态直接切换。正常动效实测胶囊位置、按钮缩放和弹窗入场事件。

12.16 秒录屏来自实时操作的 Chrome 页面。画面中的圆点标出实际指针位置，演示切换两个模板分类、按下预览、弹窗入场和 Escape 关闭。[播放短录屏（WebM）](assets/codi335/copage-motion.webm)

## 回归与范围

- 双后端 Chrome 78 项、前端 499 项、ESLint、跨实例协作与重连烟测通过。第一轮定向验收的页面检查已通过，录屏补齐 Playwright 专用 FFmpeg 后重跑并回放核对。最终构建重新截取代表页面，并在两档核对筛选背景和页面宽度。
- 仅使用合成数据，验收创建的容器、网络及数据卷已清理。实体触屏、屏幕阅读器、Safari、Firefox 和默认后端 Dockerfile 的重建未专项验证。

风格取材于参考文章第二版的白灰层次、短而单一的控件动作，以及对装饰的取舍。CoPage 使用自己的布局、内容和控件。[韦恩原文](https://x.com/i/article/2129993990032195586) · [可读转载](https://haowenji.com/articles/x-2129993990032195586)
