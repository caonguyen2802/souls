# P1 HANDOFF — dump config game SOULS ra log, parse về máy

Dylib: `SoulsDamageV3` (log `[SoulsV3]`). Parser: `p1_parse.py`. Đích: `data/raw/<name>.<ext>` + `data/catalog.json`.

**Bản P1b (28/12)** dump 2 nguồn trong 1 lần cài:
1. Bundle CSV (như cũ): 25 file config trong `Data/Raw/{csv,lua}`
2. **Runtime tables MỚI** (`rt-<TableName>`): bảng chỉ tồn tại trong memory game —
   BattlePet* (pet stats theo level), Mastery/HeroMastery, ExclusiveEquipment*, ItemEquipment*,
   CharacterGradeUp, EngravingMaxLevel, **AbyssCaveEnemyInfo/Stage/Chapter/ResultItemList/PrimalBeast**...
   Format JSONL mỗi dòng 1 row: `{"k1":..,"k2":..,"num":{...},"str":{...}}`.
   Đợi DataMgr nạp xong mới dump (retry 3s × 40) — app phải mở đúng 3 phút.

**Bản 4.8.0 + Abyss capture (30/12)** — RVA TypeInfo cập nhật 0x688A318; module `sd_aby.h`:
poll `UD_abyss_info` mỗi 500ms (read-only), emit `ABY|key=val|...` khi state đào hang thay đổi
(`*` = field vừa đổi). Chạy suốt phiên — vào Cave of Abyss đào nhiều lượt là log tự ghi.

## Flow capture Abyss (làm cùng lần cài P1b)

1. Sau khi app mở đủ 3 phút (P1 dump xong), vào **Cave of Abyss**
2. Đào ~10–20 lượt: xen kẽ setup 1/2/3 đuốc, ghi lại lần nào gặp boss
3. Log tự có `ABY|...` mỗi lần state đổi — kiểm: `grep -c "ABY|" /tmp/sd_full_p1c.log`
4. Phân tích: `python3 /Users/NguyenCao/souls/tools/aby_parse.py /tmp/sd_full_p1c.log --out /tmp/aby.json`

## Flow 1 lần cài

1. Build: `cd /Users/NguyenCao/Desktop/souls_dump/src_3.4 && bash build.sh` → `SoulsDamageV3.3.dylib`
2. TRƯỚC khi mở app: `nohup idevicesyslog >> /tmp/sd_full_p1.log 2>&1 &` (capture phải chạy TRƯỚC launch — dump bắn ở launch+12s)
3. Kill app hẳn (swipe away) → cài dylib theo quy trình cũ → mở app → **đợi đủ 3 phút** (bundle ~30s + runtime tables chờ DataMgr + pacing)
4. Kiểm tra log: `grep -c "P1B|" /tmp/sd_full_p1.log` và `grep "P1GO\|P1DONE\|P1ERR\|P1RT" /tmp/sd_full_p1.log | tail -25`

## Parse

```
python3 /Users/NguyenCao/souls/tools/p1_parse.py /tmp/sd_full_p1.log
```

→ `data/raw/<name>.csv` + `data/catalog.json` + report stdout (mỗi file OK/THIEU/TRUNG/CAT).

Log idevicesyslog có prefix syslog trước `[SoulsV3]` — parser search rfind, không anchor `^`. Dòng gãy định dạng được đếm vào 1 dòng `CANH BAO` tổng ở cuối report.

## Validate

- Report phải OK hết, không THIEU/TRUNG
- Spot-check: `head -3 data/raw/Character.csv` (header + data rows), `LanguageSkillName.csv`
- Chunk count: `grep -c "P1B|Character|"` khớp tổng chunk trong report
- `Language.csv` chỉ có khi bật `sdP1Lang` (default ON)

## Cờ NSUserDefaults (app SOULS)

- `sdP1` — tắt/bật toàn bộ dump (default ON)
- `sdP1Lang` — Language + LanguageSkillDesc (default ON)
- `sdP1Lua` — config_data_item + config_function .lua (default ON)
- `sdP1RT` — runtime tables rt-* (default ON)

## Tag reference

| Tag | Dạng | Ý nghĩa |
|---|---|---|
| `P1LS` | `P1LS\|ext\|name\|bytes` | catalog 1 file bundle |
| `P1GO` | `P1GO\|files=N` | bắt đầu dump |
| `P1F` | `P1F\|name\|len=u` | độ dài sau unescape của 1 file |
| `P1B` | `P1B\|name\|i/n\|chunk` | 1 chunk nội dung (escape `\` và `\n`) — name `rt-*` = runtime table |
| `P1ERR` | `P1ERR\|name\|reason` | lỗi 1 file |
| `P1RTWAIT` | `P1RTWAIT\|n` | đang chờ DataMgr nạp (mỗi 10 lần retry) |
| `P1RTSKIP`/`P1RTFAIL` | tag đơn | RT tắt / DataMgr không sẵn sàng sau 40×3s |
| `RTLS` | `RTLS\|name\|rows` | catalog 1 runtime table (tên + số row) |
| `P1DONE` | `P1DONE\|files=N` | kết thúc dump (N gồm cả rt-*) |

## Đích tiếp (sau parse OK)

- mst↔tên: `Character.csv` (cột character_name) + `LanguageSkillName.csv`
- Skill scripts: `CharacterSkill/Round/Target/Action/Execute/EffectData.csv` → port interpreter (P2)
- Rune/equip: `ItemRune*.csv` + `ItemEquipment*.csv` → stat pipeline
- Pet: `BattlePet*.csv` → pet config (PETCFG còn thiếu từ session trước)
- Anger config: tìm bảng Skill/Anger trong `catalog.json`
