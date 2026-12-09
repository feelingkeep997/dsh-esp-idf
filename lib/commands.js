/**
 * 人类侧斜杠命令：把请求转成一条用户消息交给当前 Agent，
 * 由 Agent 调用同名 ESP-IDF 工具执行，构建报错也能顺带被模型分析。
 */
import { CommandDefinitionId } from '@deepseek-ai/dsh-commands/brand'
import { createUserMessage } from '@deepseek-ai/dsh-llm'

const COMMANDS = [
  {
    name: 'idf-create',
    description: '新建 ESP-IDF 工程（参数：父目录 工程名）',
    prompt: '请使用 esp_idf_create_project 工具新建 ESP-IDF 工程。用户输入：',
  },
  {
    name: 'idf-target',
    description: '设置芯片型号（参数：工程路径 芯片型号，如 esp32s3）',
    prompt: '请使用 esp_idf_set_target 工具设置芯片型号。用户输入：',
  },
  {
    name: 'idf-build',
    description: '构建 ESP-IDF 工程（参数：工程路径）',
    prompt: '请使用 esp_idf_build 工具构建工程；若失败，请定位报错并给出修复建议。用户输入：',
  },
  {
    name: 'idf-flash',
    description: '烧录固件到开发板（参数：工程路径 串口，如 COM5）',
    prompt: '请使用 esp_idf_flash 工具烧录固件。用户输入：',
  },
  {
    name: 'idf-monitor',
    description: '采集一段时间的串口日志（参数：工程路径 串口）',
    prompt: '请使用 esp_idf_monitor 工具采集串口日志并解读输出。用户输入：',
  },
  {
    name: 'idf-clean',
    description: '清理构建产物（参数：工程路径）',
    prompt: '请使用 esp_idf_clean 工具清理构建产物。用户输入：',
  },
]

/** 注册全部斜杠命令；返回是否成功注册。 */
export function registerCommands(ctx) {
  // Cordis 要求服务访问必须先 inject；commands 在部分 profile 中不存在，
  // 因此用 reflect 可选读取，拿不到就跳过命令注册。
  const commands = ctx.reflect?.get('commands', false)
  if (!commands) return false
  for (const command of COMMANDS) {
    commands.register({
      definitionId: CommandDefinitionId('dsh-esp-idf'),
      name: command.name,
      description: command.description,
      handler: async (invocation) => {
        const input = invocation.rawInput.trim() || '（未提供参数，请根据当前工作区推断，必要时先向我确认）'
        try {
          await invocation.agent.followup(createUserMessage({
            content: [{ type: 'text', text: `${command.prompt}${input}` }],
            source: { kind: 'user' },
          }))
          return { kind: 'success', text: `已交给 Agent 执行：${command.description}` }
        } catch (error) {
          return { kind: 'error', text: `无法派发命令：${error?.message ?? String(error)}` }
        }
      },
    })
  }
  return true
}