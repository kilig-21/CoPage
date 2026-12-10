# CODI-350 账号设置只显示当前操作的等待反馈

保存昵称和更新密码共享单次提交限制。等待时，只有本次操作的按钮转圈，并显示「正在保存昵称」或「正在更新密码」。表单值暂时只读，保留焦点和现有输入。另一项操作暂不可提交。

## 同场景对照

以 `a1e8022` 为基线，在隔离双后端用合成账号进入「我的账号」。暂停真实保存昵称请求，通过键盘按下「保存昵称」后，记录两个按钮的等待状态和浏览器焦点，再放行请求。

| Chrome 视口 | 改前 · 改后 | 等待中转圈的按钮数 | 等待时键盘焦点 |
| --- | --- | ---: | --- |
| 1280 × 850 | [改前](assets/codi350/pending-before-1280.png) · [改后](assets/codi350/pending-after-1280.png) | 2 → 1 | 页面根节点 → 正在保存昵称 |
| 320 × 640 | [改前](assets/codi350/pending-before-320.png) · [改后](assets/codi350/pending-after-320.png) | 2 → 1 | 页面根节点 → 正在保存昵称 |

窄屏向下查看改密码区，改前的密码按钮也在转圈，改后显示普通的暂不可提交状态。 [改前](assets/codi350/other-before-320.png) · [改后](assets/codi350/other-after-320.png) · [基线记录](assets/codi350/state-before.json) · [候选记录](assets/codi350/state-after.json)

## 交互验收

- 分别从按钮和输入框用 Enter 提交。在等待中重复按 Enter，服务端只收到一次请求。提交中的按钮不失去焦点，输入框发起时仍可在原输入位置等待。
- 让昵称保存回复 HTTP 503。原输入与焦点保留，按 Enter 重试并收到真实成功回复。刷新账号页，仍读取新昵称。 [桌面失败反馈](assets/codi350/account-save-error-1280.png) · [窄屏失败反馈](assets/codi350/account-save-error-320.png)
- 暂缓真实密码更新，只有密码按钮显示进度。从窄屏的确认密码框按 Enter 后，进度按钮滚入视口，输入框保留焦点并与按钮同时可见。提交成功后用合成账号的新密码登录并返回账号页，读取先前保存的昵称。 [桌面密码等待](assets/codi350/account-password-pending-1280.png) · [窄屏密码等待](assets/codi350/account-password-pending-320.png)
- 501 项前端测试和 ESLint 通过。
- 最终生产构建、78 项隔离双后端 Chrome 回归（约 6.5 分钟）、跨实例恢复及 30 次编辑确认通过。临时容器、网络及数据卷均已清理。

使用本机已有的非 root 后端运行镜像。其他浏览器、物理设备和屏幕阅读器未专项验证。
