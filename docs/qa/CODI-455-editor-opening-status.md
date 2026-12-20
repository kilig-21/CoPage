# CODI-455 正文打开时的状态提示

`386dcbe` 的双后端 Chrome 全量回归通过 102/103 项。唯一失败的用例是 `opening a document separates the reading state from saving and keeps retry focus`。延迟正文 GET 时，文档内容区出现两个 status 元素，分别是「正在读取正文…」和 CODI-451 插图提示的空节点。

插图提示改用常驻的 aria-live="polite" 区域并整句更新。正文读取期间只保留原有的打开状态。未改变可见布局、提示文案及原有测试断言。

原用例在 1280 × 850、320 × 480 均通过，覆盖首次读取、503、回车重试、用户主动移焦及继续写作。插图恢复在 1280 × 850 与 320 × 640 验收，含减少动态效果。Chrome 相关 7/7，构建、ESLint 及前端单测通过。测试工作树同时包含 CODI-454 的链接编辑改动。未实测读屏器播报和其他浏览器。
