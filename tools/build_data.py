#!/usr/bin/env python3
import json
import os
import re
import sys

RAW_DIR = "/Users/NguyenCao/souls/data/raw"
OUT_DIR = "/Users/NguyenCao/souls/data/json"

NUM_RE = re.compile(r"^-?[0-9.]+$")
HEADER_RE = re.compile(r"^[a-z_0-9]+$")
LETTER_RE = re.compile(r"[a-z]")
LANG_NAMED_COLS = 13

TABLE_NAMES = [
    "Character",
    "CharacterGrade",
    "CharacterSkill",
    "CharacterSkillAction",
    "CharacterSkillEffectData",
    "CharacterSkillExecute",
    "CharacterSkillRound",
    "CharacterSkillTarget",
    "Engraving",
    "EngravingLevel",
    "ItemArtifact",
    "ItemArtifactEnhance",
    "ItemArtifactRarity",
    "ItemEquipmentAdvancement",
    "ItemEquipmentTranscend",
    "ItemRune",
    "ItemRuneEnchant",
    "ItemRunePriceGrade",
    "ItemRuneSubOption",
    "Language",
    "LanguageSkillDesc",
    "LanguageSkillName",
    "Talent",
]


def looks_header(fields):
    return sum(1 for f in fields if HEADER_RE.match(f) and LETTER_RE.search(f)) >= 3


def parse_simple_line(line):
    fields, cur, inq = [], [], False
    i = 0
    n = len(line)
    while i < n:
        c = line[i]
        if inq:
            if c == '"':
                if i + 1 < n and line[i + 1] == '"':
                    cur.append('"')
                    i += 2
                    continue
                inq = False
                i += 1
            else:
                cur.append(c)
                i += 1
        elif c == '"':
            inq = True
            i += 1
        elif c == ",":
            fields.append("".join(cur))
            cur = []
            i += 1
        else:
            cur.append(c)
            i += 1
    fields.append("".join(cur))
    return fields


class Table(object):
    def __init__(self, name):
        self.name = name
        self.header = None
        self.records = []
        self.lines = 0
        self.jams = 0
        self.splits = 0
        self.named = []
        self.bad_extras = 0


def read_table(name):
    t = Table(name)
    with open(os.path.join(RAW_DIR, name + ".csv"), encoding="utf-8") as f:
        text = f.read()
    t.lines = text.count("\n")
    if text and not text.endswith("\n"):
        t.lines += 1

    phys = text.split("\n")
    named_count = LANG_NAMED_COLS
    if len(phys) >= 2 and looks_header(parse_simple_line(phys[1])):
        hdr = parse_simple_line(phys[1])
        while hdr and hdr[-1] == "":
            hdr.pop()
        t.header = hdr
        t.named = hdr
        named_count = len(hdr)

    fields = []
    cur = []
    inq = False
    i = 0
    n = len(text)

    def close_field():
        fields.append("".join(cur))
        del cur[:]

    while i < n:
        c = text[i]
        if inq:
            if c == '"':
                if i + 1 < n and text[i + 1] == '"':
                    cur.append('"')
                    i += 2
                    continue
                inq = False
                i += 1
            else:
                cur.append(c)
                i += 1
        elif c == '"':
            inq = True
            i += 1
        elif c == ",":
            close_field()
            i += 1
            if len(fields) >= named_count and text[i:i + 2] == "\\n":
                t.records.append(fields)
                fields = []
                t.jams += 1
                i += 2
        elif c == "\n":
            pos = len(fields) + 1
            if pos > named_count:
                close_field()
                t.records.append(fields)
                fields = []
                i += 1
            else:
                j = i + 1
                if cur and cur[-1] == "\\" and text[j:j + 2] == "\\n":
                    cur.pop()
                t.splits += 1
                i = j
        else:
            cur.append(c)
            i += 1
    if cur or fields:
        close_field()
        t.records.append(fields)

    if not t.header:
        start = 0
    else:
        start = 2
    t.records = t.records[start:]
    for r in t.records:
        if len(r) > named_count and any(x != "" for x in r[named_count:]):
            t.bad_extras += 1
    return t


def conv(v):
    if v and NUM_RE.match(v):
        return float(v) if "." in v else int(v)
    return v


TABLES = {}


def rows_of(name):
    t = TABLES[name]
    out = []
    for r in t.records:
        d = {}
        for k, col in enumerate(t.named):
            d[col] = conv(r[k]) if k < len(r) else ""
        out.append(d)
    return out


def write_json(fname, obj):
    path = os.path.join(OUT_DIR, fname)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
    return path


def parse_skill_key(key, prefix):
    if not key.startswith(prefix):
        return None, None
    parts = key[len(prefix):].split("_")
    if not parts or not all(p.isdigit() for p in parts):
        return None, None
    mst = int(parts[0])
    no = int(parts[1]) if len(parts) >= 2 else None
    return mst, no


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    for name in TABLE_NAMES:
        TABLES[name] = read_table(name)

    written = {}

    chars_raw = {}
    for rec in TABLES["Character"].records:
        chars_raw[rec[0]] = {}
        d = chars_raw[rec[0]]
        t = TABLES["Character"]
        for k, col in enumerate(t.named):
            d[col] = conv(rec[k]) if k < len(rec) else ""
    written["characters.json"] = write_json("characters.json", chars_raw)

    names = {}
    names_dup_keys = []
    for rec in TABLES["Language"].records:
        if rec[0].startswith("Char_"):
            if rec[0] in names and rec[0] not in names_dup_keys:
                names_dup_keys.append(rec[0])
            names[rec[0]] = rec[2] if len(rec) > 2 else ""
    written["names.json"] = write_json("names.json", names)

    def skill_key_map(table, prefix):
        out = {}
        unparsed = 0
        for rec in table.records:
            key = rec[0]
            mst, no = parse_skill_key(key, prefix)
            if mst is None:
                unparsed += 1
            out[key] = {"mst": mst, "no": no,
                        "text": rec[2] if len(rec) > 2 else ""}
        return out, unparsed

    snames, sn_bad = skill_key_map(TABLES["LanguageSkillName"], "SkillName_")
    written["skill_names.json"] = write_json("skill_names.json", snames)
    sdescs, sd_bad = skill_key_map(TABLES["LanguageSkillDesc"], "SkillDesc_")
    written["skill_descs.json"] = write_json("skill_descs.json", sdescs)

    for out_name, src in [
        ("skills.json", "CharacterSkill"),
        ("skill_actions.json", "CharacterSkillAction"),
        ("skill_targets.json", "CharacterSkillTarget"),
        ("skill_rounds.json", "CharacterSkillRound"),
        ("skill_execute.json", "CharacterSkillExecute"),
        ("skill_effect_data.json", "CharacterSkillEffectData"),
    ]:
        written[out_name] = write_json(out_name, rows_of(src))

    rune = {
        "runes": rows_of("ItemRune"),
        "sub_options": rows_of("ItemRuneSubOption"),
        "enchants": rows_of("ItemRuneEnchant"),
        "price_grades": rows_of("ItemRunePriceGrade"),
    }
    written["rune.json"] = write_json("rune.json", rune)

    growth = {
        "talent": rows_of("Talent"),
        "engraving": rows_of("Engraving"),
        "engraving_level": rows_of("EngravingLevel"),
        "character_grade": rows_of("CharacterGrade"),
        "item_artifact": rows_of("ItemArtifact"),
        "item_artifact_enhance": rows_of("ItemArtifactEnhance"),
        "item_artifact_rarity": rows_of("ItemArtifactRarity"),
        "item_equipment_advancement": rows_of("ItemEquipmentAdvancement"),
        "item_equipment_transcend": rows_of("ItemEquipmentTranscend"),
    }
    written["growth.json"] = write_json("growth.json", growth)

    print("== files written (%d) ==" % len(written))
    for fname in sorted(written):
        print("  %s" % fname)

    print()
    print("== row counts vs raw CSV ==")
    fails = []
    for name in TABLE_NAMES:
        t = TABLES[name]
        base = t.lines - (2 if t.header else 0)
        logical = len(t.records)
        expect = base + t.jams - t.splits
        note = "csv lines %d - hdr/garbage %d + jams %d - splits %d -> %d records" % (
            t.lines, 2 if t.header else 0, t.jams, t.splits, logical)
        status = "OK" if logical == expect else "MATH MISMATCH"
        if logical != expect:
            fails.append(name + " count")
        extra = ""
        if t.bad_extras:
            extra = " | source-glued rows kept as-is (values beyond header): %d" \
                % t.bad_extras
        print("  %-28s %5d rows | %s [%s]%s" % (name, logical, note, status, extra))

    print()
    print("== json entry counts ==")
    print("  characters.json: %d entries" % len(chars_raw))
    print("  names.json: %d entries (Char_* keys in Language.csv)" % len(names))
    print("  skill_names.json: %d entries" % len(snames))
    print("  skill_descs.json: %d entries" % len(sdescs))
    for out_name in ("skills.json", "skill_actions.json", "skill_targets.json",
                     "skill_rounds.json", "skill_execute.json",
                     "skill_effect_data.json"):
        with open(os.path.join(OUT_DIR, out_name), encoding="utf-8") as f:
            print("  %s: %d rows" % (out_name, len(json.load(f))))
    for agg_name, agg in (("rune.json", rune), ("growth.json", growth)):
        parts = ", ".join("%s %d" % (k, len(v)) for k, v in agg.items())
        print("  %s: %s" % (agg_name, parts))

    print()
    print("== referential: skills.action_* -> skill_targets ==")
    tset = {str(r["mst_target_id"]) for r in rows_of("CharacterSkillTarget")}
    aset = {str(r["mst_action_id"]) for r in rows_of("CharacterSkillAction")}
    skills = rows_of("CharacterSkill")
    ref_fields = ("action_target", "action_index", "action_target2", "action_index2")
    stats = {"both": 0, "targets_only": 0, "actions_only": 0, "neither": 0}
    dangling = []
    for s in skills:
        for fld in ref_fields:
            v = s.get(fld)
            if v == "" or v is None:
                continue
            key = str(v)
            it, ia = key in tset, key in aset
            if it and ia:
                stats["both"] += 1
            elif it:
                stats["targets_only"] += 1
            elif ia:
                stats["actions_only"] += 1
            else:
                stats["neither"] += 1
                dangling.append((s.get("mst_skill_id"), s.get("number"), fld, v))
    print("  non-empty refs: %d | in skill_targets: %d (targets-only %d, also in "
          "skill_actions %d) | skill_actions-only: %d | neither: %d"
          % (sum(stats.values()),
             stats["both"] + stats["targets_only"], stats["targets_only"],
             stats["both"], stats["actions_only"], stats["neither"]))
    print("  schema note: %d refs resolve only against skill_actions and both tables "
          "share the <skill_id><seq> id space -> action_* columns are not a pure "
          "reference into skill_targets; checked against skill_targets as requested, "
          "real structure reported here" % (stats["actions_only"] + stats["neither"]))
    if dangling:
        print("  dangling refs (in neither table): %d" % len(dangling))
        for d in dangling:
            print("    skill %s no %s %s = %s" % d)
    else:
        print("  dangling refs (in neither table): 0")

    print()
    print("== characters -> names ==")
    if names_dup_keys:
        print("  duplicate Char_ keys in Language (last wins): %d -> %s"
              % (len(names_dup_keys), names_dup_keys[:5]))
    misses = [k for k in chars_raw if ("Char_" + k) not in names]
    if misses:
        print("  data gap: %d characters have no Char_<mst> key in Language.csv "
              "(key absent from source, listed as misses): %s"
              % (len(misses), ", ".join(misses)))
        with open(os.path.join(RAW_DIR, "Language.csv"), encoding="utf-8") as f:
            src = f.read()
        ghost = [k for k in misses if ("Char_" + k) in src]
        if ghost:
            print("  FAIL: %d misses exist in source but were dropped by parsing: %s"
                  % (len(ghost), ghost[:10]))
            fails.append("characters->names")
    else:
        print("  all %d characters have Char_<mst> in names.json: OK" % len(chars_raw))
    no_en = sorted(k for k, v in names.items() if not v)
    print("  names keys with empty English text: %d%s"
          % (len(no_en), ("" if not no_en else " -> " + ", ".join(no_en[:5]))))

    print()
    print("== spot checks ==")
    z = chars_raw.get("50404", {})
    ok1 = z.get("tribe_type") == 100
    print("  characters['50404'].tribe_type = %r (expect 100): %s"
          % (z.get("tribe_type"), "PASS" if ok1 else "FAIL"))
    if not ok1:
        fails.append("spot tribe_type")
    nm = names.get("Char_50404")
    ok2 = nm == "Zenon"
    print("  names['Char_50404'] = %r (expect Zenon): %s" % (nm, "PASS" if ok2 else "FAIL"))
    if not ok2:
        fails.append("spot name")
    n50404 = sorted(k for k, v in snames.items() if v["mst"] == 50404)
    ok3 = len(n50404) > 0
    print("  skill_names mst 50404: %d keys (%s): %s"
          % (len(n50404), ", ".join(n50404), "PASS" if ok3 else "FAIL"))
    if not ok3:
        fails.append("spot skill_names")
    d50404 = sorted(k for k, v in sdescs.items() if v["mst"] == 50404)
    print("  skill_descs mst 50404: %d keys" % len(d50404))
    print("  skill_names keys not matching SkillName_<id>[_<no>]: %d | "
          "skill_descs keys not matching SkillDesc_<id>[_<no>[_<lvl>]]: %d "
          "(mst/no = null, key preserved)"
          % (sn_bad, sd_bad))

    print()
    if fails:
        print("VALIDATION: FAIL (%s)" % ", ".join(fails))
        sys.exit(1)
    print("VALIDATION: PASS")


if __name__ == "__main__":
    main()
