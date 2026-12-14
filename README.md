# wxw 作品集

使用 Node.js 22 或更新版本，无需安装 npm 依赖。通过环境变量 `WXW_ADMIN_PASSWORD` 设置至少 12 个字符的管理员密码，再运行 `node app/server.mjs`。

线上地址为 https://wxw.shuoshuowang.vip/portfolio ，管理员入口为 https://wxw.shuoshuowang.vip/admin 。本机调试时首页为 `http://127.0.0.1:4173/portfolio`。访客可以免登录浏览已发布内容。管理员可以在页面上编辑文字、替换媒体、发布作品和文章。

`WXW_DATA` 可指定持久化目录，默认使用 `app/.wxw-data`。请将草稿、上传文件及密码存放在版本库之外。可用 `PORT` 指定端口，默认 4173。服务监听回环地址。对外提供访问时，可通过 HTTPS 反向代理，并设置 `WXW_SECURE_COOKIE=1`。

## 作品区（按品牌）

作品页按品牌分组展示，内容来自数据目录下的 `showcase.json`（默认 `~/.local/share/wxw/showcase.json`），修改后刷新页面即生效，无需重启。每个品牌是 `{ brand, meta, items }`，每条视频是抖音 `{ douyin: "视频 ID", title }`，或本地文件 `{ file: "名称", ratio: 宽/高, title }`（对应数据目录 `showcase/名称.mp4` 和封面 `showcase/名称.jpg`）。

每个品牌可选填 `slug`（coco / shakeshack / jdh / shengdu）、`year`、`summary`。有 `slug` 的品牌会自动生成一页拆解（沿用原来的案例模板：我负责的部分、剪辑决策表、脚本与素材、如果重做一次），管理员登录后在该页点“编辑页面”填写；作品集里每个品牌都有“看完整拆解 →”入口。实拍的品牌加 `"footage": "live"`，拆解里的“AI 生成”会换成“拍摄”。
