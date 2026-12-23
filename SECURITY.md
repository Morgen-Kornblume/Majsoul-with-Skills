# 安全与私有部署说明

本项目的目标部署形态是**开源、可自行私有部署的局域网 / 小范围联机麻将服务**，不是面向公网的高防互联网产品。下面说明默认已经做的安全硬化、私有部署建议，以及明确不在范围内的能力。

## 1. 私有部署安全检查清单

1. **首次启动前准备 `.env`**
   ```bash
   cp .env.example .env
   ```
   至少设置三个独立强密码：
   - `MYSQL_PASSWORD`
   - `MYSQL_ROOT_PASSWORD`
   - `ADMIN_PASSWORD`（至少 8 位，建议 `openssl rand -base64 24`）
   仓库和 Compose 不再提供可用的默认管理员密码或默认数据库密码；缺失时 Compose / 后端会拒绝启动。
2. **控制监听范围**
   - 只让你的可信局域网访问 `FRONTEND_PORT`（默认 8088）；仅本机使用可把 `FRONTEND_BIND=127.0.0.1`。
   - `backend` 固定只绑定宿主机 `127.0.0.1:3001`，`db` 固定只绑定 `127.0.0.1:3307`，不要改成公网监听。
   - 云主机 / 路由器上不要做 3001、3307 的端口映射；只放行前端端口。
3. **局域网不可信时启用 HTTPS**
   默认前端为 HTTP，适合本机或可信家庭 / 办公室局域网。若局域网内可能被嗅探，请在 `frontend` 前增加一层 HTTPS 反向代理（Caddy / Traefik / nginx），由它终止 TLS 后转发到 `frontend:80`，并在内网 DNS 使用对应域名或自签证书。房间密码、登录密码与 Bearer token 在 HTTP 下是明文传输的。
4. **管理员密码**
   `ADMIN_PASSWORD` 是权威配置：每次后端启动时会把已有管理员账号同步为该密码（并记录 `admin_account_synced` 行为日志）。修改 `.env` 后重启 backend 即可轮换管理员密码。
5. **首次部署与已有数据卷**
   MySQL 仅在**首次初始化空数据卷**时读取 `MYSQL_PASSWORD` / `MYSQL_ROOT_PASSWORD`；如果已经存在 `mysql_data` 数据卷，再修改 `.env` 里的数据库密码不会自动改动 MySQL 里的旧密码，请先在数据库中修改密码（或按需重建数据卷并恢复备份）再同步 `.env`。
6. **定期备份与清理**
   ```bash
   # 备份
   docker compose exec -T db sh -c 'mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" --single-transaction "$MYSQL_DATABASE"' > backup.sql
   ```
   备份文件包含账号哈希、行为日志、IP / UA 与完整牌谱，请按敏感数据保管。长期运行可按需清理旧日志 / 回放（示例，先备份并确认）：
   ```sql
   DELETE FROM behavior_logs WHERE created_at < (UTC_TIMESTAMP() - INTERVAL 180 DAY);
   ```
7. **不要公网直接暴露**
   本项目没有 CAPTCHA、邮箱验证、找回密码、2FA、WAF、分布式限流或跨实例会话共享；面向公网前需要额外的反向代理 / 网关与运维体系。

## 2. 默认已经实现的安全措施

- **密码存储**：账号密码使用 `scrypt` + 随机盐；房间密码同样使用 `scrypt` 哈希；数据库只保存会话令牌的 SHA-256 哈希，不保存明文令牌。
- **会话**：随机会话令牌，默认 30 天过期（1–365 可配），支持退出吊销；Socket.IO 握手必须携带有效 token。
- **登录保护**：
  - 同一 IP + 账号在 `LOGIN_LOCK_MS`（默认 5 分钟）内连续失败 `LOGIN_MAX_FAILURES`（默认 5 次）后临时锁定并返回 429；锁定与失败记录写入行为日志（`login_locked` / `login_failed`）。
  - 登录失败对不存在账号也会执行一次等价的 `scrypt` 校验，降低账号枚举时序差异。
  - 登录 / 注册 / 游客接口按 IP + 路由做固定窗口限流（默认 60 次/分钟），超限返回 429 与 `Retry-After`，并记录 `auth_rate_limited`。
- **密码策略**：注册密码长度 8–72 位；管理员密码至少 8 位。
- **网络与浏览器侧**：
  - nginx 与 Express 均输出 `Content-Security-Policy`、`X-Content-Type-Options`、`X-Frame-Options`、`Referrer-Policy`、`Permissions-Policy`、`Cross-Origin-Resource-Policy`、`Cache-Control: no-store` 等响应头；关闭 `server_tokens` 与 `X-Powered-By`。
  - 默认 `CORS_ORIGIN` 为空，仅同源通过 nginx 访问；只有显式配置的来源才会获得 CORS 允许头。
  - nginx 用 `$remote_addr` 覆盖 `X-Forwarded-For`，后端日志与限流使用真实客户端 IP。
  - API 请求体限制 32KB，nginx 限制 64KB。
- **输入与权限**：HTTP / Socket.IO 输入均做类型与范围检查；牌谱 / 回放仅参与者或管理员可读；行为日志普通用户只能看自己。

## 3. 已知限制（非公网硬化范围）

- 限流与登录失败计数保存在**单进程内存**中：重启后端会清零，也不能在多实例间共享。
- 没有普通用户的改密 / 找回密码 / 邮箱验证流程；管理员密码通过 `.env` 轮换。
- 没有 HTTPS 内置终止；默认 HTTP 仅建议在可信私有网络使用。
- 房间与进行中的对局为内存态，后端重启会丢失未完成对局（已完成牌谱与账号仍在 MySQL）。
- 行为日志与回放快照没有自动保留策略；长期运行请自行备份 / 清理。
- 依赖镜像来自配置的镜像源；开源分发前请按所在环境执行依赖审计与更新。

## 4. 报告问题

如发现安全问题，请优先通过项目仓库的私有安全渠道或维护者私下联系，不要在公开 Issue 中直接附带可复现的攻击细节或真实部署凭据。
