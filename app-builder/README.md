# SibTrack 客户端发布

Android 和 iOS 打开配置站点的 `/team`，Windows 沿用 Electron 安装包、托盘与通知。发布前先部署可从设备访问的 SibTrack 网页和 API。移动端不内置数据库，不能只填独立 API 地址。

## 初次配置

在项目根目录运行 `npm ci`（Node.js 22.13+）。分别设置 [appconfig.dev.json](appconfig.dev.json) 和 [appconfig.prod.json](appconfig.prod.json) 的 `server_url`，或用以下环境变量覆盖。示例域名须换成实际部署地址：

```powershell
$env:SIB_DEV_SERVER_URL = 'https://bugs-dev.example.com'
$env:SIB_PROD_SERVER_URL = 'https://bugs.example.com'
```

只填写 HTTPS 根地址，可带端口，不带账号、路径、参数或片段。单环境仅需对应地址。地址会公开写入对应客户端，不能包含凭据。渠道版 Windows 不读取运行时 `SIB_SERVER_URL`，连接失败不会创建本机数据库。仍需本机数据库或可切换地址时用原来的 `scripts\release.bat desktop`。

工具链按需准备：

- **APK**：设置 `JAVA_HOME` 指向 JDK 17，`ANDROID_HOME` 指向含 Platform 35 和 Build-Tools 34.0.0 的 Android SDK。首次构建需要下载 Gradle 和 Android 插件或已有缓存。
- **EXE**：Windows x64，首次构建需要可用的 Electron、NSIS 下载源或缓存。
- **IPA**：macOS 上需完整 Xcode 和 iPhoneOS SDK。Windows 上需 Git、GitHub CLI（`gh auth login`）、可推送分支与工作流的 GitHub `origin`，以及已启用的 Actions。

这台 Windows 机器可直接复用已有的便携工具，不必重复安装。下列配置只读取工具目录，不读取其他项目的签名和应用配置：

```powershell
$env:SIB_BUILDER_TOOLS = (Resolve-Path '..\jx3baobao\app-builder\.tools').Path
```

未设置时优先找本项目的 `app-builder/.tools/`，布局为 `jdk-17/<版本>/bin/java.exe`、`android-sdk/`、`github-cli/<版本>/bin/gh.exe`。缺少的工具使用系统环境。

## 构建命令

在项目根目录执行。双击单渠道 BAT 可选环境；非交互模式省略环境时默认 `dev`。

```powershell
# 仅检查配置和产物清单，不编译、不升版、不上传
.\app-builder\build-all.bat --check --no-pause

# 本机构建：双环境 APK 和 EXE
.\app-builder\build-all.bat --skip-ipa --no-pause

# 全渠道：Windows 上还会推送临时分支并使用 GitHub Actions
.\app-builder\build-all.bat --no-pause

# 分别发布一个渠道，每条命令都是单独一批
.\app-builder\apk\build.bat dev --no-pause
.\app-builder\build.bat prod --no-pause
.\app-builder\ipa\build.bat prod --no-pause
```

`scripts\release.bat clients`、`apk`、`exe`、`ipa` 对应上述入口，支持相同参数。也可用 `npm.cmd run release:clients -- --skip-ipa`。在 Mac 上单独构建 iOS 使用 `node src/tools/shortcuts.mjs release ipa prod`，不推送远程分支。

## 产物与版本

所有安装包写入 `app-builder/dist/sibtrack-v<版本>-<dev|prod>.<apk|exe|ipa>`。正式版名为 SibTrack，测试版名为 SibTrack（测试服），带红色角标和独立应用 ID，两个环境可以并存。正式版 Windows 与原桌面版使用同一安装标识。修改网页标志后，安装 Playwright Chromium 并运行 `node app-builder/common/icons.mjs` 更新移动图标和测试服 ICO；Windows 正式图标沿用 `src/desktop/assets/sib.ico`。

版本源是仓库根目录 `package.json`。客户端发布按 `npm version minor` 升版（例如 `1.2.2 → 1.3.0`），整批共享同一版本和内部构建号。全部成功后才更新 `package.json`、`package-lock.json` 和 [product.json](common/product.json) 中的构建号及客户端发布历史。失败不升版，不覆盖已有同名产物。不要在同一个工作目录并行打包。

每次升版同时在 `app-builder/dist/` 生成一个 `SibTrack-HotUpdate-<版本>.sibhot`，不分测试服和正式服，可更新网页和兼容的业务 API。发布机需与目标完整服务端使用相同的发布签名密钥；密钥管理、适用范围和恢复步骤见[网页热更新](../README.md#网页热更新)。

## 签名与远端

- Android 8.0+：首次构建自动生成本项目独立的签名文件。**在对外分发前备份整个 `app-builder/apk/signing/` 目录**。它包含私钥与明文密码，不纳入 Git。换机要先恢复，换密钥后无法直接覆盖安装。已有密钥可放入该目录，在 `signing.json` 中填写 `file`（文件名）、`alias`、`password`，密钥密码不同时另填 `keyPassword`。
- Windows：默认生成未签名的 NSIS 安装包。
- iOS 16+：产物是未签名的 arm64 IPA，不能直接安装到普通 iPhone。真机分发还需匹配 Bundle ID 的 Apple 证书及描述文件。
- Windows 构建 IPA 时，脚本在独立 Git 仓库中只提交 Swift 源码、打包脚本、对应图标、公开客户端参数及[工作流](../.github/workflows/sibtrack-ipa.yml)，推送至 `app-builder-ci/<随机 ID>`。不会提交或切换当前工作分支。下载或失败后尝试删除临时分支，Actions 产物保留 7 天；强行中断或网络故障时请核对远端分支。远程构建可能消耗 GitHub Actions 额度。
