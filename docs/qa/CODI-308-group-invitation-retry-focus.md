# CODI-308 重试小组邀请后继续操作

在隔离双后端用合成账号发出真实小组邀请，再让邀请区域的第一次读取返回 HTTP 503。基线 Chrome 在 1280 × 850 和 320 × 640 用 Enter 激活「重试邀请」时，旧按钮消失，焦点落到 `BODY`。真实邀请读取成功后，焦点仍在 `BODY`。

重试现在先把焦点交给同一区域的「刷新邀请」。等待时按钮暴露忙碌状态，重复按 Enter 只发起一次读取。请求完成后焦点保持，下一次 Tab 可以从刷新操作走到刚读回的「接受邀请」。

| Chrome 视口 | 重试等待 | 再次失败 | 下一个键盘操作 |
| --- | --- | --- | --- |
| 1280 × 850 | [基线](assets/codi308/before-invite-retry-loading-1280.png) · [候选](assets/codi308/invite-retry-loading-1280.png) | [503](assets/codi308/invite-retry-failure-1280.png) | [接受邀请](assets/codi308/invite-next-action-1280.png) |
| 320 × 640 | [基线](assets/codi308/before-invite-retry-loading-320.png) · [候选](assets/codi308/invite-retry-loading-320.png) | [503](assets/codi308/invite-retry-failure-320.png) | [接受邀请](assets/codi308/invite-next-action-320.png) |

两档均保留邀请区标题、纸面边框和操作层级。蓝色焦点线在等待、再次失败和继续到真实邀请时可见。320px 的标题、状态和操作留在邀请区内，用户可以继续浏览下方已加入的小组。

## 验证

- 两档延迟重试并返回第二次 503。读回失败后，焦点仍在刷新按钮，可直接按 Enter 重新读取真实邀请。
- 两档用 Tab 进入接受按钮，再按 Enter 实际加入对应合成小组。真实资料显示正确的小组名称与「我的角色：成员」。
- 加入后从另一次读取失败恢复到真实零条邀请，核对「暂无待处理邀请」和原刷新按钮的焦点。
- 两项定向 Chrome、496 项前端测试和 ESLint 通过。
- 最终 72 项双后端 Chrome 端到端用例通过，浏览器阶段约 5.8 分钟。跨实例恢复和 30 次编辑确认通过，两个浏览器验收项目的容器、网络和数据卷已清理。

使用本机已有的非 root 后端运行镜像。实体触屏、屏幕阅读器、其他浏览器和拒绝邀请路径未做专项验收。
