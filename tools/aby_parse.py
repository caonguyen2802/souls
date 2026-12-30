#!/usr/bin/env python3
"""aby_parse.py — phân tích log capture Cave of Abyss từ dylib SOULS.

Đọc các dòng `ABY|key=val|...` (snapshot state lượt đào, `*` = field thay đổi),
dựng bảng snapshot + tìm dấu hiệu dự báo boss:
- encounter = edge abyss_boss_status 0→nonzero (snapshot re-emit không đếm lại)
- khoảng cách giữa 2 encounter (số snapshot)
- field nào thay đổi TRƯỚC khi boss_status bật

Usage: python3 aby_parse.py <log...> [--out FILE]
"""
import re
import sys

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


def main():
    args = []
    out_path = None
    i = 1
    while i < len(sys.argv):
        if sys.argv[i] == "--out":
            if i + 1 >= len(sys.argv):
                print("--out cần đường dẫn")
                return 2
            out_path = sys.argv[i + 1]
            i += 2
            continue
        args.append(sys.argv[i])
        i += 1

    # xây rows TRONG vòng parse: fallback val() chỉ nhìn giá trị ĐÃ thấy tại thời điểm đó
    # (review F3 — dùng seen cuối file làm history bị tương lai ghi đè)
    rows = []
    seen = {}
    prev_boss = False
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
                if not (any(c for _, c in fields.values()) or not seen):
                    continue
                for k, (v, _) in fields.items():
                    seen[k] = v

                def val(k):
                    fv = fields.get(k, (None, False))[0]
                    return fv if fv is not None else seen.get(k, "?")

                boss_st = val("abyss_boss_status")
                boss_now = False
                try:
                    boss_now = float(boss_st) != 0
                except (TypeError, ValueError):
                    pass
                rows.append({
                    "dig": len(rows) + 1, "ts": ts,
                    "stage": val("abyss_cave_stage"),
                    "boss_st": boss_st,
                    "boss_t": val("abyss_boss_type"),
                    "mult": val("abyss_cost_multiplier"),
                    "chap": val("abyss_cave_chapter"),
                    "raw": fields,
                    # boss dig = EDGE 0→nonzero (review F4 — snapshot re-emit boss_st=1
                    # không phải encounter mới)
                    "boss_edge": boss_now and not prev_boss,
                })
                prev_boss = boss_now

    if not rows:
        print(f"Không có dòng ABY nào trong {len(args)} file (tổng {total_lines} dòng parse được).")
        return 1

    hdr = f"{'dig':>4} {'time':>12} {'stage':>6} {'boss_st':>7} {'boss_t':>6} {'mult':>5} {'chap':>4}  changed"
    print(hdr)
    print("-" * len(hdr))
    boss_edges = []
    for r in rows:
        changed = ",".join(k for k, (_, c) in r["raw"].items() if c)
        if r["boss_edge"]:
            boss_edges.append(r)
        print(f"{r['dig']:>4} {r['ts']:>12} {r['stage']:>6} {r['boss_st']:>7} "
              f"{r['boss_t']:>6} {r['mult']:>5} {r['chap']:>4}  {changed}")

    # encounters = edge 0→nonzero; khoảng cách = số dig giữa 2 encounter
    print(f"\nTổng snapshots: {len(rows)} | encounters (edge 0→boss): {len(boss_edges)}")
    for idx, r in enumerate(boss_edges):
        prev = boss_edges[idx - 1] if idx else None
        gap = r["dig"] - prev["dig"] if prev else None
        gap_s = f" | cách encounter trước {gap} snapshot" if gap is not None else ""
        print(f"  encounter tại dig {r['dig']}: stage={r['stage']} "
              f"boss_t={r['boss_t']} mult={r['mult']}{gap_s}")

    # field thay đổi trước boss: xét snapshots liền trước mỗi encounter
    print("\nDấu hiệu dự báo (field đổi ở snapshots liền trước encounter):")
    for r in boss_edges:
        prev = [q for q in rows if q["dig"] < r["dig"]][-3:]
        for q in prev:
            ch = [k for k, (_, c) in q["raw"].items() if c and k not in
                  ("abyss_cave_stage", "abyss_boss_status", "abyss_boss_type")]
            if ch:
                print(f"  trước encounter dig {r['dig']}: dig {q['dig']} đổi {ch}")

    if out_path:
        import json
        with open(out_path, "w") as f:
            json.dump([{**r, "raw": {k: v[0] for k, v in r["raw"].items()}} for r in rows],
                      f, ensure_ascii=False, indent=1)
        print(f"\nJSON: {out_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
