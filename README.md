# dsh-esp-idf

把 ESP-IDF 的核心开发流程带进 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)：Agent 可以直接新建工程、设置芯片型号、构建、烧录、采集串口日志和清理构建产物。

## 能力

| Agent 工具 | 斜杠命令 | 作用 |
| --- | --- | --- |
| `esp_idf_create_project` | `/idf-create` | 新建 ESP-IDF 工程 |
| `esp_idf_set_target` | `/idf-target` | 设置芯片型号（如 `esp32s3`） |
| `esp_idf_build` | `/idf-build` | 构建工程，失败时由 Agent 分析报错 |
| `esp_idf_flash` | `/idf-flash` | 烧录固件到指定串口 |
| `esp_idf_monitor` | `/idf-monitor` | 采集一段时间串口日志并解读 |
| `esp_idf_clean` | `/idf-clean` | 清理构建产物 |

斜杠命令依赖当前 profile 的 `commands` 服务；工具本身在任何 profile 下都可用。

## 前置要求

- 本机已安装 ESP-IDF，并且 `idf.py` 可调用。
- 插件按以下顺序探测环境：`IDF_PATH` 环境变量 → Espressif 安装器的 `esp_idf.json` → 插件配置中的 `idfPath`。

## 安装

```bash
dsh plugin --profile web add github:feelingkeep997/dsh-esp-idf
```

重启 DeepSeek Harness 后生效。

## 配置

```yaml
idfPath: /path/to/esp-idf
idfToolsPath: /path/to/.espressif
installerConfig: /path/to/.espressif/esp_idf.json
timeouts:
  build: 900000
  flash: 300000
  monitor: 15000
  setTarget: 300000
  clean: 180000
```

全部字段可选，留空时自动探测或使用默认值（单位：毫秒）。

## 目录结构

```
index.js                 插件入口、Schema 配置
lib/tools.js             Agent 工具注册
lib/commands.js          斜杠命令注册
lib/env.js               ESP-IDF 环境探测
lib/runner.js            idf.py 进程执行
templates/template-app/  新建工程使用的模板
locale/                  中英文描述
cordis.patch.yml         插件组合配置
```

## License

MIT
