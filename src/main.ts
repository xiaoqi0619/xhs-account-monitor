/**
 * @module main
 * 小红书账号监控系统主入口：
 * 负责加载环境变量与本地配置、初始化 SQLite 数据库、拉起定时调度器与 Hono Web 控制台，
 * 并在退出信号到来时优雅关闭浏览器会话与数据库连接。
 */
import { exec } from 'node:child_process';
import { serve } from '@hono/node-server';
import { MonitorScheduler } from './engine/scheduler.ts';
import { ensureAllDirectories, PROJECT_ROOT, STORAGE_ROOT } from './shared/paths.ts';
import {
  getWebAuthPassword,
  isHeadlessServerEnv,
  loadConfig,
  loadDotEnvOnce,
  resolveDashboardBaseUrl,
} from './shared/utils.ts';
import { MonitorDatabase } from './storage/database.ts';
import { createWebApp } from './web/server.ts';

/**
 * 仅在本地桌面环境下自动用系统默认浏览器打开控制台地址；云端/无头模式自动跳过。
 */
function openBrowserUrl(url: string): void {
  if (
    process.argv.includes('--no-open') ||
    process.env.NO_OPEN === '1' ||
    isHeadlessServerEnv()
  ) {
    return;
  }
  if (process.platform === 'win32') {
    exec(`start "" "${url}"`);
  }
}

/**
 * 启动服务主流程：初始化存储目录、数据库、调度器与 HTTP 控制台，并注册 SIGINT/SIGTERM 清理钩子。
 */
async function bootstrap(): Promise<void> {
  loadDotEnvOnce();
  ensureAllDirectories();
  const config = loadConfig();
  const db = new MonitorDatabase();
  const scheduler = new MonitorScheduler(db, config);
  const app = createWebApp(db, scheduler);
  const hostname = String(process.env.HOST || '').trim() || undefined;
  const dashboardUrl = resolveDashboardBaseUrl(config);
  const isCloud = isHeadlessServerEnv() || hostname === '0.0.0.0';
  const hasWebPassword = Boolean(getWebAuthPassword());

  const server = serve(
    {
      fetch: app.fetch,
      port: config.port,
      ...(hostname ? { hostname } : {}),
    },
    (info) => {
      const localUrl = `http://localhost:${info.port}`;
      console.log('==============================================================');
      console.log(
        isCloud
          ? '  小红书监控系统 v2.0 已成功启动（云端服务模式）'
          : '  小红书监控系统 v2.0 已成功启动（本地模式，请保持本窗口开启）'
      );
      console.log(`  项目目录: ${PROJECT_ROOT}`);
      console.log(`  本地存储: ${STORAGE_ROOT}`);
      console.log(`  监听地址: ${hostname || '默认本地'} : ${info.port}`);
      console.log(`  Web控制台: ${dashboardUrl}`);
      console.log(
        `  公网访问密码锁: ${
          hasWebPassword ? '已开启（需输入 WEB_PASSWORD 登录）' : '未开启（仅本地访问建议）'
        }`
      );
      console.log('==============================================================');
      if (!isCloud) {
        openBrowserUrl(localUrl);
      }
    }
  );

  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      const localConsoleUrl = `http://localhost:${config.port}`;
      console.error(`\n[提示] 端口 ${config.port} 已被占用，说明监控系统可能已经在后台运行中！`);
      if (!isCloud) {
        console.error(`正在为您直接打开本地控制台网页: ${localConsoleUrl}\n`);
        openBrowserUrl(localConsoleUrl);
      }
      scheduler.stop();
      db.close();
      process.exit(0);
    }
    console.error('[服务异常]', err);
  });

  scheduler.start();

  const shutdown = () => {
    console.log('\n[系统] 正在安全关闭调度器与数据库连接...');
    scheduler.stop();
    server.close();
    db.close();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  console.error('[致命错误] 启动失败:', err);
  process.exit(1);
});
