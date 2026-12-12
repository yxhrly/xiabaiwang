package xiabaiwang;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Deque;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ThreadLocalRandom;

/**
 * 房间与游戏状态机。
 *
 * 阶段：lobby -> read -> explain -> accuse -> reveal -> (下一轮) / final
 *
 * 规则依据见仓库根目录 RULES.md：
 *  - 全场同一个词；老实人知道词义，瞎掰人现场编，大聪明（公开）负责指认老实人。
 *  - 指认对：大聪明 +scoreRight、老实人 +scoreRight；指认错：被指认的瞎掰人 +scoreWrong。
 *  - 黄牌「净他喵扯淡」：打中瞎掰人 -> 该玩家 -1、大聪明 +1；打中老实人 -> 大聪明 -3。
 */
public final class Room {

    public static final int MIN_PLAYERS = 3;
    public static final int MAX_PLAYERS = 9;

    static final int WARN_PENALTY = 1;   // 瞎掰人吃黄牌扣分
    static final int WARN_REWARD = 1;   // 大聪明黄牌命中奖励
    static final int WARN_WRONG = 3;    // 大聪明黄牌冤枉老实人扣分
    static final int EXPLAIN_MAX = 40;  // 解释字数上限

    public static final class Player {
        public final int id;
        public final String name;
        public final String token;
        public int score;
        public int delta;          // 本轮增减分（揭晓时展示）
        public boolean ready;      // read 阶段点过「看好了」
        public boolean explained;  // explain 阶段已提交解释
        public String explanation = "";
        public boolean warned;     // 本轮吃了黄牌
        public long lastSeen;

        Player(int id, String name, String token) {
            this.id = id;
            this.name = name;
            this.token = token;
            this.lastSeen = System.currentTimeMillis();
        }
    }

    public static final class Settings {
        public int totalRounds = 5;
        public int scoreRight = 2;
        public int scoreWrong = 2;
        public boolean warnEnabled = true;
        public String chiefMode = "random"; // random | rotate
        public boolean offlineMode = false; // 线下协同：看词义/讨论阶段，不打字
    }

    public final String code;
    public final String hostToken;
    public final long createdAt = System.currentTimeMillis();
    public long updatedAt = System.currentTimeMillis();
    public long hostLastSeen = System.currentTimeMillis();

    public String phase = "lobby";
    public String notice; // offline-reassign banner
    public long timerEndsAt = 0; // 线下协同同步倒计时（epoch ms，0=未设置）
    public int roundIdx = 0;
    public final Settings settings = new Settings();
    public final List<Player> players = new ArrayList<>();

    public WordBook.Word word;
    public Integer chiefId;
    public Integer honestId;
    public Integer accusedId;
    public Integer warnTargetId;
    public boolean warnUsed;
    private int chiefCursor = 0;   // 轮换模式游标
    private final Deque<Integer> deck = new ArrayDeque<>();     // 本局词牌库（洗过的下标）
    private final Set<String> usedWords = new HashSet<>();       // 本局已用过的词：局内绝不重复

    private final WordBook book;

    Room(String code, String hostToken, WordBook book) {
        this.code = code;
        this.hostToken = hostToken;
        this.book = book;
    }

    /* ---------------- 工具 ---------------- */

    public Player byId(int id) {
        for (Player p : players) if (p.id == id) return p;
        return null;
    }

    public Player byToken(String token) {
        for (Player p : players) if (p.token.equals(token)) return p;
        return null;
    }

    public Player chief() {
        return chiefId == null ? null : byId(chiefId);
    }

    public Player honest() {
        return honestId == null ? null : byId(honestId);
    }

    void touch() {
        updatedAt = System.currentTimeMillis();
    }

    private static <T> void shuffle(List<T> list) {
        Collections.shuffle(list, ThreadLocalRandom.current());
    }

    /* ---------------- 回合流转 ---------------- */

    /** 从牌库取词：一局（含换题）之内保证不重复；牌库抽空自动回洗。 */
    private WordBook.Word nextWord() {
        for (;;) {
            if (deck.isEmpty()) {
                List<Integer> idx = new ArrayList<>();
                for (int i = 0; i < book.size(); i++) idx.add(i);
                shuffle(idx);
                deck.addAll(idx);
            }
            WordBook.Word w = book.at(deck.pop());
            if (!usedWords.add(w.w)) continue; // 回洗后撞上本局已用过的词，跳过
            return w;
        }
    }

    /** 开始新一轮：抽词（局内不重复）、指定大聪明与老实人。 */
    public void startRound() {
        word = nextWord();
        notice = null;
        timerEndsAt = 0;
        int n = players.size();

        int chiefIdx;
        if ("rotate".equals(settings.chiefMode)) {
            chiefIdx = Math.floorMod(chiefCursor, n);
            chiefCursor++;
        } else {
            chiefIdx = ThreadLocalRandom.current().nextInt(n);
        }
        chiefId = players.get(chiefIdx).id;

        List<Player> rest = new ArrayList<>();
        for (Player p : players) if (p.id != chiefId) rest.add(p);
        honestId = rest.get(ThreadLocalRandom.current().nextInt(rest.size())).id;

        accusedId = null;
        warnTargetId = null;
        warnUsed = false;
        for (Player p : players) {
            p.ready = false;
            p.explained = false;
            p.explanation = "";
            p.warned = false;
            p.delta = 0;
        }
        phase = "read";
        touch();
    }

    private List<Player> explainers() {
        List<Player> out = new ArrayList<>();
        for (Player p : players) if (chiefId == null || p.id != chiefId) out.add(p);
        return out;
    }
    /* ---------------- offline detection (6s no heartbeat = offline) ---------------- */

    boolean isOnline(Player p) {
        return System.currentTimeMillis() - p.lastSeen < 6000;
    }

    public boolean allOnline() {
        for (Player p : players) if (!isOnline(p)) return false;
        return true;
    }

    private List<Player> onlinePlayers() {
        List<Player> out = new ArrayList<>();
        for (Player p : players) if (isOnline(p)) out.add(p);
        return out;
    }

    void checkOffline() {
        if (!"read".equals(phase) && !"explain".equals(phase) && !"accuse".equals(phase)) return;
        Player c = chief();
        Player h = honest();
        boolean chiefOff = c != null && !isOnline(c);
        boolean honestOff = h != null && !isOnline(h);
        if (!chiefOff && !honestOff) return;
        List<Player> pool = onlinePlayers();
        if (pool.size() < 2) {
            notice = "重要身份玩家离线，等待其回来后重新发身份";
            return;
        }
        reassignRoles(pool);
    }

    private void reassignRoles(List<Player> pool) {
        Player chiefP = pool.get(ThreadLocalRandom.current().nextInt(pool.size()));
        List<Player> rest = new ArrayList<>();
        for (Player p : pool) if (p.id != chiefP.id) rest.add(p);
        Player honestP = rest.get(ThreadLocalRandom.current().nextInt(rest.size()));
        StringBuilder gone = new StringBuilder();
        for (Player p : players) {
            if (!isOnline(p)) {
                if (gone.length() > 0) gone.append(",");
                gone.append(p.name);
            }
        }
        chiefId = chiefP.id;
        honestId = honestP.id;
        accusedId = null;
        warnTargetId = null;
        warnUsed = false;
        for (Player p : players) {
            p.ready = false; p.explained = false; p.explanation = ""; p.warned = false; p.delta = 0;
        }
        phase = "read";
        notice = gone + " 离线，已重新分配身份（词不变，请重新看词）";
    }

    private boolean allReady() {
        for (Player p : players) if (isOnline(p) && !p.ready) return false;
        return true;
    }

    private boolean allExplained() {
        for (Player p : explainers()) if (isOnline(p) && !p.explained) return false;
        return true;
    }

    /** 玩家完成动作后尝试推进阶段（read 全就绪 / explain 全交卷）。 */
    public boolean forceAdvanceReady() {
        return advanceIfReady();
    }

    /** read 阶段：全部就绪 -> explain（线下协同 -> meaning）。 */
    private boolean advanceIfReady() {
        if ("read".equals(phase) && allReady()) {
            phase = settings.offlineMode ? "meaning" : "explain";
            notice = null;
            touch();
            return true;
        }
        if ("explain".equals(phase) && allExplained()) {
            phase = "accuse";
            notice = null;
            touch();
            return true;
        }
        return false;
    }

    /** 主设备强制推进：线下协同阶段（meaning->discuss->下一轮）与 read/explain 补全。 */
    public boolean forceAdvance() {
        if ("meaning".equals(phase)) {
            phase = "discuss";
            notice = null;
            touch();
            return true;
        }
        if ("discuss".equals(phase)) {
            roundIdx++;
            startRound();
            return true;
        }
        if ("read".equals(phase)) {
            players.forEach(p -> p.ready = true);
        } else if ("explain".equals(phase)) {
            for (Player p : explainers()) {
                if (!p.explained) {
                    p.explained = true;
                    p.explanation = "（没想好，跳过）";
                }
            }
        } else {
            return false;
        }
        return advanceIfReady();
    }

    /** 主设备「换一题并重抽身份」（仅 read 阶段）。 */
    public boolean reroll() {
        if (!"read".equals(phase)) return false;
        startRound();
        return true;
    }

    /** 大聪明指认老实人 -> 结算 -> reveal。 */
    public boolean accuse(int targetId) {
        if (!"accuse".equals(phase) || chiefId == null) return false;
        if (targetId == chiefId) return false;
        Player target = byId(targetId);
        if (target == null) return false;
        accusedId = targetId;
        scoreRound();
        phase = "reveal";
        touch();
        return true;
    }

    private void scoreRound() {
        Player chief = chief();
        Player honest = honest();
        Player accused = byId(accusedId == null ? -1 : accusedId);

        if (accusedId != null && accusedId.equals(honestId)) {
            chief.delta += settings.scoreRight;
            honest.delta += settings.scoreRight;
        } else if (accused != null) {
            accused.delta += settings.scoreWrong;
        }

        if (settings.warnEnabled && warnUsed && warnTargetId != null) {
            Player target = byId(warnTargetId);
            if (target == null) return;
            if (honestId != null && target.id == honestId) {
                chief.delta -= WARN_WRONG;
            } else {
                target.delta -= WARN_PENALTY;
                chief.delta += WARN_REWARD;
            }
            target.warned = true;
        }

        for (Player p : players) p.score += p.delta;
    }

    /* ---------------- 动作 ---------------- */

    public String submitExplain(Player p, String text) {
        if (!"explain".equals(phase)) return "现在不是写解释阶段";
        if (chiefId != null && p.id == chiefId) return "大聪明这一轮不解释，负责听和指认";
        if (p.explained) return "你已经掰完了";
        String t = text == null ? "" : text.replaceAll("\\p{Cntrl}", "").trim();
        if (t.isEmpty()) return "不能交白卷，随便掰一个！";
        if (t.length() > EXPLAIN_MAX) return "太长了，" + EXPLAIN_MAX + " 字以内";
        p.explanation = t;
        p.explained = true;
        advanceIfReady();
        touch();
        return null;
    }

    public String useWarn(Player p, int targetId) {
        if (!"accuse".equals(phase)) return "现在还不能出黄牌";
        if (chiefId == null || p.id != chiefId) return "只有大聪明能出黄牌";
        if (!settings.warnEnabled) return "本局关闭了黄牌";
        if (warnUsed) return "每轮只能出一次黄牌";
        if (targetId == chiefId) return "不能对自己出黄牌";
        Player target = byId(targetId);
        if (target == null) return "目标不存在";
        warnTargetId = targetId;
        warnUsed = true;
        touch();
        return null;
    }

    public String accuseAction(Player p, int targetId) {
        if (!"accuse".equals(phase)) return "现在还不能指认";
        if (chiefId == null || p.id != chiefId) return "只有大聪明才能指认老实人";
        if (accusedId != null) return "你已经指认过了";
        if (!accuse(targetId)) return "指认对象无效";
        return null;
    }

    public void nextRound() {
        roundIdx++;
        if (roundIdx >= settings.totalRounds) {
            phase = "final";
        } else {
            startRound();
        }
        touch();
    }

    public void restart() {
        roundIdx = 0;
        chiefCursor = 0;
        deck.clear();
        usedWords.clear();
        for (Player p : players) {
            p.score = 0;
            p.delta = 0;
            p.ready = false;
            p.explained = false;
            p.explanation = "";
            p.warned = false;
        }
        chiefId = null;
        honestId = null;
        accusedId = null;
        warnTargetId = null;
        warnUsed = false;
        word = null;
        phase = "lobby";
        touch();
    }

    /* ---------------- 状态下发 ---------------- */

    private static Map<String, Object> obj() {
        return new LinkedHashMap<>();
    }

    private Map<String, Object> wordObj() {
        Map<String, Object> w = obj();
        w.put("w", word == null ? "" : word.w);
        w.put("p", word == null ? "" : word.p);
        return w;
    }

    private String roleOf(int playerId) {
        if (playerId == chiefId) return "chief";
        if (playerId == honestId) return "honest";
        return "bluffer";
    }

    /**
     * @param role     "host" 或 "player"
     * @param playerId 玩家视角时为该玩家 id；主设备为 null
     */
    public Map<String, Object> buildState(String role, Integer playerId) {
        checkOffline(); // 状态生成前先做离线检测（重要身份离线会触发重抽）
        boolean isHost = "host".equals(role);
        Map<String, Object> s = obj();
        s.put("roomCode", code);
        s.put("phase", phase);
        s.put("roundIdx", roundIdx);
        s.put("totalRounds", settings.totalRounds);
        s.put("role", role);
        s.put("minPlayers", MIN_PLAYERS);
        s.put("maxPlayers", MAX_PLAYERS);

        Map<String, Object> st = obj();
        st.put("totalRounds", settings.totalRounds);
        st.put("scoreRight", settings.scoreRight);
        st.put("scoreWrong", settings.scoreWrong);
        st.put("warnEnabled", settings.warnEnabled);
        st.put("chiefMode", settings.chiefMode);
        s.put("settings", st);

        long now = System.currentTimeMillis();
        List<Object> plist = new ArrayList<>();
        for (Player p : players) {
            Map<String, Object> o = obj();
            o.put("id", p.id);
            o.put("name", p.name);
            o.put("score", p.score);
            o.put("online", now - p.lastSeen < 6000);
            o.put("isMe", playerId != null && p.id == playerId);
            o.put("ready", p.ready);
            o.put("explained", p.explained);
            boolean revealRoles = "reveal".equals(phase) || "final".equals(phase);
            if (revealRoles) o.put("role", roleOf(p.id));
            if (isHost || "reveal".equals(phase) || "final".equals(phase)) o.put("delta", p.delta);
            plist.add(o);
        }
        s.put("players", plist);

        // 进度：read 缺几人点「看好了」，explain 缺几人没掰完
        int pending = 0;
        if ("read".equals(phase)) {
            for (Player p : players) if (isOnline(p) && !p.ready) pending++;
        } else if ("explain".equals(phase)) {
            for (Player p : explainers()) if (isOnline(p) && !p.explained) pending++;
        }
        s.put("pending", pending);

        if (!"lobby".equals(phase) && !"final".equals(phase) && word != null) {
            Map<String, Object> wobj = wordObj();
            if ("meaning".equals(phase) || "discuss".equals(phase)) wobj.put("m", word.m);
            s.put("word", wobj); // public display never gets the real meaning (reveal carries it)
        }
        // chief identity is public; honest only revealed at reveal/final
        s.put("chiefId", chiefId);
        if (notice != null) s.put("notice", notice);
        if (timerEndsAt > 0) s.put("timerEndsAt", timerEndsAt);
        s.put("accusedId", accusedId);
        s.put("warnUsed", warnUsed);
        s.put("warnEnabled", settings.warnEnabled);

        /* 玩家私有视角 */
        if (!isHost) {
            Player me = byId(playerId == null ? -1 : playerId);
            if (me != null && !"lobby".equals(phase)) {
                Map<String, Object> m = obj();
                m.put("id", me.id);
                m.put("name", me.name);
                m.put("role", roleOf(me.id));
                m.put("word", wordObj());
                m.put("meaning", "honest".equals(roleOf(me.id)) && word != null ? word.m : null);
                m.put("explanation", me.explanation);
                m.put("explained", me.explained);
                m.put("warned", me.warned);
                s.put("me", m);
            }
        }

        /* 解释列表 */
        boolean showEntries = "accuse".equals(phase)
                || ("explain".equals(phase) && isHost);
        if (showEntries) {
            List<Object> entries = new ArrayList<>();
            for (Player p : explainers()) {
                if (!p.explained && !"accuse".equals(phase)) continue;
                Map<String, Object> e = obj();
                e.put("id", p.id);
                e.put("name", p.name);
                e.put("explanation", p.explanation);
                e.put("isMe", playerId != null && p.id == playerId);
                entries.add(e);
            }
            s.put("entries", entries);
        }

        /* 大聪明：黄牌可用性 */
        if (!isHost && me_isChief(playerId)) {
            s.put("canWarn", "accuse".equals(phase) && settings.warnEnabled && !warnUsed);
        }

        /* 揭晓 */
        if ("reveal".equals(phase)) {
            Map<String, Object> r = obj();
            Map<String, Object> rw = wordObj();
            rw.put("m", word == null ? "" : word.m);
            r.put("word", rw);
            r.put("chiefId", chiefId);
            r.put("honestId", honestId);
            r.put("accusedId", accusedId);
            r.put("warnTargetId", warnTargetId);
            r.put("warnUsed", warnUsed);
            r.put("warnEnabled", settings.warnEnabled);
            r.put("result", accusedId != null && accusedId.equals(honestId) ? "right" : "wrong");
            List<Object> entries = new ArrayList<>();
            for (Player p : players) {
                Map<String, Object> e = obj();
                e.put("id", p.id);
                e.put("name", p.name);
                e.put("role", roleOf(p.id));
                e.put("explanation", p.explanation);
                e.put("delta", p.delta);
                e.put("score", p.score);
                e.put("accused", accusedId != null && p.id == accusedId);
                e.put("warned", p.warned);
                entries.add(e);
            }
            r.put("entries", entries);
            s.put("reveal", r);
        }

        /* 最终榜 */
        if ("final".equals(phase)) {
            List<Player> sorted = new ArrayList<>(players);
            sorted.sort((a, b) -> b.score - a.score);
            int top = sorted.isEmpty() ? 0 : sorted.get(0).score;
            List<Object> lb = new ArrayList<>();
            List<Object> winners = new ArrayList<>();
            for (Player p : sorted) {
                Map<String, Object> o = obj();
                o.put("name", p.name);
                o.put("score", p.score);
                lb.add(o);
                if (p.score == top) winners.add(p.name);
            }
            s.put("leaderboard", lb);
            s.put("winners", winners);
        }

        return s;
    }

    private boolean me_isChief(Integer playerId) {
        return playerId != null && playerId.equals(chiefId);
    }
}
