#!/usr/bin/env node
/**
 * scripts/lib/child-output.mjs
 * ------------------------------------------------------------------
 * 跑子进程并拿到它的输出与退出码，用于「命名管道不可用」的沙箱。
 *
 * 为什么需要：受限沙箱在 Windows 下禁止受限进程开命名管道，而 Node 的
 * child_process 只要用默认 stdio:'pipe'（传 encoding 就会走它）子进程一启动
 * 就 EPERM，返回 status=null —— 那不是「测试失败」，是「根本没跑」。历史上
 * 这会把 50+ 项预检一次性变成假失败，然后为了拿真实结果去要完全权限。
 *
 * 于是：管道可用就用管道（CI / Linux / 非受限会话行为完全不变），管道返回
 * spawn 错误时退回把 stdout/stderr 重定向到临时文件再读回来 —— 退出码与输出
 * 语义等价，只是不再区分 stdout / stderr 两路（调用方都只关心"把失败原因打印出来"）。
 *
 * 两个刻意不处理的限制（现有调用方都不触发）：fallback 对**任何** spawn 错误生效，
 * 不止命名管道 EPERM（ENOENT 会白跑一次，但本来也起不来）；`options.stdio` 与
 * `options.input` 在回退分支被重定向覆盖 —— 需要它们的调用方不该用本函数。
 */
import { spawnSync } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * @param {string} file 可执行文件
 * @param {string[]} args 参数
 * @param {object} [options] spawnSync 选项；encoding / stdio 由本函数接管
 * @returns {{status: number|null, stdout: string, stderr: string, error?: Error}}
 */
export function runCaptured(file, args, options = {}) {
  const piped = spawnSync(file, args, { ...options, encoding: "utf8" });
  if (!piped.error) return piped;

  const dir = mkdtempSync(path.join(os.tmpdir(), "dsh-child-"));
  const outFile = path.join(dir, "stdout.log");
  const errFile = path.join(dir, "stderr.log");
  try {
    const outFd = openSync(outFile, "w");
    const errFd = openSync(errFile, "w");
    let redirected;
    try {
      redirected = spawnSync(file, args, { ...options, stdio: ["ignore", outFd, errFd] });
    } finally {
      closeSync(outFd);
      closeSync(errFd);
    }
    return {
      status: redirected.status,
      stdout: readFileSync(outFile, "utf8"),
      stderr: readFileSync(errFile, "utf8"),
      error: redirected.error,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
