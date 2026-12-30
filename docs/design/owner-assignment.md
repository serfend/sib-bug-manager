# 负责人邀请、邮件提醒与飞书衔接

## 从缺陷表单邀请

项目管理员在「负责人 → 新增负责人」生成当前项目的单次邀请。可预填新账号的姓名、登录账号；已有账号须留空两项，并选择与现有账号一致的角色。可选开发工程师、测试工程师和产品经理，不授予全工作区权限。邀请链接有效期为 24 小时，需要私下转发；生成链接不发送邮件，也不创建缺陷。

接受邀请后，工作区同步会更新项目成员。返回原表单选择该成员，再提交缺陷。邀请未接受时没有可指派的新成员 ID，不按姓名或邮箱预占负责人。不能等待时，允许未分配的流程可先保存，之后再指派。邀请独立于缺陷，取消填写不会撤销链接，可在用户管理中撤销。

## 邮件什么时候发

1. 建队管理员按[系统邮箱说明](../operations/mail.md)配置并启用 SMTP。成员在「账号菜单 → 邮件提醒」自行验证收件地址，订阅指派提醒。登录账号即使是邮箱，也不作为收件地址。
2. 打开表单的负责人菜单时，已登录客户端查询 `GET /team/api/mail/availability`。仅返回 `{ available: boolean }`，与个人提醒页共用系统开关、密钥及可解密凭据检查。不查询其他成员的邮箱或偏好。配置不可用、无法查询和满足系统条件分别呈现；配置可用不代表个人可收件或 SMTP 已接受。
3. 仅为新增的负责人生成指派提醒。单人用 `assignedTo`，多人用 `assignedIds` 保存完整列表并保留首人的 `assignedTo`。只在事务成功后由写入实例的 `workspace-routes.mjs` 入队。浏览器不发信。本人指派给自己、取消指派、仅调整顺序、原样保存和失败事务不触发指派邮件。
4. `mail-notifier.mjs` 投递前检查账号状态、项目权限及订阅。邮件只含编号、事件和可选的受控链接；同次状态变化按订阅合并。异步投递失败不回滚缺陷、不承诺补发。详见[收件规则](mail-notifications.md)。

## 后期接入个人飞书

可以保留缺陷的数字负责人 ID、表单、权限校验和指派事件。工作量主要在身份绑定和独立投递通道，不能把 SMTP 地址直接换成 Webhook。

- **现有项目群**：[项目机器人配置](../operations/feishu.md)按项目 ID 将脱敏摘要发到指定群，不绑定成员。飞书[自定义机器人](https://open.feishu.cn/document/client-docs/bot-v3/add-custom-bot?lang=zh-CN)面向群聊，群消息或群内提及均不是个人私信。
- **个人绑定（尚未实现）**：采用企业批准的飞书应用机器人。成员在已登录的个人设置中主动授权，服务端校验一次性回调状态、应用和租户，将工作区成员 ID 与应用、租户及个人 `open_id` 绑定在私有账户数据中，支持解绑和独立退订。不同应用的身份不可混用，不根据姓名或邮箱自动匹配。参见飞书[身份凭证](https://open.feishu.cn/document/server-docs/api-call-guide/calling-process/get-access-token?lang=zh-CN)及[发送消息](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/reference/im-v1/message/create?lang=en-US)。
- **投递建议**：在写入实例的提交后分发处单独接入个人通道，不依赖邮件密钥或群机器人开关。仅消费有效的 `assignedTo`，重新检查账号、项目访问、绑定、订阅、应用权限和机器人可用范围。按通道、缺陷 ID、版本和成员去重；只发送编号和需登录的链接。缺少绑定时不改发群聊；是否并行发邮件由成员各自订阅决定。

## 隔离验证

使用内存 SQLite、回环端口、模拟发信函数或模拟群机器人，不配置真实凭据。定向命令：

```powershell
node --test --test-name-pattern="owner invitations" src/tests/workspace/mail.test.mjs
node --test --test-skip-pattern="PostgreSQL" src/tests/workspace/mail-notifier.test.mjs src/tests/workspace/feishu.test.mjs
```

浏览器联调用例：`src/tests/browser/owner-invite.spec.ts`。覆盖项目授权范围、角色限制、邀请前后选择、表单保留、无管理权限及邮件状态查询失败。
