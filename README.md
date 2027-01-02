# 白铃 ShiroCue 1.2.6

白铃是 Windows 上的 Codex 会话管理和任务调度工具。接入本机共享 Codex App Server 后，可以在「项目与任务」里按最近活动浏览已有会话、查看执行历史、定时提交新的提示词，或停止正在运行的一轮。需要按额度或时间安排工作时，可以在「白铃调度」中设置自己的任务。

## 下载与安装

在 [GitHub Releases](https://github.com/TripleNova/ShiroCue/releases/latest) 选择与你电脑匹配的文件。Intel 或 AMD 的 64 位 Windows 通常选 **x64**，Windows on Arm 选 **ARM64**。在 Windows「设置 → 系统 → 关于 → 系统类型」可以确认架构。

- **安装版**选择 `Setup-x64.exe` 或 `Setup-arm64.exe` 后缀的文件，下载后直接运行。
- **便携版**如发行页提供，可选择对应的 `Portable` 压缩包，完整解压后双击 `ShiroCue.exe`。
- **升级**先从系统托盘退出旧版，再运行新版安装程序。安装程序会先检查正在运行的白铃，等待退出后再升级，并保留用户数据。安装版数据位于 `%LOCALAPPDATA%\ShiroCue\FlowData`。

## 开始使用

1. 用 ChatGPT 账户登录本机 Codex。在白铃「设置 → Codex 连接」点「重新检测」，查看 CLI 版本和账户额度。
2. 打开「项目与任务 → 一键接入」。白铃会复用已配置的本机 App Server，或自动检测 Codex CLI 并启动服务。需要手动指定时，打开「接入 Codex 服务」，输入本机端口或完整的 `ws://127.0.0.1:端口/路径` 地址。带私有连接路径的地址请留在本机。
3. 连接后，「Codex 会话」按最近活动时间从新到旧排列。点「查看历史」可看每轮提示词、文本回复和状态。仍在运行的执行可点「停止」。归档会话在「已归档」中查看。点「定时继续」，可指定时间或等待额度恢复，并填写提示词、添加图片和附件。
4. 想安排自己的任务时，切换到「白铃调度」，选择本地项目，填写提示词，再选择手动运行或符合额度条件时运行。

安装版和便携版都自带对应架构的 Electron 运行时，只需下载一种。共享服务接入只访问本机网关，能看到的历史取决于该服务返回的会话。

## 只有 Codex 桌面客户端时

本机有可独立运行的 Codex CLI 时，可以在「白铃调度」创建本地任务。要读取、控制或定时继续桌面客户端正在使用的共享会话，白铃和该客户端需要接入同一个本机 Codex App Server。可以用支持该功能的官方 Codex CLI 提供本机服务，端口不限于 4518。普通独立启动的桌面客户端无需接入白铃，但它的私有连接不能直接用于共享会话调度。

[官方 Codex App Server 文档](https://learn.chatgpt.com/docs/app-server)

详细操作见 [使用说明](使用说明.md)。

## 构建

本次构建使用 Windows x64、Node.js 26.13.1、Microsoft C++ x64 编译工具和 Windows SDK。脚本通过 Visual Studio Installer 附带的 `vswhere.exe` 定位编译器。请在可写的本机目录下使用 PowerShell，运行以下命令。

```powershell
npm ci
node node_modules/electron/install.js
npm run package
```

生成目录为 `release\ShiroCue`。运行 `ShiroCue.exe` 时必须保留同目录的资源和 DLL。首次运行会生成 `FlowData`，请勿将个人数据、日志和测试文件打包分发。升级 Electron 或替换应用图标后，请在完成构建后再运行 `node scripts/package.mjs --runtime` 重建 Windows 运行时外壳。开发运行使用 `npm start`。

- `src/main/engine.ts` 管理停止计划、唤醒、调度周期、任务领取和应用退出。
- `src/main/catalog.ts` 管理任务定义、运行快照、额度周期去重、项目轮转、计划事务和覆盖范围。
- `src/main/rpc.ts` 通过标准输入输出连接本机 Codex App Server。程序只为启动的子进程清理桌面宿主专用的环境标记，避免在独立进程中误用桌面宿主的运行时服务。
- `src/main/monitor.ts` 和 `quota.ts` 合并真实额度窗口，处理重新登录、切换账户、退避和恢复判断。
- `src/main/executor.ts` 管理本次会话、回执、审批、日志、异常恢复和结束确认。
- `native/ShiroCueJob.cpp` 将本次运行启动的 Codex 子进程及后代放入同一个 Windows Job Object。它只负责管理进程寿命，不限制文件或网络权限。默认的任务权限由 `src/common/types.ts` 中的 `defaultAccess` 指定。
- `src/main/store.ts` 使用 Node 内置的 SQLite。事务、唯一索引和触发记录用于处理重复提交及项目互斥。数据库不含 Codex 登录密钥。日志和提示词仍应按私人数据保管。
- `src/main/external.ts` 通过 `local-client.ts` 连接用户指定的本机服务。它只查询已加载会话，用会话和执行编号中断目标，不调用 `thread/resume`。`detect.ts` 只读本地活动记录，结果没有停止权限。
- `src/main/linked-host.ts`、`linked-server.ts` 和 `native/ShiroCueConsole.cpp` 支持联动启动。令牌随机生成，通过子进程 IPC 提交给主进程。桌面版使用随机路径，终端使用授权请求头。联动组件只将命令开始事件中的四个编号用于归属判断。终端停止按会话和终端编号执行，未使用系统进程名匹配。
- `src/ui` 通过预加载脚本暴露的有限接口访问后台。窗口与系统隔离和任务的文件访问权限是两项独立设置。

## 验证

```powershell
npm run check
npm test
npm run verify:desktop
npm run verify:icons
```

基础测试使用真实 SQLite 与可控时钟、模拟 Codex 协议。离屏界面测试要求先打包，读取 `release\ShiroCue\resources\app.asar`，不控制桌面，不发送真实任务。基础截图输出到 `.tmp\render`。Windows 本机命令和子进程管理测试需要本地 Codex 与已编译的 `dist\ShiroCueJob.exe`，不会提交模型提示词。

```powershell
$env:FLOW_CHECK_WINDOWS = '1'
npm test
Remove-Item Env:\FLOW_CHECK_WINDOWS
```

以下实测会使用已登录的 Codex 账户、生成真实会话并消耗额度。只在需要重做实机验收时运行。所有脚本使用独立测试目录和自建的 `probe.ps1`。`verify:live` 验证指定任务、对照任务和全部停止。`verify:packaged` 复制便携包，在托盘运行一次自动任务。`verify:external` 验证独立客户端发起的任务及其 Windows 终端，设置 `FLOW_EXTERNAL_DIRECT` 后只验证连接已有服务和立即停止。`verify:cli` 使用 Windows 伪控制台启动真实 CLI，默认不提交请求，另设 `FLOW_CLI_PROMPT` 才会提交一条测试任务。

```powershell
$qa = New-Item -ItemType Directory -Force -Path '.tmp\qa'
$env:FLOW_LIVE_DIR = $qa.FullName
$env:FLOW_CONFIRM_REAL_TASKS = 'YES'
npm run verify:live
npm run verify:packaged
npm run verify:external
$env:FLOW_EXTERNAL_DIRECT = 'YES'
npm run verify:external
Remove-Item Env:\FLOW_EXTERNAL_DIRECT
.\scripts\build-host.ps1 -Probe
$env:FLOW_CLI_PROMPT = 'YES'
npm run verify:cli
Remove-Item Env:\FLOW_CLI_PROMPT
Remove-Item Env:\FLOW_CONFIRM_REAL_TASKS
Remove-Item Env:\FLOW_LIVE_DIR
```

如需额外的界面回归，将 `FLOW_RENDER_DB` 指向 `verify:live` 两个场景都通过后生成的 `powershell-*\flow.sqlite`，再运行 `npm run verify:desktop`。测试会复制该文件并从副本渲染计划记录和历史。测试脚本不要求用户输入密码，也不更改 Windows 登录启动设置。

## ARM64 与安装程序

使用 Electron 45.8.2 的 Windows ARM64 官方发行文件，解压后将 `SHIRO_ELECTRON_ARM64` 指向包含 `electron.exe` 的目录。将 `LLVM_MINGW` 指向 LLVM-MinGW 20261215 UCRT 工具链根目录。安装包使用 Inno Setup 7.1.1 编译。在上方 x64 构建完成后运行以下命令。

```powershell
powershell.exe -NoProfile -File scripts/build-host.ps1 -Arch arm64
node scripts/package.mjs --arch=arm64 --runtime
ISCC.exe /DArch=x64 installer\ShiroCue.iss
ISCC.exe /DArch=arm64 installer\ShiroCue.iss
```

ARM64 便携版位于 `release\arm64\ShiroCue`，两个安装包位于 `release\Setup`。安装版随语言写入 `resources\installation.lang`，并在本机用户目录保存数据。便携版不含此文件。切换语言时只重载界面。新增中文文案后运行 `node scripts/translate.mjs --dump` 核对 `locales/en.json`。用 `$env:SHIRO_EN='1'` 运行 `npm run verify:desktop` 可以验证语言切换和托盘菜单。

## 兼容范围

本机验证使用 Codex CLI 0.180.0-alpha.5.1。接入依赖 `account/rateLimits/read`、`thread/start`、`thread/resume`、`thread/read`、`turn/start` 和 `turn/interrupt` 等接口。接口缺失或返回的权限与配置不符时会显示失败信息，不会改用未经检查的启动路径。

项目运行时使用 Electron、React、Material UI、Lucide 等依赖。本机 Codex 以独立程序方式调用，不随本项目再分发。便携包包含 Electron 与 Chromium 的许可证信息，`scripts/build.mjs` 按实际渲染包依赖生成 `THIRD-PARTY-NOTICES.txt`。

## 许可

ShiroCue 原创部分由项目发布者按 [CC BY-NC-ND 4.0](https://creativecommons.org/licenses/by-nc-nd/4.0/) 提供。用户协议和第三方许可证随发行包提供。
