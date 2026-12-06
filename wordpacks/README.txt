# 瞎掰王 · 自定义词库格式
#
# 一行一个词条，字段用半角竖线 `|` 分隔：
#   词语|拼音|真实词义
#
# - 拼音可留空：`词语||真实词义`
# - 以 `#` 开头的行是注释，会被忽略
# - 编译：用 tools/wordpack 下的 C++ 工具把本文件编译成 wordpacks/words.json
#     wordpack wordpacks/default.txt -o wordpacks/words.json
# - 服务端启动时读取 wordpacks/words.json（可用环境变量 WORDS_FILE 指定其它词库）
