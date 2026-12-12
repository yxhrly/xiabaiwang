// wordpack — 瞎掰王词库编译器
//
// 把人可编辑的词条文本（词|拼音|释义）编译成服务端读取的 words.json。
//
//   wordpack wordpacks/default.txt -o wordpacks/words.json
//   wordpack --check wordpacks/default.txt
//
// 输入格式（UTF-8，一行一个词条）：
//   打牙祭|dǎ yá jì|原指每逢初一十五吃肉，现泛指偶尔吃一顿好的
//   崴泥||比喻事情办砸了、搞糟了          ← 拼音可留空
//   # 井号开头是注释
//
// 仅依赖 C++17 标准库，无第三方依赖。

#include <cctype>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <iostream>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <vector>

namespace {

struct Word {
    std::string w;
    std::string p;
    std::string m;
};

std::string trim(const std::string& s) {
    size_t begin = 0;
    size_t end = s.size();
    while (begin < end && (s[begin] == ' ' || s[begin] == '\t' || s[begin] == '\r')) ++begin;
    while (end > begin && (s[end - 1] == ' ' || s[end - 1] == '\t' || s[end - 1] == '\r')) --end;
    return s.substr(begin, end - begin);
}

std::string jsonEscape(const std::string& in) {
    std::string out;
    out.reserve(in.size() + 8);
    for (unsigned char c : in) {
        switch (c) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\b': out += "\\b"; break;
            case '\f': out += "\\f"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (c < 0x20) {
                    char buf[8];
                    std::snprintf(buf, sizeof(buf), "\\u%04x", c);
                    out += buf;
                } else {
                    out += static_cast<char>(c);  // UTF-8 原样透传
                }
        }
    }
    return out;
}

// 按 '|' 切成最多 3 段（释义里可以含 '|'，多出来的并入最后一段）
std::vector<std::string> splitFields(const std::string& line) {
    std::vector<std::string> parts;
    size_t start = 0;
    while (parts.size() < 2) {
        size_t pos = line.find('|', start);
        if (pos == std::string::npos) break;
        parts.push_back(trim(line.substr(start, pos - start)));
        start = pos + 1;
    }
    parts.push_back(trim(line.substr(start)));
    return parts;
}

bool load(const std::string& path, std::vector<Word>& words, std::vector<std::string>& errors) {
    std::ifstream in(path, std::ios::binary);
    if (!in) {
        errors.push_back("cannot open input file: " + path);
        return false;
    }
    std::set<std::string> seen;
    std::string line;
    int lineNo = 0;
    while (std::getline(in, line)) {
        ++lineNo;
        if (!line.empty() && line.back() == '\r') line.pop_back();
        std::string t = trim(line);
        if (t.empty() || t[0] == '#') continue;

        std::vector<std::string> f = splitFields(t);
        // f = {w, p, m} 或 {w, m}（无拼音时两段）
        Word word;
        if (f.size() >= 3) {
            word.w = f[0];
            word.p = f[1];
            word.m = f[2];
        } else if (f.size() == 2) {
            word.w = f[0];
            word.m = f[1];
        }
        if (word.w.empty() || word.m.empty()) {
            errors.push_back("line " + std::to_string(lineNo) + ": need at least 词|释义 -> " + t);
            continue;
        }
        if (word.w.size() > 24) {
            errors.push_back("line " + std::to_string(lineNo) + ": word too long (>24 bytes) -> " + word.w);
            continue;
        }
        if (word.m.size() > 900) {
            errors.push_back("line " + std::to_string(lineNo) + ": meaning too long (>900 bytes)");
            continue;
        }
        if (!seen.insert(word.w).second) {
            errors.push_back("line " + std::to_string(lineNo) + ": duplicate word -> " + word.w);
            continue;
        }
        words.push_back(word);
    }
    if (words.empty()) errors.push_back("no valid entries found in " + path);
    return errors.empty();
}

void writeJson(const std::string& path, const std::vector<Word>& words) {
    std::ofstream out(path, std::ios::binary | std::ios::trunc);
    if (!out) {
        std::cerr << "wordpack: cannot write " << path << "\n";
        std::exit(1);
    }
    out << "[";
    for (size_t i = 0; i < words.size(); ++i) {
        if (i) out << ",";
        out << "{\"w\":\"" << jsonEscape(words[i].w)
            << "\",\"p\":\"" << jsonEscape(words[i].p)
            << "\",\"m\":\"" << jsonEscape(words[i].m) << "\"}";
    }
    out << "]\n";
}

void usage() {
    std::cerr
        << "wordpack - xiabaiwang word list compiler\n"
        << "usage:\n"
        << "  wordpack <input.txt> [-o output.json]   compile (default output: words.json)\n"
        << "  wordpack --check <input.txt>            validate only\n";
}

}  // namespace

int main(int argc, char** argv) {
    bool checkOnly = false;
    std::string input;
    std::string output = "words.json";

    for (int i = 1; i < argc; ++i) {
        std::string arg = argv[i];
        if (arg == "--check") {
            checkOnly = true;
        } else if (arg == "-o") {
            if (i + 1 >= argc) {
                usage();
                return 2;
            }
            output = argv[++i];
        } else if (arg == "-h" || arg == "--help") {
            usage();
            return 0;
        } else if (!arg.empty() && arg[0] == '-') {
            std::cerr << "wordpack: unknown option " << arg << "\n";
            usage();
            return 2;
        } else if (input.empty()) {
            input = arg;
        } else {
            usage();
            return 2;
        }
    }
    if (input.empty()) {
        usage();
        return 2;
    }

    std::vector<Word> words;
    std::vector<std::string> errors;
    load(input, words, errors);

    for (const auto& e : errors) std::cerr << "wordpack: error: " << e << "\n";
    if (!errors.empty()) return 1;

    if (checkOnly) {
        std::cout << "OK: " << words.size() << " entries in " << input << "\n";
        return 0;
    }

    writeJson(output, words);
    std::cout << "compiled " << words.size() << " entries -> " << output << "\n";
    return 0;
}
