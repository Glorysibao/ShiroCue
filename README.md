# 白铃 ShiroCue

白铃是 Windows 上的 Codex 会话管理和任务调度工具。接入本机共享 Codex App Server 后，可以在「项目与任务」里按最近活动浏览已有会话、查看执行历史、定时提交新的提示词，或停止正在运行的一轮。需要按额度或时间安排工作时，可以在「白铃调度」中设置自己的任务。

## 下载与安装

在 [GitHub Releases](https://github.com/TripleNova/ShiroCue/releases/latest) 选择与你电脑匹配的文件。Intel 或 AMD 的 64 位 Windows 通常选 **x64**，Windows on Arm 选 **ARM64**。在 Windows「设置 → 系统 → 关于 → 系统类型」可以确认架构。

- **安装版**选择 `Setup-x64.exe` 或 `Setup-arm64.exe` 后缀的文件，下载后直接运行。
- **便携版**选择对应的 `Portable` 压缩包，完整解压后双击 `ShiroCue.exe`。
- **升级**先从系统托盘退出旧版，再运行新版安装程序。安装程序识别旧版本并保留用户数据。安装版数据位于 `%LOCALAPPDATA%\ShiroCue\FlowData`。

## 开始使用

1. 用 ChatGPT 账户登录本机 Codex。在白铃「设置 → Codex 连接」点「重新检测」，查看 CLI 版本和账户额度。
2. 打开「项目与任务 → 接入 Codex 服务」，输入共享服务的本机端口或完整的 `ws://127.0.0.1:端口/路径` 地址。带私有连接路径的地址请留在本机。
3. 连接后，「Codex 会话」按最近活动时间从新到旧排列。点「查看历史」可看每轮提示词、文本回复和状态。仍在运行的执行可点「停止」。归档会话在「已归档」中查看。点「定时继续」并填写时间和新提示词，可以在原会话启动下一轮。
4. 想安排自己的任务时，切换到「白铃调度」，选择本地项目，填写提示词，再选择手动运行或符合额度条件时运行。

安装版和便携版都自带对应架构的 Electron 运行时，只需下载一种。共享服务接入只访问本机网关，能看到的历史取决于该服务返回的会话。

## 只有 Codex 桌面客户端时

本机有可独立运行的 Codex CLI 时，可以在「白铃调度」创建本地任务。要读取、控制或定时继续桌面客户端正在使用的共享会话，白铃和该客户端需要接入同一个本机 Codex App Server。可以用支持该功能的官方 Codex CLI 提供本机服务，端口不限于 4518。普通独立启动的桌面客户端无需接入白铃，但它的私有连接不能直接用于共享会话调度。

[官方 Codex App Server 文档](https://learn.chatgpt.com/docs/app-server)

## 许可

ShiroCue 原创部分由项目发布者按 [CC BY-NC-ND 4.0](https://creativecommons.org/licenses/by-nc-nd/4.0/) 提供。用户协议和第三方许可证随发行包提供。
