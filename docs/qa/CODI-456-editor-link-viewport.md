# CODI-456 在长稿下缘看清链接操作

基线 `e752cd1`。隔离双后端 Chrome 打开 80 段合成走访稿，把第 40 段放到屏幕底边上方约 54 px 处，按 Home、Shift+End、Ctrl+K，输入「地址错了」再回车。原浮层按整篇稿件的边界定位，窄屏连输入框也会截断。现在按可见正文、吸顶栏和浮层实际高度选择上下位置，空间紧张时允许在浮层内部滚动。

| 视口 | 地址框 | 报错后的下缘 | 保存后预览 |
| --- | --- | --- | --- |
| 1280 × 850 | [改前](assets/codi456/before-low-link-1280.png) → [改后](assets/codi456/after-low-link-1280.png) | [869](assets/codi456/before-low-link-invalid-1280.png) → [762 px](assets/codi456/after-low-link-invalid-1280.png) | [编辑和移除](assets/codi456/after-preview-link-1280.png) |
| 320 × 640 | [改前](assets/codi456/before-low-link-320.png) → [改后](assets/codi456/after-low-link-320.png) | [722](assets/codi456/before-low-link-invalid-320.png) → [552 px](assets/codi456/after-low-link-invalid-320.png) | [展开格式工具](assets/codi456/after-preview-link-320.png) |

窄屏开启减少动态效果，地址输入与保存入口同排。另测[格式工具展开时的报错](assets/codi456/after-expanded-link-invalid-320.png)，提示位于 y=419 至 552，未挡住目标段。打开、纠错、保存与预览期间，桌面 scrollY 保持 625，窄屏收起与展开时分别保持 773、926。Tab 可编辑原网址，Esc 回到正文，刷新后保留之前主动保存的地址。

构建、ESLint、前端 520/520、双后端 Chrome 专项 10/10 通过，含旧链接协作核对、输入法、选区、查找和跨后端历史追赶。未覆盖实体软键盘、缩放手势、其他浏览器及读屏器。
