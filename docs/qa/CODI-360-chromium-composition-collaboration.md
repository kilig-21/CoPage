# CODI-360 双人协作时的中文组字回归

浏览器回归使用两个独立的 Chrome 进程及合成账号。组字的一端通过 Chromium 输入协议更新候选文字并确认中文，同伴的一端通过编辑器发送真实协作操作。新用例覆盖了原来单人脚本触发组合事件并重载的保存路径，也检查了组字过程中的远端编辑。[Chromium 输入协议](https://chromedevtools.github.io/devtools-protocol/tot/Input/#method-imeSetComposition)

## 两档实测

| 阶段 | 1280×850 | 320×640 |
| --- | --- | --- |
| 组字未确认，同伴操作已到达 | [桌面](assets/codi360/composing-1280.png) | [窄屏](assets/codi360/composing-320.png) |
| 确认后两端合并并保存 | [桌面](assets/codi360/committed-1280.png) | [窄屏](assets/codi360/committed-320.png) |

两档先输入 `bianji`，编辑器显示「正在输入」，同伴看不到这段候选文字。同伴追加一条已保存的补记，真实 WebSocket 操作到达组字页面。组字页面的候选文本与位置仍然保留，并可继续更新为 `bianjibu`。提交「编辑部：」后，两端显示相同的合并正文，重载时仍能读取保存结果。Chrome 报告的开始和候选更新事件为可信事件。协议提交路径的 `compositionend` 在桌面探查中报告 `isTrusted=false`，回归用最终正文、保存确认和重载验证提交结果。

最终隔离双后端 Chrome 83 项通过，耗时约 7.5 分钟。502 项前端测试、ESLint、生产前端构建、跨实例恢复和 30 条编辑确认通过。隔离验收日志确认临时容器、网络与数据卷已清理。本轮更新浏览器用例和验收证据，使用已有本地后端运行镜像。Windows 输入法候选窗、实体键盘和移动设备仍待实机覆盖。
