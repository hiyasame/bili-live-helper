# Bili Live Helper

一个 macOS Electron 托盘应用，用于获取 B 站直播 OBS 推流信息，并查看或发送自己直播间的弹幕。

## 开发

```bash
npm install
npm run dev
```

## 构建

构建前端和 Electron 主进程：

```bash
npm run build
```

生成本地 `.app`：

```bash
npm run pack
```

生成可分发的 macOS 安装包：

```bash
npm run dist
```

如果没有 Apple Developer 签名证书，可以使用：

```bash
CSC_IDENTITY_AUTO_DISCOVERY=false npm run dist
```

打包产物会输出到 `release/`。

## 协议

MIT
