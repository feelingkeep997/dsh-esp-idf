/**
 * 面向模型的 ESP-IDF 工具：create_project / set_target / build / flash / monitor / clean。
 *
 * 约定：进程非零退出属于正常领域结果（ok=false + 输出），只有参数错误、
 * 环境缺失和取消才抛异常；长输出只把尾部交给模型。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import { getEnvironment, idfCommand } from './env.js'
import { runProcess } from './runner.js'

const TEMPLATE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'templates', 'template-app')
const MODEL_OUTPUT_LIMIT = 12000

/** 所有工具共享的规范返回结构。 */
const RESULT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ok: { type: 'boolean', required: true },
    action: { type: 'string', required: true },
    command: { type: 'string' },
    projectPath: { type: 'string' },
    exitCode: { type: 'integer' },
    timedOut: { type: 'boolean' },
    truncated: { type: 'boolean' },
    durationMs: { type: 'integer', required: true },
    output: { type: 'string', required: true },
  },
}

const PROJECT_PATH_PARAM = {
  type: 'string',
  required: true,
  description: 'Absolute path of the ESP-IDF project (folder containing the top-level CMakeLists.txt).',
}

const PORT_PARAM = {
  type: 'string',
  required: true,
  description: 'Serial port of the board, for example COM5 on Windows or /dev/ttyUSB0 on Linux.',
}

/** 只把输出尾部交给模型，并显式标注截断。 */
function tailForModel(text) {
  if (text.length <= MODEL_OUTPUT_LIMIT) return text
  return `[... 仅保留尾部 ${MODEL_OUTPUT_LIMIT} 字符 ...]\n${text.slice(text.length - MODEL_OUTPUT_LIMIT)}`
}

function renderResult(_args, value) {
  const status = value.ok ? '成功' : '失败'
  const seconds = (value.durationMs / 1000).toFixed(1)
  const head = `[esp-idf] ${value.action} ${status}，耗时 ${seconds}s`
    + (value.exitCode === undefined ? '' : `，退出码 ${value.exitCode}`)
    + (value.timedOut ? '（到达采集时限后停止）' : '')
  return [{ type: 'text', text: `${head}\n${value.output || '(无输出)'}` }]
}

const terminalCall = (title, description) => (args) => ({
  card: 'terminal',
  title: typeof title === 'function' ? title(args) : title,
  description,
  ...(args.projectPath ? { cwd: args.projectPath } : {}),
})

const terminalResult = (_args, result) => ({ card: 'generic', content: result.content })

function requireText(value, field) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ToolArgsError([`${field} 必须是非空字符串`])
  }
  return value.trim()
}

/** 校验工程目录真实存在，避免把构建跑在错误目录里。 */
function resolveProject(projectPath) {
  const resolved = path.resolve(requireText(projectPath, 'projectPath'))
  if (!fs.existsSync(path.join(resolved, 'CMakeLists.txt'))) {
    throw new ToolArgsError([`${resolved} 下没有 CMakeLists.txt，不是 ESP-IDF 工程根目录`])
  }
  return resolved
}

/** 统一的 idf.py 调用；取消时按约定直接传播 AbortError。 */
async function runIdf(config, exec, action, args, options = {}) {
  const projectPath = resolveProject(args.projectPath)
  const env = getEnvironment(config)
  const idfArgs = ['-C', projectPath, ...args.idfArgs]
  const cmd = idfCommand(env, idfArgs)
  const result = await runProcess(cmd.command, cmd.args, {
    cwd: projectPath,
    timeoutMs: options.timeoutMs,
    signal: exec.signal,
    verbatim: cmd.verbatim,
    env: cmd.env,
  })
  if (result.aborted) throw exec.signal?.reason ?? new DOMException('Aborted', 'AbortError')
  const output = tailForModel([result.stdout, result.stderr].filter(Boolean).join('\n').trim())
  const ok = options.timeoutMeansSuccess
    ? result.exitCode === 0 || result.timedOut
    : result.exitCode === 0 && !result.timedOut
  return {
    ok,
    action,
    command: cmd.display,
    projectPath,
    ...(result.exitCode === null ? {} : { exitCode: result.exitCode }),
    timedOut: result.timedOut,
    truncated: result.truncated,
    durationMs: result.durationMs,
    output: output || '(无输出)',
  }
}

/** 复制内置模板并替换工程名。 */
function createProject(args) {
  const startedAt = Date.now()
  const name = requireText(args.name, 'name')
  if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(name)) {
    throw new ToolArgsError([`工程名 ${name} 不合法：需以字母开头，只含字母、数字、下划线或连字符`])
  }
  const parentDir = path.resolve(requireText(args.parentDir, 'parentDir'))
  if (!fs.existsSync(parentDir) || !fs.statSync(parentDir).isDirectory()) {
    throw new ToolArgsError([`父目录不存在：${parentDir}`])
  }
  const projectPath = path.join(parentDir, name)
  if (fs.existsSync(projectPath) && fs.readdirSync(projectPath).length > 0) {
    throw new ToolArgsError([`目标目录已存在且非空：${projectPath}`])
  }
  fs.cpSync(TEMPLATE_DIR, projectPath, { recursive: true })
  const cmakePath = path.join(projectPath, 'CMakeLists.txt')
  const cmake = fs.readFileSync(cmakePath, 'utf8').replace('project(template-app)', `project(${name})`)
  fs.writeFileSync(cmakePath, cmake)
  return {
    ok: true,
    action: 'create_project',
    projectPath,
    durationMs: Date.now() - startedAt,
    output: `已创建 ESP-IDF 工程：${projectPath}\n下一步：esp_idf_set_target 设置芯片型号，然后 esp_idf_build 构建。`,
  }
}

/** 在 ctx.tools 上注册全部 ESP-IDF 工具。 */
export function registerTools(ctx, config) {
  const defaults = config.timeouts ?? {}
  const register = (definition) => ctx.tools.register(defineTool({
    output: { schema: RESULT_SCHEMA, render: renderResult },
    presentResult: terminalResult,
    ...definition,
  }))

  register({
    name: 'esp_idf_create_project',
    description: 'Create a new ESP-IDF project from the bundled template-app (CMakeLists.txt plus main/main.c).',
    parameters: {
      parentDir: { type: 'string', required: true, description: 'Existing directory that will contain the new project.' },
      name: { type: 'string', required: true, description: 'Project name; also used as the new folder name.' },
    },
    presentCall: terminalCall((args) => `new ESP-IDF project ${args.name}`, 'Create project from template'),
    async execute(args) {
      return createProject(args)
    },
  })

  register({
    name: 'esp_idf_set_target',
    description: 'Set the chip target of an ESP-IDF project (idf.py set-target). Clears previous build configuration.',
    parameters: {
      projectPath: PROJECT_PATH_PARAM,
      target: {
        type: 'string',
        required: true,
        description: 'Chip target such as esp32, esp32s3, esp32c3, esp32c6, esp32s2 or esp32h2.',
      },
    },
    presentCall: terminalCall((args) => `idf.py set-target ${args.target}`, 'Set chip target'),
    async execute(args, exec) {
      return runIdf(config, exec, 'set_target', {
        projectPath: args.projectPath,
        idfArgs: ['set-target', requireText(args.target, 'target')],
      }, { timeoutMs: defaults.setTarget ?? 300000 })
    },
  })

  register({
    name: 'esp_idf_build',
    description: 'Build an ESP-IDF project (idf.py build). Returns the tail of the compiler output and the exit code.',
    parameters: {
      projectPath: PROJECT_PATH_PARAM,
      timeoutMs: { type: 'number', description: 'Optional build timeout in milliseconds.' },
    },
    presentCall: terminalCall('idf.py build', 'Build ESP-IDF project'),
    async execute(args, exec) {
      return runIdf(config, exec, 'build', { projectPath: args.projectPath, idfArgs: ['build'] }, {
        timeoutMs: args.timeoutMs ?? defaults.build ?? 900000,
      })
    },
  })

  register({
    name: 'esp_idf_clean',
    description: 'Clean build artifacts of an ESP-IDF project; full=true also removes sdkconfig and build dependencies.',
    parameters: {
      projectPath: PROJECT_PATH_PARAM,
      full: { type: 'boolean', description: 'Use idf.py fullclean instead of clean.' },
    },
    presentCall: terminalCall('idf.py clean', 'Clean build artifacts'),
    async execute(args, exec) {
      return runIdf(config, exec, 'clean', {
        projectPath: args.projectPath,
        idfArgs: [args.full === true ? 'fullclean' : 'clean'],
      }, { timeoutMs: defaults.clean ?? 180000 })
    },
  })

  register({
    name: 'esp_idf_flash',
    description: 'Flash the built firmware to a board over a serial port (idf.py flash). Build first if needed.',
    parameters: {
      projectPath: PROJECT_PATH_PARAM,
      port: PORT_PARAM,
      baud: { type: 'number', description: 'Optional flash baud rate, for example 921600.' },
    },
    presentCall: terminalCall((args) => `idf.py -p ${args.port} flash`, 'Flash firmware to device'),
    async execute(args, exec) {
      const idfArgs = ['-p', requireText(args.port, 'port')]
      if (args.baud !== undefined) idfArgs.push('-b', String(args.baud))
      idfArgs.push('flash')
      return runIdf(config, exec, 'flash', { projectPath: args.projectPath, idfArgs }, {
        timeoutMs: defaults.flash ?? 300000,
      })
    },
  })

  register({
    name: 'esp_idf_monitor',
    description: 'Open the serial monitor for a bounded time and return the captured log; the monitor always exits '
      + 'when the duration elapses, so it never blocks the agent forever.',
    parameters: {
      projectPath: PROJECT_PATH_PARAM,
      port: PORT_PARAM,
      durationMs: { type: 'number', description: 'Capture duration in milliseconds, default 15000, max 120000.' },
    },
    presentCall: terminalCall((args) => `idf.py -p ${args.port} monitor`, 'Capture serial output'),
    async execute(args, exec) {
      const durationMs = args.durationMs ?? defaults.monitor ?? 15000
      if (!Number.isFinite(durationMs) || durationMs <= 0 || durationMs > 120000) {
        throw new ToolArgsError([`durationMs 需在 1~120000 之间，收到 ${JSON.stringify(args.durationMs)}`])
      }
      return runIdf(config, exec, 'monitor', {
        projectPath: args.projectPath,
        idfArgs: ['-p', requireText(args.port, 'port'), 'monitor'],
      }, { timeoutMs: durationMs, timeoutMeansSuccess: true })
    },
  })
}