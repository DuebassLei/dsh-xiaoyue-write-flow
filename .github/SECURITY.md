# 安全政策（Security Policy）

## 支持维护的版本

目前仅对最新次版本提供安全修复支持：

| 版本 | 是否提供安全更新 |
| --- | --- |
| `0.4.x` | ✅ 支持 |
| `< 0.4.0` | ❌ 不再维护，请先升级至最新版 |

## 报告安全漏洞

「小钥写作工作流」是本地优先工具，会接触到用户本机的服务凭证（`settings.json` 中的模型 API Key、公众号 AppSecret、Cloudinary Secret、OAuth Token）及本地工作区文件。

如果你发现了以下类型或其它潜在安全隐患，**请勿在公开 Issue 中披露细节**：

- API 密钥、凭证或 OAuth Token 被回传至前端界面、写入日志或明文泄露
- Host 接口鉴权绕过、路径穿越（Path Traversal）或未授权文件读写
- 外部 Markdown / SVG / XLS 导入触发的 XSS、脚本注入或命令注入
- 跨进程文件锁或本地数据目录权限异常

### 私密上报渠道

请优先通过 GitHub 仓库的 **Security → Advisories → Report a vulnerability**（Private Vulnerability Reporting）私密提交报告：

https://github.com/DuebassLei/dsh-xiaoyue-write-flow/security/advisories/new

提交时请尽量附带：

1. 受影响的运行入口（DSH / CLI）与插件版本号
2. 最小复现步骤或概念验证（PoC）
3. 潜在影响范围及（如有）建议的修复方向

维护者会在收到报告后 **72 小时内** 确认并跟进修复进度；漏洞修复发布前，请协助保密。
