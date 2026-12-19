# CODI-445 用空格选择段落样式

基线 `0727d9a`。在隔离双后端 Chrome 中选中「河岸的书店」，聚焦段落样式后按空格。改前需再按 Enter 打开菜单。两次均用 Tab 到一级标题后按空格。

| 视口 | 按空格打开 | 按空格应用一级标题 | 按键前后滚动位置 |
| --- | --- | --- | --- |
| 1280 × 850 | [改前](assets/codi445/before-picker-1280.png) · [改后](assets/codi445/after-picker-1280.png) | [改前](assets/codi445/before-option-1280.png) · [改后](assets/codi445/after-option-1280.png) | 0 → 4 px，改后保持 0 |
| 320 × 640 | [改前](assets/codi445/before-picker-320.png) · [改后](assets/codi445/after-picker-320.png) | [改前](assets/codi445/before-option-320.png) · [改后](assets/codi445/after-option-320.png) | 200 → 253 px，改后保持 200 |

改前菜单保持打开且正文仍是 p。改后菜单收起，正文变为 h1 并获得焦点。窄屏截图记录菜单和按钮文字，原行在操作之前已经被吸顶工具挡住，正文结果通过 DOM 另行核验。滚动后点击空白纸面看不见输入行的问题单独跟进。

仅在样式选择器的模拟按钮上接管空格。松开时使用 Quill 已有的 Enter 行为，避免长按期间焦点过早回到正文并把选区替换为空格。两档验证长按、三种样式、选区内容、正文空格和保存刷新。窄屏启用减少动态效果。双后端 Chrome 相关 6/6，包含 Enter、Escape、协作选区和插图，生产构建、前端 511/511 与 ESLint 通过。未跑浏览器全量，未测其他浏览器、实体输入法和读屏器。
