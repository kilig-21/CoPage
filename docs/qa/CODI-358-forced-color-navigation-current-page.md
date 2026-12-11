# CODI-358 高对比模式下的导航当前页

系统强制配色下，工作区导航用一条随系统文字色显示的短线标明当前页。窄屏把同一个标记用在收起的「更多」和展开后的当前页链接。键盘焦点仍有独立轮廓。[W3C 强制配色规范](https://www.w3.org/TR/css-color-adjust-1/#forced-colors-mode)

## 真实 Chrome 前后对照

基线 `fd36328` 和候选使用隔离双后端及合成账号。Chrome 在 1280×850、320×640 模拟强制配色。用 Enter 从工作台打开我的文档，再打开模板中心。焦点移到主要内容后核对当前入口。窄屏启用减少动效，并用 Enter 展开「更多」，用 Escape 关闭并回到触发点。

| 用例 | 桌面 | 窄屏 |
| --- | --- | --- |
| 主导航「我的文档」 | [改前](assets/codi358/library-before-1280.png) · [改后](assets/codi358/library-after-1280.png) | [改前](assets/codi358/library-before-320.png) · [改后](assets/codi358/library-after-320.png) |
| 模板中心导航 | [改前](assets/codi358/templates-before-1280.png) · [改后](assets/codi358/templates-after-1280.png) | 收起的「更多」[改前](assets/codi358/more-before-320.png) · [改后](assets/codi358/more-after-320.png)，展开后的当前项[改前](assets/codi358/menu-before-320.png) · [改后](assets/codi358/menu-after-320.png) |

基线五处的当前页语义正确，系统调色把当前入口的底色变成和其他入口相同的白色。候选五处均显示 2px 实线。普通主题检查确认仍显示原有的当前页样式，其他入口没有加上标记。两档均无横向溢出。

前端生产构建、502 项前端测试及 ESLint 通过。验收采用已有的本地非 root 后端镜像和 Chrome 的强制配色模拟，未专项覆盖实体触屏、其他浏览器或 Windows 的各套实机对比主题。

当前页检查纳入完整套件。双后端 Chrome 82 项全部通过，耗时约 7.4 分钟。跨实例恢复和 30 条编辑确认通过。基线与候选的临时容器、网络和数据卷已清理。
