#!/usr/bin/env node
'use strict';

/*
 * Render image-backed bootstrap.
 *
 * Render 的 Git 集成不接受极狐（jihulab.com）仓库。因此可以把本仓库作为 npm git
 * 依赖运行：
 *   npx --yes git+https://jihulab.com/XIAOhuo11/moonlit-garden.git#main
 * npx 会安装本包（以及运行时依赖 ws），再执行这里声明的 bin。
 * 这里只负责用普通入口启动自带的 server.js，保留原有的 PORT / SIGTERM 行为。
 */
const { spawn } = require('node:child_process');
const path = require('node:path');

const child = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
  stdio: 'inherit',
  env: process.env
});
let stopping = false;
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    if (stopping) return;
    stopping = true;
    try { child.kill(sig); } catch (_) {}
  });
}
child.on('error', err => {
  console.error('failed to start server:', err);
  process.exit(1);
});
child.on('exit', (code, signal) => {
  process.exit(code == null ? (signal ? 1 : 0) : code);
});
