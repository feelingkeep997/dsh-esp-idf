/**
 * dsh-esp-idf：把 ESP-IDF 的核心开发能力带进 DeepSeek Harness。
 *
 * - 面向模型：esp_idf_create_project / set_target / build / flash / monitor / clean
 * - 面向用户：/idf-create /idf-target /idf-build /idf-flash /idf-monitor /idf-clean
 *
 * commands 服务在某些 profile 中可能未组装，因此只把 tools 声明为硬依赖，
 * 命令在服务存在时才注册，保证工具在任何 profile 下都可用。
 */
import Schema from '@deepseek-ai/schemastery'
import { registerTools } from './lib/tools.js'
import { registerCommands } from './lib/commands.js'

export const name = 'esp-idf'
export const inject = ['tools']

/** 插件配置：ESP-IDF 路径与各阶段超时均可覆盖，不写死部署相关取值。 */
export const Config = Schema.object({
  idfPath: Schema.string().description('ESP-IDF 根目录（含 tools/idf.py）。留空则自动探测。'),
  idfToolsPath: Schema.string().description('Espressif 工具目录，用于定位 esp_idf.json。'),
  installerConfig: Schema.string().description('esp_idf.json 的完整路径。'),
  timeouts: Schema.object({
    build: Schema.number().default(900000).description('构建超时（毫秒）'),
    flash: Schema.number().default(300000).description('烧录超时（毫秒）'),
    monitor: Schema.number().default(15000).description('串口日志采集时长（毫秒）'),
    setTarget: Schema.number().default(300000).description('set-target 超时（毫秒）'),
    clean: Schema.number().default(180000).description('清理超时（毫秒）'),
  }).default({}),
})

export function apply(ctx, config = {}) {
  registerTools(ctx, config)
  registerCommands(ctx)
}