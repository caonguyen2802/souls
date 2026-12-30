#!/usr/bin/env python3
"""aby_parse.py — phân tích log capture Cave of Abyss từ dylib SOULS.

Đọc các dòng `ABY|key=val|...` (snapshot state lượt đào, `*` = field thay đổi),
dựng bảng per-dig và tìm dấu hiệu dự báo boss:
- số step giữa 2 lần boss xuất hiện
- field nào thay đổi TRƯỚC khi boss_status bật

Usage: python3 aby_parse.py <log...> [--out FILE]
"""
import re
import sys
from datetime import datetime

LINE = re.compile(r"\[SoulsV3\] ABY\|(.*)$")
TS = re.compile(r"^(\S+ \d+ \d+:\d+:\d+)")


def parse_line(raw):
    """Trả (timestamp_str, {key: (val, changed)}) hoặc None."""
    m = LINE.search(raw)
    if not m:
        return None
    ts = TS.match(raw)
    fields = {}
    for part in m.group(1).split("|"):
        if "=" not in part:
            continue
        k, v = part.split("=", 1)
        changed = v.endswith("*")
        if changed:
            v = v[:-1]
        try:
            fields[k] = (float(v), changed)
        except ValueError:
            fields[k] = (v, changed)
    return (ts.group(1) if ts else "?", fields)


KEYS_ORDER = [
    "abyss_cave_stage", "abyss_boss_status", "abyss_boss_type",
    "abyss_cave_chapter", "abyss_cost_multiplier", "abyss_cave_is_chapter_up",
    "abyss_init_size",
]


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    out_path = None
    if "--out" in sys.argv:
        out_path = sys.argv[sys.argv.index("--out") + 1]

    digs = []          # list of (ts, fields) — mỗi snapshot có ít nhất 1 field đổi
    seen = {}          # key -> val cuối
    total_lines = 0
    for path in args:
        try:
            f = open(path, "r", errors="replace")
        except OSError as e:
            print(f"không đọc được {path}: {e}")
            continue
        with f:
            for raw in f:
                parsed = parse_line(raw.rstrip("\n"))
                if not parsed:
                    continue
                total_lines += 1
                ts, fields = parsed
                if any(c for _, c in fields.values()) or not seen:
                    digs.append((ts, fields))
                    for k, (v, _) in fields.items():
                        seen[k] = v

    if not digs:
        print(f"Không có dòng ABY nào trong {len(args)} file (tổng {total_lines} dòng parse được).")
        return 1

    # bảng per-dig
    rows = []
    for i, (ts, fields) in enumerate(digs, 1):
        def val(k):
            v = fields.get(k, (None, False))[0]
            if v is None:
                v = seen.get(k, "?")
            return v
        rows.append({
            "dig": i, "ts": ts,
            "stage": val("abyss_cave_stage"),
            "boss_st": val("abyss_boss_status"),
            "boss_t": val("abyss_boss_type"),
            "mult": val("abyss_cost_multiplier"),
            "chap": val("abyss_cave_chapter"),
            "raw": fields,
        })

    # in bảng
    hdr = f"{'dig':>4} {'time':>12} {'stage':>6} {'boss_st':>7} {'boss_t':>6} {'mult':>5} {'chap':>4}  changed"
    print(hdr)
    print("-" * len(hdr))
    boss_digs = []

    def is_boss(v):
        try:
            return float(v) != 0
        except (TypeError, ValueError):
            return False

    for r in rows:
        changed = ",".join(k for k, (_, c) in r["raw"].items() if c)
        if is_boss(r["boss_st"]):
            boss_digs.append(r["dig"])
        print(f"{r['dig']:>4} {r['ts']:>12} {r['stage']:>6} {r['boss_st']:>7} "
              f"{r['boss_t']:>6} {r['mult']:>5} {r['chap']:>4}  {changed}")

    # khoảng cách boss: stage tại lúc boss bật vs boss trước
    print(f"\nTổng digs có data: {len(rows)} | lượt có boss: {len(boss_digs)}")
    stages = [r for r in rows if is_boss(r["boss_st"])]
    for r in stages:
        print(f"  boss bật tại dig {r['dig']}: stage={r['stage']} boss_t={r['boss_t']} mult={r['mult']}")

    # field thay đổi trước boss: xét digs NGAY TRƯỚC mỗi boss-dig
    print("\nDấu hiệu dự báo (field đổi ở digs liền trước boss):")
    for bd in boss_digs:
        prev = [r for r in rows if r["dig"] < bd][-3:]
        for r in prev:
            ch = [k for k, (_, c) in r["raw"].items() if c and k not in
                  ("abyss_cave_stage", "abyss_boss_status", "abyss_boss_type")]
            if ch:
                print(f"  trước boss dig {bd}: dig {r['dig']} đổi {ch}")

    if out_path:
        import json
        with open(out_path, "w") as f:
            json.dump([{**r, "raw": {k: v[0] for k, v in r["raw"].items()}} for r in rows],
                      f, ensure_ascii=False, indent=1)
        print(f"\nJSON: {out_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
