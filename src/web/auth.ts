/**
 * @module web/auth
 * Web 控制台可选公网访问密码鉴权模块：
 * 仅在配置 WEB_PASSWORD 时生效，提供防爆破限流、HMAC-SHA256 会话 Cookie 签发/校验，
 * 以及带明文切换眼睛图标的独立登录页渲染。
 */
import crypto from 'node:crypto';
import type { Context, MiddlewareHandler } from 'hono';
import { getWebAuthPassword } from '../shared/utils.ts';
import type { MonitorDatabase } from '../storage/database.ts';

const SESSION_COOKIE_NAME = 'xhs_monitor_session';
const SESSION_MAX_AGE_SECONDS = 30 * 24 * 3600; // 30 天免重复登录
const RATE_LIMIT_WINDOW_MS = 10 * 60_000;
const RATE_LIMIT_MAX_FAILS = 10;

const failedAttemptsByIp = new Map<string, { count: number; resetAt: number }>();

function getOrCreateAuthSalt(db: MonitorDatabase): string {
  const existing = db.getMeta('web_auth_salt');
  if (existing && existing.length >= 16) return existing;
  const generated = crypto.randomBytes(24).toString('hex');
  db.setMeta('web_auth_salt', generated);
  return generated;
}

function signSessionToken(expUnixSec: number, password: string, salt: string): string {
  const payload = String(expUnixSec);
  const sig = crypto
    .createHmac('sha256', `${salt}:${password}`)
    .update(payload)
    .digest('hex');
  return `${payload}.${sig}`;
}

function verifySessionToken(
  token: string | undefined,
  password: string,
  salt: string
): boolean {
  if (!token || !password) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const exp = Number(parts[0]);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  const expected = signSessionToken(exp, password, salt);
  const a = Buffer.from(token, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * 使用常量时间摘要比对校验明文密码，防止时序侧信道泄露。
 */
export function verifyPlainPassword(input: string, expected: string): boolean {
  if (!expected) return true;
  const a = crypto.createHash('sha256').update(String(input || ''), 'utf8').digest();
  const b = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

function readCookie(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return undefined;
}

function getClientIp(c: Context): string {
  return (
    c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
    c.req.header('x-real-ip')?.trim() ||
    'unknown'
  );
}

function isHttpsRequest(c: Context): boolean {
  const proto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  if (proto === 'https') return true;
  return c.req.url.startsWith('https://');
}

/**
 * 签发有效期 30 天的 HttpOnly 会话 Set-Cookie 响应头（仅在 HTTPS 请求下附加 Secure 标记）。
 */
export function createSessionCookieHeader(c: Context, password: string, db: MonitorDatabase): string {
  const salt = getOrCreateAuthSalt(db);
  const exp = Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_SECONDS;
  const token = signSessionToken(exp, password, salt);
  const secureFlag = isHttpsRequest(c) ? '; Secure' : '';
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(
    token
  )}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MAX_AGE_SECONDS}${secureFlag}`;
}

/**
 * 生成用于退出登录的过期 Set-Cookie 清除响应头。
 */
export function clearSessionCookieHeader(c: Context): string {
  const secureFlag = isHttpsRequest(c) ? '; Secure' : '';
  return `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureFlag}`;
}

/**
 * 检查当前客户端 IP 是否触发登录失败频率限制（10 分钟内连续失败 10 次锁定）。
 */
export function checkLoginRateLimit(c: Context): { blocked: boolean; retryMinutes: number } {
  const ip = getClientIp(c);
  const now = Date.now();
  const rec = failedAttemptsByIp.get(ip);
  if (!rec || rec.resetAt <= now) return { blocked: false, retryMinutes: 0 };
  if (rec.count >= RATE_LIMIT_MAX_FAILS) {
    return { blocked: true, retryMinutes: Math.max(1, Math.ceil((rec.resetAt - now) / 60_000)) };
  }
  return { blocked: false, retryMinutes: 0 };
}

export function recordLoginFailure(c: Context): void {
  const ip = getClientIp(c);
  const now = Date.now();
  const rec = failedAttemptsByIp.get(ip);
  if (!rec || rec.resetAt <= now) {
    failedAttemptsByIp.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
  } else {
    rec.count++;
  }
}

export function clearLoginFailures(c: Context): void {
  failedAttemptsByIp.delete(getClientIp(c));
}

/**
 * 创建 Hono 全局访问密码鉴权中间件（未配置密码时零侵入自动放行；始终放行 /api/health 与登录路由）。
 */
export function createWebAuthMiddleware(db: MonitorDatabase): MiddlewareHandler {
  return async (c, next) => {
    const password = getWebAuthPassword();
    if (!password) {
      await next();
      return;
    }

    const reqPath = c.req.path;
    if (
      reqPath === '/api/health' ||
      reqPath === '/login' ||
      reqPath === '/api/auth/login' ||
      reqPath === '/api/auth/logout'
    ) {
      await next();
      return;
    }

    const token = readCookie(c.req.header('cookie'), SESSION_COOKIE_NAME);
    const salt = getOrCreateAuthSalt(db);
    if (verifySessionToken(token, password, salt)) {
      await next();
      return;
    }

    if (reqPath.startsWith('/api/') || reqPath.startsWith('/photos/')) {
      return c.json({ ok: false, error: '未登录或会话已过期，请重新输入访问密码' }, 401);
    }
    return c.redirect('/login', 302);
  };
}

/**
 * 渲染独立公网访问密码登录页 HTML。
 */
export function renderLoginPageHtml(): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>XHS Monitor · 登录</title>
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0; padding: 0; height: 100%;
      background: #08090a; color: #f7f8f8;
      font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      display: flex; align-items: center; justify-content: center;
      padding: 20px;
    }
    .card {
      width: 100%; max-width: 360px;
      background: #111216;
      border: 1px solid rgba(255, 255, 255, 0.1);
      border-radius: 12px;
      padding: 26px 24px;
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.65), inset 0 1px 0 rgba(255, 255, 255, 0.05);
    }
    .brand {
      display: flex; align-items: center; gap: 10px;
      margin-bottom: 18px;
    }
    .logo {
      width: 32px; height: 32px; border-radius: 8px;
      background: rgba(94, 106, 210, 0.18);
      border: 1px solid rgba(94, 106, 210, 0.45);
      color: #8b95f6;
      display: flex; align-items: center; justify-content: center;
      font-weight: 700; font-size: 14px;
    }
    h1 { margin: 0; font-size: 15px; font-weight: 600; letter-spacing: -0.01em; }
    .field { display: flex; flex-direction: column; gap: 8px; }
    label { font-size: 12px; color: #9a9fa8; }
    input {
      width: 100%; height: 36px; padding: 0 11px;
      border-radius: 7px;
      border: 1px solid rgba(255, 255, 255, 0.12);
      background: #08090a; color: #f7f8f8;
      font-size: 13px; font-family: inherit;
    }
    input:focus { outline: none; border-color: #5e6ad2; }
    .pwd-wrap { position: relative; display: flex; align-items: center; }
    .pwd-wrap input { padding-right: 36px; }
    .eye-btn {
      position: absolute; right: 5px; top: 50%; transform: translateY(-50%);
      margin: 0; width: 26px; height: 26px; padding: 0;
      border: none; border-radius: 5px; background: transparent;
      color: #8b919d; display: inline-flex; align-items: center; justify-content: center;
      cursor: pointer;
    }
    .eye-btn:hover { background: rgba(255, 255, 255, 0.08); color: #f7f8f8; }
    .eye-btn svg { width: 15px; height: 15px; }
    button.submit-btn {
      margin-top: 14px; width: 100%; height: 36px;
      border-radius: 7px; border: 1px solid rgba(255, 255, 255, 0.14);
      background: #5e6ad2; color: #fff;
      font-size: 13px; font-weight: 500; cursor: pointer;
      transition: background 0.12s;
    }
    button.submit-btn:hover:not(:disabled) { background: #6f7bf0; }
    button.submit-btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .err {
      margin-top: 10px; font-size: 12px; color: #e5484d;
      min-height: 16px;
    }
  </style>
</head>
<body>
  <form class="card" id="loginForm">
    <div class="brand">
      <div class="logo">X</div>
      <h1>XHS Monitor</h1>
    </div>
    <div class="field">
      <label for="pwd">访问密码</label>
      <div class="pwd-wrap">
        <input id="pwd" type="password" autocomplete="current-password" placeholder="输入控制台访问密码" autofocus required />
        <button type="button" class="eye-btn" id="togglePwdBtn" aria-label="显示密码" aria-pressed="false" title="显示密码">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
        </button>
      </div>
    </div>
    <button type="submit" class="submit-btn" id="submitBtn">进入控制台</button>
    <div class="err" id="errBox"></div>
  </form>
  <script>
    (function() {
      var eyeOpen = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
      var eyeOff = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';
      var toggleBtn = document.getElementById('togglePwdBtn');
      var pwdEl = document.getElementById('pwd');
      if (toggleBtn && pwdEl) {
        toggleBtn.addEventListener('click', function() {
          var showing = pwdEl.type === 'text';
          pwdEl.type = showing ? 'password' : 'text';
          toggleBtn.innerHTML = showing ? eyeOpen : eyeOff;
          toggleBtn.setAttribute('aria-pressed', showing ? 'false' : 'true');
          toggleBtn.setAttribute('aria-label', showing ? '显示密码' : '隐藏密码');
          toggleBtn.title = showing ? '显示密码' : '隐藏密码';
        });
      }
    })();
    document.getElementById('loginForm').addEventListener('submit', async function(e) {
      e.preventDefault();
      var btn = document.getElementById('submitBtn');
      var err = document.getElementById('errBox');
      var pwd = document.getElementById('pwd').value;
      btn.disabled = true;
      err.textContent = '';
      try {
        var res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: pwd })
        }).then(function(r) { return r.json(); });
        if (res.ok) {
          location.replace('/');
        } else {
          err.textContent = res.error || '密码错误';
        }
      } catch (ex) {
        err.textContent = '请求失败，请检查网络';
      } finally {
        btn.disabled = false;
      }
    });
  </script>
</body>
</html>`;
}
