package xiabaiwang;

import com.sun.net.httpserver.Headers;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.security.SecureRandom;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * 瞎掰王联机服务器（Java 21 标准库，无第三方依赖）。
 *
 *  - GET  /api/ping            健康检查（GitHub Pages 入口页用它探测服务器）
 *  - GET  /api/state?room&token 拉取当前房间状态
 *  - POST /api/create           创建房间（主设备）
 *  - POST /api/join             加入房间（玩家）
 *  - POST /api/action           游戏动作
 *  - 其余路径托管 public/ 下的前端静态文件
 */
public final class GameServer {

    private static final String ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    private static final int MAX_BODY = 16 * 1024;
    private static final long ROOM_IDLE_MS = 3L * 60 * 60 * 1000;
    private static final SecureRandom RNG = new SecureRandom();

    private final Map<String, Room> rooms = new LinkedHashMap<>();
    private final WordBook book = WordBook.load();
    private final Path publicDir;

    private GameServer(Path publicDir) {
        this.publicDir = publicDir.toAbsolutePath().normalize();
    }

    public static void main(String[] args) throws Exception {
        int port = 8080;
        String envPort = System.getenv("PORT");
        if (envPort != null && !envPort.isEmpty()) {
            try {
                port = Integer.parseInt(envPort);
            } catch (NumberFormatException ignore) {
                // 用默认端口
            }
        }
        Path publicDir = Paths.get(System.getenv().getOrDefault("PUBLIC_DIR", "public"));
        GameServer app = new GameServer(publicDir);
        app.start(port);
    }

    private void start(int port) throws IOException {
        HttpServer server = HttpServer.create(new InetSocketAddress("0.0.0.0", port), 0);
        server.createContext("/", this::handle);
        server.setExecutor(Executors.newFixedThreadPool(16));

        ScheduledExecutorService cleaner = Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "room-cleaner");
            t.setDaemon(true);
            return t;
        });
        cleaner.scheduleAtFixedRate(this::cleanRooms, 10, 10, TimeUnit.MINUTES);

        server.start();
        System.out.println("xiabaiwang (java) listening on http://0.0.0.0:" + port);
        System.out.println("wordbook: " + book.size() + " words, public dir: " + publicDir);
    }

    private void cleanRooms() {
        long now = System.currentTimeMillis();
        synchronized (rooms) {
            rooms.entrySet().removeIf(e -> now - e.getValue().updatedAt > ROOM_IDLE_MS);
        }
    }

    /* ---------------- 路由 ---------------- */

    private void handle(HttpExchange ex) throws IOException {
        try {
            Headers h = ex.getResponseHeaders();
            h.set("Access-Control-Allow-Origin", "*");
            h.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
            h.set("Access-Control-Allow-Headers", "Content-Type");

            String method = ex.getRequestMethod();
            if ("OPTIONS".equalsIgnoreCase(method)) {
                ex.sendResponseHeaders(204, -1);
                ex.close();
                return;
            }

            String path = ex.getRequestURI().getPath();
            if (path.startsWith("/api/")) {
                routeApi(ex, method, path);
            } else if ("GET".equalsIgnoreCase(method) || "HEAD".equalsIgnoreCase(method)) {
                serveStatic(ex, path);
            } else {
                sendJson(ex, 405, err("method not allowed"));
            }
        } catch (Exception e) {
            e.printStackTrace();
            sendJson(ex, 500, err("服务器开小差了，请重试"));
        }
    }

    private void routeApi(HttpExchange ex, String method, String path) throws IOException {
        if ("GET".equalsIgnoreCase(method)) {
            switch (path) {
                case "/api/ping": {
                    Map<String, Object> o = new LinkedHashMap<>();
                    o.put("ok", true);
                    o.put("app", "xiabaiwang");
                    o.put("words", book.size());
                    o.put("server", "java");
                    sendJson(ex, 200, o);
                    return;
                }
                case "/api/state": {
                    String q = ex.getRequestURI().getRawQuery();
                    Map<String, String> params = query(q);
                    String code = params.getOrDefault("room", "").trim().toUpperCase();
                    String token = params.getOrDefault("token", "");
                    Room room;
                    synchronized (rooms) {
                        room = rooms.get(code);
                    }
                    if (room == null) {
                        sendJson(ex, 404, err("房间不存在或已结束"));
                        return;
                    }
                    synchronized (room) {
                        if (token.equals(room.hostToken)) {
                            room.hostLastSeen = System.currentTimeMillis();
                            sendJson(ex, 200, ok(room.buildState("host", null)));
                        } else {
                            Room.Player p = room.byToken(token);
                            if (p == null) {
                                sendJson(ex, 403, err("身份失效，请重新加入"));
                                return;
                            }
                            p.lastSeen = System.currentTimeMillis();
                            sendJson(ex, 200, ok(room.buildState("player", p.id)));
                        }
                    }
                    return;
                }
                case "/api/offline-draw": {
                    Map<String, String> p2 = query(ex.getRequestURI().getRawQuery());
                    int n = 4;
                    try {
                        n = Integer.parseInt(p2.getOrDefault("players", "4"));
                    } catch (NumberFormatException ignore) {
                        n = 4;
                    }
                    n = Math.max(2, Math.min(9, n));
                    WordBook.Word w = book.random();
                    java.util.ArrayList<Integer> ids = new java.util.ArrayList<>();
                    for (int i = 1; i <= n; i++) ids.add(i);
                    java.util.Collections.shuffle(ids, java.util.concurrent.ThreadLocalRandom.current());
                    Map<String, Object> o = new LinkedHashMap<>();
                    Map<String, Object> wm = new LinkedHashMap<>();
                    wm.put("w", w.w);
                    wm.put("p", w.p);
                    wm.put("m", w.m);
                    o.put("word", wm);
                    o.put("chiefId", ids.get(0));
                    o.put("honestId", ids.get(1));
                    o.put("players", n);
                    sendJson(ex, 200, ok(o));
                    return;
                }
                default:
                    sendJson(ex, 404, err("not found"));
                    return;
            }
        }

        if ("POST".equalsIgnoreCase(method)) {
            Map<String, Object> body;
            try {
                body = Json.asObj(Json.parse(readBody(ex)));
            } catch (RuntimeException e) {
                sendJson(ex, 400, err("请求格式错误"));
                return;
            }

            switch (path) {
                case "/api/create": {
                    Room room = createRoom();
                    Map<String, Object> o = new LinkedHashMap<>();
                    o.put("ok", true);
                    o.put("roomCode", room.code);
                    o.put("hostToken", room.hostToken);
                    sendJson(ex, 200, o);
                    return;
                }
                case "/api/join": {
                    joinRoom(ex, body);
                    return;
                }
                case "/api/action": {
                    action(ex, body);
                    return;
                }
                default:
                    sendJson(ex, 404, err("not found"));
            }
            return;
        }

        sendJson(ex, 405, err("method not allowed"));
    }

    /* ---------------- 房间 ---------------- */

    private synchronized Room createRoom() {
        for (;;) {
            StringBuilder sb = new StringBuilder(6);
            byte[] buf = new byte[6];
            RNG.nextBytes(buf);
            for (byte b : buf) sb.append(ALPHABET.charAt((b & 0xff) % ALPHABET.length()));
            String code = sb.toString();
            synchronized (rooms) {
                if (!rooms.containsKey(code)) {
                    Room room = new Room(code, token(), book);
                    rooms.put(code, room);
                    return room;
                }
            }
        }
    }

    private static String token() {
        byte[] buf = new byte[16];
        RNG.nextBytes(buf);
        StringBuilder sb = new StringBuilder(32);
        for (byte b : buf) sb.append(String.format("%02x", b));
        return sb.toString();
    }

    private Room findRoom(String code) {
        synchronized (rooms) {
            return rooms.get(code);
        }
    }

    private void joinRoom(HttpExchange ex, Map<String, Object> body) throws IOException {
        String code = Json.str(body, "roomCode", "").trim().toUpperCase();
        Room room = findRoom(code);
        if (room == null) {
            sendJson(ex, 404, err("房间不存在或已结束"));
            return;
        }
        String token = Json.str(body, "token", "");
        synchronized (room) {
            Room.Player existing = room.byToken(token);
            if (existing != null) {
                existing.lastSeen = System.currentTimeMillis();
                room.touch();
                sendJson(ex, 200, okJoined(room, existing));
                return;
            }
            if (!"lobby".equals(room.phase)) {
                sendJson(ex, 409, err("游戏进行中，无法加入"));
                return;
            }
            if (room.players.size() >= Room.MAX_PLAYERS) {
                sendJson(ex, 409, err("房间已满（" + Room.MAX_PLAYERS + " 人）"));
                return;
            }
            String name = sanitizeName(Json.str(body, "name", ""));
            if (name.isEmpty()) {
                sendJson(ex, 400, err("请输入昵称"));
                return;
            }
            int id = 1;
            for (Room.Player p : room.players) id = Math.max(id, p.id + 1);
            Room.Player player = new Room.Player(id, uniqueName(room, name), token());
            room.players.add(player);
            room.touch();
            sendJson(ex, 200, okJoined(room, player));
        }
    }

    private static Map<String, Object> okJoined(Room room, Room.Player p) {
        Map<String, Object> o = new LinkedHashMap<>();
        o.put("ok", true);
        o.put("roomCode", room.code);
        o.put("token", p.token);
        o.put("name", p.name);
        return o;
    }

    private static String uniqueName(Room room, String base) {
        String name = base;
        int n = 2;
        boolean clash = true;
        while (clash) {
            clash = false;
            for (Room.Player p : room.players) {
                if (p.name.equals(name)) {
                    clash = true;
                    break;
                }
            }
            if (clash) {
                name = base.substring(0, Math.min(base.length(), 8)) + n;
                n++;
            }
        }
        return name;
    }

    private static String sanitizeName(String raw) {
        String s = raw.replaceAll("[\\p{Cntrl}<>]", "").trim();
        return s.length() > 10 ? s.substring(0, 10) : s;
    }

    /* ---------------- 动作 ---------------- */

    private void action(HttpExchange ex, Map<String, Object> body) throws IOException {
        String code = Json.str(body, "roomCode", "").trim().toUpperCase();
        String token = Json.str(body, "token", "");
        String type = Json.str(body, "type", "");
        Map<String, Object> data = Json.asObj(body.get("data"));

        Room room = findRoom(code);
        if (room == null) {
            sendJson(ex, 404, err("房间不存在或已结束"));
            return;
        }

        synchronized (room) {
            if (token.equals(room.hostToken)) {
                String error = hostAction(room, type, data);
                if (error != null) {
                    sendJson(ex, 400, err(error));
                    return;
                }
                if ("close".equals(type)) {
                    synchronized (rooms) {
                        rooms.remove(room.code);
                    }
                    Map<String, Object> o = new LinkedHashMap<>();
                    o.put("ok", true);
                    o.put("closed", true);
                    sendJson(ex, 200, o);
                    return;
                }
                sendJson(ex, 200, ok(room.buildState("host", null)));
                return;
            }

            Room.Player p = room.byToken(token);
            if (p == null) {
                sendJson(ex, 403, err("身份失效，请重新加入"));
                return;
            }
            p.lastSeen = System.currentTimeMillis();
            String error = playerAction(room, p, type, data);
            if (error != null) {
                sendJson(ex, 400, err(error));
                return;
            }
            if ("leave".equals(type)) {
                room.players.remove(p);
                room.touch();
                Map<String, Object> o = new LinkedHashMap<>();
                o.put("ok", true);
                o.put("left", true);
                sendJson(ex, 200, o);
                return;
            }
            sendJson(ex, 200, ok(room.buildState("player", p.id)));
        }
    }

    /** 主设备动作；返回 null 表示成功。 */
    private static String hostAction(Room room, String type, Map<String, Object> data) {
        switch (type) {
            case "settings": {
                if (!"lobby".equals(room.phase)) return "游戏已开始，不能再改设置";
                Room.Settings s = room.settings;
                s.totalRounds = clamp(Json.intOf(data, "totalRounds", s.totalRounds), 1, 10);
                s.scoreRight = clamp(Json.intOf(data, "scoreRight", s.scoreRight), 0, 20);
                s.scoreWrong = clamp(Json.intOf(data, "scoreWrong", s.scoreWrong), 0, 20);
                s.warnEnabled = Json.boolOf(data, "warnEnabled", s.warnEnabled);
                String mode = Json.str(data, "chiefMode", s.chiefMode);
                s.chiefMode = "rotate".equals(mode) ? "rotate" : "random";
                s.offlineMode = Json.boolOf(data, "offlineMode", s.offlineMode);
                room.touch();
                return null;
            }
            case "start": {
                if (!"lobby".equals(room.phase)) return "游戏已经开始";
                if (room.players.size() < Room.MIN_PLAYERS) return "至少需要 " + Room.MIN_PLAYERS + " 人";
                if (room.players.size() > Room.MAX_PLAYERS) return "最多 " + Room.MAX_PLAYERS + " 人";
                if (!room.allOnline()) return "有玩家离线，等所有玩家上线后再开始";
                room.roundIdx = 0;
                room.startRound();
                return null;
            }
            case "reroll": {
                if (!room.reroll()) return "只有看词阶段才能换题";
                return null;
            }
            case "force": {
                if (!room.forceAdvance()) return "当前阶段无需推进";
                return null;
            }
            case "timer": {
                if (!"meaning".equals(room.phase) && !"discuss".equals(room.phase)) return "只有看词义/讨论阶段可以计时";
                int sec = clamp(Json.intOf(data, "seconds", 15), 1, 600);
                room.timerEndsAt = System.currentTimeMillis() + sec * 1000L;
                room.touch();
                return null;
            }
            case "timerStop": {
                room.timerEndsAt = 0;
                room.touch();
                return null;
            }
            case "next": {
                if (!"reveal".equals(room.phase)) return "现在还不能进入下一轮";
                room.nextRound();
                return null;
            }
            case "restart": {
                if (!"final".equals(room.phase)) return "游戏还没结束";
                room.restart();
                return null;
            }
            case "close":
                return null;
            default:
                return "未知操作";
        }
    }

    /** 玩家动作；返回 null 表示成功。 */
    private static String playerAction(Room room, Room.Player p, String type, Map<String, Object> data) {
        switch (type) {
            case "leave": {
                if (!"lobby".equals(room.phase)) return "游戏进行中，不能退出";
                return null; // 由调用方移除
            }
            case "ready": {
                if (!"read".equals(room.phase)) return "现在不是看词阶段";
                p.ready = true;
                room.forceAdvanceReady();
                return null;
            }
            case "explain": {
                return room.submitExplain(p, Json.str(data, "text", ""));
            }
            case "warn": {
                return room.useWarn(p, Json.intOf(data, "targetId", -1));
            }
            case "accuse": {
                return room.accuseAction(p, Json.intOf(data, "targetId", -1));
            }
            default:
                return "未知操作";
        }
    }

    private static int clamp(int v, int lo, int hi) {
        return Math.max(lo, Math.min(hi, v));
    }

    /* ---------------- 静态文件 ---------------- */

    private void serveStatic(HttpExchange ex, String path) throws IOException {
        String rel = (path == null || path.isEmpty() || "/".equals(path)) ? "/index.html" : path;
        Path full = publicDir.resolve(rel.substring(1)).normalize();
        if (!full.startsWith(publicDir)) {
            sendText(ex, 404, "404 Not Found");
            return;
        }
        if (!Files.isRegularFile(full)) {
            sendText(ex, 404, "404 Not Found");
            return;
        }
        byte[] bytes = Files.readAllBytes(full);
        ex.getResponseHeaders().set("Content-Type", mimeType(full.getFileName().toString()));
        ex.getResponseHeaders().set("Cache-Control", "no-store");
        if ("HEAD".equalsIgnoreCase(ex.getRequestMethod())) {
            ex.sendResponseHeaders(200, -1);
            ex.close();
            return;
        }
        ex.sendResponseHeaders(200, bytes.length);
        try (OutputStream os = ex.getResponseBody()) {
            os.write(bytes);
        }
    }

    private static String mimeType(String name) {
        String n = name.toLowerCase();
        if (n.endsWith(".html")) return "text/html; charset=utf-8";
        if (n.endsWith(".js")) return "text/javascript; charset=utf-8";
        if (n.endsWith(".css")) return "text/css; charset=utf-8";
        if (n.endsWith(".json")) return "application/json; charset=utf-8";
        if (n.endsWith(".svg")) return "image/svg+xml";
        if (n.endsWith(".png")) return "image/png";
        if (n.endsWith(".ico")) return "image/x-icon";
        if (n.endsWith(".md")) return "text/markdown; charset=utf-8";
        return "application/octet-stream";
    }

    /* ---------------- HTTP 小工具 ---------------- */

    private static String readBody(HttpExchange ex) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        try (InputStream in = ex.getRequestBody()) {
            byte[] tmp = new byte[4096];
            int n;
            while ((n = in.read(tmp)) > 0) {
                buf.write(tmp, 0, n);
                if (buf.size() > MAX_BODY) throw new IOException("body too large");
            }
        }
        return buf.toString(StandardCharsets.UTF_8);
    }

    private static Map<String, String> query(String raw) {
        Map<String, String> out = new LinkedHashMap<>();
        if (raw == null || raw.isEmpty()) return out;
        for (String pair : raw.split("&")) {
            int eq = pair.indexOf('=');
            String k = eq < 0 ? pair : pair.substring(0, eq);
            String v = eq < 0 ? "" : pair.substring(eq + 1);
            try {
                out.put(java.net.URLDecoder.decode(k, StandardCharsets.UTF_8),
                        java.net.URLDecoder.decode(v, StandardCharsets.UTF_8));
            } catch (RuntimeException ignore) {
                // 跳过坏参数
            }
        }
        return out;
    }

    private static Map<String, Object> ok(Map<String, Object> state) {
        Map<String, Object> o = new LinkedHashMap<>();
        o.put("ok", true);
        o.put("state", state);
        return o;
    }

    private static Map<String, Object> err(String msg) {
        Map<String, Object> o = new LinkedHashMap<>();
        o.put("ok", false);
        o.put("error", msg);
        return o;
    }

    private static void sendJson(HttpExchange ex, int code, Map<String, Object> obj) throws IOException {
        byte[] bytes = Json.write(obj).getBytes(StandardCharsets.UTF_8);
        ex.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
        ex.getResponseHeaders().set("Cache-Control", "no-store");
        ex.sendResponseHeaders(code, bytes.length);
        try (OutputStream os = ex.getResponseBody()) {
            os.write(bytes);
        }
    }

    private static void sendText(HttpExchange ex, int code, String text) throws IOException {
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        ex.getResponseHeaders().set("Content-Type", "text/plain; charset=utf-8");
        ex.sendResponseHeaders(code, bytes.length);
        try (OutputStream os = ex.getResponseBody()) {
            os.write(bytes);
        }
    }
}
