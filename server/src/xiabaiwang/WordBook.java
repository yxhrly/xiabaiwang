package xiabaiwang;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/** 词库：读取 wordpacks/words.json（由 tools/wordpack 的 C++ 工具从词条文本编译生成）。 */
public final class WordBook {

    public static final class Word {
        public final String w; // 词语
        public final String p; // 拼音（可为空）
        public final String m; // 真实词义

        Word(String w, String p, String m) {
            this.w = w;
            this.p = p;
            this.m = m;
        }
    }

    private final List<Word> words = new ArrayList<>();

    public static WordBook load() {
        String file = System.getenv("WORDS_FILE");
        Path path = Paths.get(file == null || file.isEmpty() ? "wordpacks/words.json" : file);
        WordBook book = new WordBook();
        try {
            String text = new String(Files.readAllBytes(path), StandardCharsets.UTF_8);
            Object root = Json.parse(text);
            if (root instanceof List) {
                for (Object item : (List<?>) root) {
                    Map<String, Object> o = Json.asObj(item);
                    String w = Json.str(o, "w", "").trim();
                    String m = Json.str(o, "m", "").trim();
                    if (w.isEmpty() || m.isEmpty()) continue;
                    book.words.add(new Word(w, Json.str(o, "p", "").trim(), m));
                }
            }
        } catch (IOException | RuntimeException e) {
            System.err.println("[wordbook] failed to load " + path + ": " + e.getMessage());
        }
        if (book.words.isEmpty()) {
            // 兜底：保证服务永远能开起来
            book.words.add(new Word("瞎掰", "xiā bāi", "胡说八道，没有根据地乱说一通"));
            book.words.add(new Word("老实人", "lǎo shi rén", "诚实、不说谎的人"));
            book.words.add(new Word("大聪明", "dà cōng ming", "调侃语，指自以为很聪明的人"));
        }
        return book;
    }

    public int size() {
        return words.size();
    }

    /** 按洗牌后的下标取词（配合 Room 的牌库使用）。 */
    public Word at(int index) {
        return words.get(index);
    }

    /** 洗牌后抽取 n 个不重复的词；词库不足时允许重复补位。 */
    public List<Word> draw(int n) {
        List<Word> pool = new ArrayList<>(words);
        Collections.shuffle(pool);
        List<Word> out = new ArrayList<>(n);
        while (out.size() < n) {
            if (pool.isEmpty()) pool = new ArrayList<>(words);
            out.add(pool.remove(pool.size() - 1));
        }
        return out;
    }

    public Word random() {
        return draw(1).get(0);
    }
}
