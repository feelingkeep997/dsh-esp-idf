/**
 * 子进程执行：捕获输出、保留尾部、支持超时与 AbortSignal 取消。
 * 所有长输出只保留尾部 maxOutputBytes，避免把整份构建日志塞进模型上下文。
 */
import { spawn } from 'node:child_process'
import process from 'node:process'

/** Windows 需要 taskkill 才能终止 cmd.exe 派生出的整棵编译进程树。 */
function killTree(child) {
  if (child.pid === undefined) return
  if (process.platform === 'win32') {
    const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true })
    killer.on('error', () => {})
    killer.unref()
    return
  }
  try {
    child.kill('SIGTERM')
  } catch {}
}

/** 追加输出并只保留尾部，返回是否发生过截断。 */
function appendTail(buffer, chunk, limit) {
  let next = buffer + chunk
  let truncated = next.length > limit
  if (truncated) next = next.slice(next.length - limit)
  return { text: next, truncated }
}

/**
 * @param command 可执行文件
 * @param args 参数数组
 * @param options { cwd, timeoutMs, signal, maxOutputBytes }
 * @returns { exitCode, timedOut, aborted, stdout, stderr, truncated, durationMs }
 */
export function runProcess(command, args, options = {}) {
  const { cwd, timeoutMs = 600000, signal, maxOutputBytes = 60000 } = options
  const startedAt = Date.now()
  return new Promise((resolve, reject) => {
    let child
    try {
      child = spawn(command, args, {
        cwd,
        windowsHide: true,
        env: options.env ?? process.env,
        windowsVerbatimArguments: options.verbatim === true,
      })
    } catch (error) {
      reject(error)
      return
    }
    let stdout = ''
    let stderr = ''
    let truncated = false
    let timedOut = false
    let aborted = false
    let settled = false

    const onAbort = () => {
      aborted = true
      killTree(child)
    }
    if (signal?.aborted) {
      onAbort()
    } else {
      signal?.addEventListener('abort', onAbort, { once: true })
    }

    const timer = setTimeout(() => {
      timedOut = true
      killTree(child)
    }, timeoutMs)

    child.stdout.on('data', (chunk) => {
      const next = appendTail(stdout, chunk.toString(), maxOutputBytes)
      stdout = next.text
      truncated = truncated || next.truncated
    })
    child.stderr.on('data', (chunk) => {
      const next = appendTail(stderr, chunk.toString(), maxOutputBytes)
      stderr = next.text
      truncated = truncated || next.truncated
    })
    child.on('error', (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      reject(error)
    })
    child.on('close', (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      resolve({
        exitCode: code,
        timedOut,
        aborted,
        stdout,
        stderr,
        truncated,
        durationMs: Date.now() - startedAt,
      })
    })
  })
}