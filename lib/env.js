/**
 * ESP-IDF 本机环境探测与 idf.py 命令构造。
 *
 * 探测顺序：显式 config.idfPath → 环境变量 IDF_PATH → Espressif 安装器
 * 的 esp_idf.json（idfSelectedId 指向的已安装版本）。命中结果会缓存，
 * 配置变化时缓存键随之变化。
 */
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { HarnessError } from '@deepseek-ai/dsh-llm'

/** 环境不可用：属于预期失败，带稳定 code 供上层分类。 */
export class EspIdfEnvironmentError extends HarnessError {
  constructor(message) {
    super(message, 'ESP_IDF_ENV_NOT_FOUND')
    this.name = 'EspIdfEnvironmentError'
  }
}

const INSTALLER_CONFIG = 'esp_idf.json'

/** 安装器配置候选位置，本机安装路径作为兜底候选之一。 */
function installerCandidates(config) {
  const candidates = []
  if (config.installerConfig) candidates.push(config.installerConfig)
  if (config.idfToolsPath) candidates.push(path.join(config.idfToolsPath, INSTALLER_CONFIG))
  if (process.env.IDF_TOOLS_PATH) {
    candidates.push(path.join(process.env.IDF_TOOLS_PATH, INSTALLER_CONFIG))
  }
  candidates.push('C:/Espressif/esp_idf.json')
  candidates.push('D:/esp32/espreif/Espressif/esp_idf.json')
  return candidates
}

/** 校验并补全一份环境描述；缺关键文件时立即报出具体路径。 */
function toEnvironment(idfPath, extra = {}) {
  const normalized = path.resolve(idfPath)
  const idfPy = path.join(normalized, 'tools', 'idf.py')
  if (!fs.existsSync(idfPy)) {
    throw new EspIdfEnvironmentError(`不是有效的 ESP-IDF 目录（缺少 tools/idf.py）：${normalized}`)
  }
  const exportScript = path.join(normalized, process.platform === 'win32' ? 'export.bat' : 'export.sh')
  if (!fs.existsSync(exportScript)) {
    throw new EspIdfEnvironmentError(`ESP-IDF 环境脚本不存在：${exportScript}`)
  }
  return { idfPath: normalized, exportScript, ...extra }
}

/** 从 Espressif 安装器配置读取当前选中的 IDF。 */
function fromInstaller(file) {
  let parsed
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    throw new EspIdfEnvironmentError(`无法解析 ${file}：${error.message}`)
  }
  const installed = parsed.idfInstalled ?? {}
  const selectedId = parsed.idfSelectedId ?? Object.keys(installed)[0]
  const selected = installed[selectedId]
  if (!selected?.path) return undefined
  return toEnvironment(selected.path, {
    idfVersion: selectedId,
    idfToolsPath: parsed.idfToolsPath,
    pythonPath: selected.python,
    source: file,
  })
}

function resolveEnvironment(config) {
  if (config.idfPath) {
    return toEnvironment(config.idfPath, { idfToolsPath: config.idfToolsPath, source: 'config.idfPath' })
  }
  if (process.env.IDF_PATH) {
    // 卸载旧版本后 IDF_PATH 常会残留并指向已删除目录，此时继续探测安装器配置。
    try {
      return toEnvironment(process.env.IDF_PATH, {
        idfToolsPath: process.env.IDF_TOOLS_PATH,
        source: 'IDF_PATH',
      })
    } catch {}
  }
  for (const candidate of installerCandidates(config)) {
    if (!fs.existsSync(candidate)) continue
    const found = fromInstaller(candidate)
    if (found) return found
  }
  throw new EspIdfEnvironmentError(
    '未找到 ESP-IDF 环境。请设置环境变量 IDF_PATH，或在插件 config 中配置 idfPath / idfToolsPath。',
  )
}

let cachedKey
let cachedEnv

/** 获取（并缓存）当前插件配置对应的 ESP-IDF 环境。 */
export function getEnvironment(config = {}) {
  const key = JSON.stringify([config.idfPath, config.idfToolsPath, config.installerConfig])
  if (cachedEnv === undefined || cachedKey !== key) {
    cachedEnv = resolveEnvironment(config)
    cachedKey = key
  }
  return cachedEnv
}

/** cmd.exe 参数转义：仅对含空白或 shell 元字符的参数加引号。 */
function quoteArg(value) {
  const text = String(value)
  if (text.length > 0 && !/[\s"&|<>^]/.test(text)) return text
  return `"${text.replace(/"/g, '\\"')}"`
}

/**
 * 构造一条先加载 ESP-IDF 环境、再执行 idf.py 的 shell 调用。
 * @param env getEnvironment 的结果
 * @param args idf.py 的参数数组，例如 ['-C', project, 'build']
 */
export function idfCommand(env, args) {
  const argLine = args.map(quoteArg).join(' ')
  if (process.platform === 'win32') {
    // cmd /s /c 需要整条命令再包一层引号，且必须跳过 Node 的 MSVC 参数转义，
    // 否则 export.bat 路径两侧的引号会被转成 \" 而被 cmd 误解析。
    const line = `chcp 65001 >nul && call "${env.exportScript}" >nul && idf.py ${argLine}`
    return {
      command: process.env.ComSpec ?? 'cmd.exe',
      args: ['/d', '/s', '/c', `"${line}"`],
      verbatim: true,
      // export.bat 检测到 MSYSTEM（从 git-bash 等 MSYS shell 继承）会直接退出，
      // 必须清除，否则 idf.py 不会进入 PATH。
      env: { ...process.env, MSYSTEM: undefined },
      display: `idf.py ${argLine}`,
    }
  }
  return {
    command: 'bash',
    args: ['-c', `. "${env.exportScript}" >/dev/null && idf.py ${argLine}`],
    display: `idf.py ${argLine}`,
  }
}