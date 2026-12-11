# 钥夹 · KeyFold

钥夹（KeyFold）是一款支持 Chrome 和 Edge 的密码管理扩展。密码库在本机加密，离线即可使用，也可以连接自己的 WebDAV 或 S3 存储。

- 保存登录和安全笔记，在获准的 HTTPS 网站填充账号，按需提示保存或更新密码。
- 从 Chrome、Edge 的 CSV 导入密码，也支持导入其他密码管理器的兼容文件。
- 在工具栏弹窗的「工具」中生成和复制密码，收藏常用条目，从回收站恢复误删的内容。
- 导出加密备份，使用 WebDAV 保存备份，或通过 S3 同步加密密码库。遇到同步冲突时，可以逐项比较本地和云端版本，预览后确认合并。

## 安装

从 [GitHub Releases](https://github.com/AnyAnq/KeyFold/releases) 下载与浏览器对应的 ZIP 并解压，按下表在扩展管理页加载解压目录。

### 从源码构建

使用 Node.js 24 和 npm，在仓库根目录构建扩展。

```sh
npm ci
npm run build:chrome
npm run build:edge
```

在浏览器的扩展管理页开启开发人员模式，选择「加载已解压的扩展程序」。使用 ZIP 安装时选择解压目录，从源码构建时选择下表中的目录。

| 浏览器 | 扩展管理页 | 构建目录 |
| --- | --- | --- |
| Chrome | `chrome://extensions/` | `.output/chrome-mv3` |
| Edge | `edge://extensions/` | `.output/edge-mv3` |

## 支持项目开发

如果钥夹帮到了你，可以用支付宝或微信扫码，自愿支持项目的开发与维护。

| 支付宝 | 微信支付 |
| :---: | :---: |
| <a href="docs/support/donate-alipay-qr.png"><img src="docs/support/donate-alipay-qr.png" width="220" height="220" alt="支付宝收款码"></a> | <a href="docs/support/donate-wechat-qr.png"><img src="docs/support/donate-wechat-qr.png" width="220" height="220" alt="微信支付收款码"></a> |

## 许可证

源代码采用 [GNU Affero General Public License v3.0 only](LICENSE)（`AGPL-3.0-only`）。
