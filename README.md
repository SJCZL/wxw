# wxw 作品集

使用 Node.js 22 或更新版本，无需安装 npm 依赖。通过环境变量 `WXW_ADMIN_PASSWORD` 设置至少 12 个字符的管理员密码，再运行 `node app/server.mjs`。

线上地址为 https://wxw.shuoshuowang.vip/portfolio ，管理员入口为 https://wxw.shuoshuowang.vip/admin 。本机调试时首页为 `http://127.0.0.1:4173/portfolio`。访客可以免登录浏览已发布内容。管理员可以在页面上编辑文字、替换媒体、发布作品和文章。

`WXW_DATA` 可指定持久化目录，默认使用 `app/.wxw-data`。请将草稿、上传文件及密码存放在版本库之外。可用 `PORT` 指定端口，默认 4173。服务监听回环地址。对外提供访问时，可通过 HTTPS 反向代理，并设置 `WXW_SECURE_COOKIE=1`。
