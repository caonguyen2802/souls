#!/usr/bin/env python3
"""p1_parse.py — ghep log dump [SoulsV3] P1* cua SoulsDamageV3 thanh file config.

Usage:
  python3 p1_parse.py [log ...] [--out DIR] [--catalog PATH]
  python3 p1_parse.py --selftest

Dong log: <syslog prefix> "[SoulsV3] " + tag (khong anchor ^, tim bang rfind):
  P1LS|ext|name|bytes    catalog
  P1B|name|i/n|chunk     chunk noi dung (dylib escape \\ truoc, \\n sau)
  P1F|name|len=u         do dai sau unescape
  P1GO|files=N           bat dau dump
  P1DONE|files=N         ket thuc dump
  P1ERR|name|reason      loi 1 file
Tag khac / khong co [SoulsV3] P1 -> bo qua im lang. Tag biet but sai dinh dang ->
dem vao canh bao tong.
"""
import argparse
import json
import os
import re
import sys

TAG = '[SoulsV3] '
_UNESC = re.compile(r'\\(.)')
_IDX = re.compile(r'^(\d+)/(\d+)$')

DEFAULT_LOG = '/tmp/sd_full.log'
DEFAULT_OUT = '/Users/NguyenCao/souls/data/raw'
DEFAULT_CATALOG = '/Users/NguyenCao/souls/data/catalog.json'


def unescape(s):
    return _UNESC.sub(
        lambda m: '\n' if m.group(1) == 'n'
        else '\\' if m.group(1) == '\\'
        else '\\' + m.group(1),
        s)


class State:
    def __init__(self):
        self.catalog = {}   # name -> {'ext': str, 'bytes': int}
        self.files = {}     # name -> {'n': int, 'chunks': {i: raw}, 'dups': set()}
        self.p1err = []     # 'name|reason'
        self.p1f = {}       # name -> u
        self.go = None
        self.done = None
        self.broken = 0


def feed_line(line, st):
    k = line.rfind(TAG)
    if k < 0:
        return
    payload = line[k + len(TAG):]
    if not payload.startswith('P1'):
        return
    parts = payload.split('|')
    tag = parts[0]
    if tag == 'P1LS':
        if len(parts) != 4 or not parts[1] or not parts[2] or not parts[3].isdigit():
            st.broken += 1
            return
        st.catalog[parts[2]] = {'ext': parts[1], 'bytes': int(parts[3])}
    elif tag == 'P1B':
        if len(parts) < 4 or not parts[1]:
            st.broken += 1
            return
        name, idx_s = parts[1], parts[2]
        chunk = '|'.join(parts[3:])
        m = _IDX.match(idx_s)
        if m is None:
            st.broken += 1
            return
        i, n = int(m.group(1)), int(m.group(2))
        if n == 0 or i > n:
            st.broken += 1
            return
        rec = st.files.setdefault(name, {'n': n, 'chunks': {}, 'dups': set()})
        rec['n'] = max(rec['n'], n)
        if i in rec['chunks']:
            if rec['chunks'][i] != chunk:
                rec['dups'].add(i)
        else:
            rec['chunks'][i] = chunk
    elif tag == 'P1ERR':
        if len(parts) < 3 or not parts[1]:
            st.broken += 1
            return
        st.p1err.append(parts[1] + '|' + '|'.join(parts[2:]))
    elif tag == 'P1F':
        if len(parts) != 3 or not parts[2].startswith('len=') \
                or not parts[2][4:].isdigit():
            st.broken += 1
            return
        st.p1f[parts[1]] = int(parts[2][4:])
    elif tag in ('P1GO', 'P1DONE'):
        if len(parts) != 2 or not parts[1].startswith('files=') \
                or not parts[1][6:].isdigit():
            st.broken += 1
            return
        if tag == 'P1GO':
            st.go = int(parts[1][6:])
        else:
            st.done = int(parts[1][6:])
    else:
        pass  # tag la -> bo qua im lang


def assemble(st, out_dir):
    """Tra (rows, so_file_ok). Chi ghi file khi dung index 0..n-1, khong dup."""
    rows = []
    ok = 0
    for name in sorted(set(st.catalog) | set(st.files)):
        meta = st.catalog.get(name)
        ext = meta['ext'] if meta else 'csv'
        if name not in st.files:
            rows.append({'name': name, 'ext': ext, 'status': 'CAT',
                         'missing': None, 'dups': None, 'len': None, 'wrote': None})
            continue
        rec = st.files[name]
        n = rec['n']
        chunks = rec['chunks']
        seen = set(chunks)
        if seen and 0 not in seen and n in seen:
            seen = {i - 1 for i in seen}
            chunks = {i - 1: c for i, c in chunks.items()}
        missing = sorted(set(range(n)) - seen)
        dups = sorted(rec['dups'])
        wrote = None
        if not missing and not dups:
            content = ''.join(unescape(chunks[i]) for i in sorted(seen))
            data = content.encode('utf-8')
            with open(os.path.join(out_dir, '%s.%s' % (name, ext)), 'wb') as f:
                wrote = f.write(data)
            ok += 1
        rows.append({'name': name, 'ext': ext,
                     'status': 'OK' if not missing and not dups else None,
                     'missing': missing, 'dups': dups,
                     'len': st.p1f.get(name), 'wrote': wrote})
    return rows, ok


def report_text(st, rows, ok):
    out = []
    total = len(rows)
    for r in rows:
        head = '%s.%s' % (r['name'], r['ext'])
        notes = []
        if r['status'] == 'OK':
            notes.append('OK')
        if r['missing']:
            notes.append('THIEU %s' % r['missing'])
        if r['dups']:
            notes.append('TRUNG %s' % r['dups'])
        if not notes:
            notes.append(r['status'] or 'OK')
        if r['len'] is not None:
            notes.append('len=%d' % r['len'])
        if r['wrote'] is not None:
            notes.append('wrote=%d' % r['wrote'])
        out.append('%s: %s' % (head, ' '.join(notes)))
    out.append('Tong OK: %d/%d' % (ok, total))
    if st.go is not None or st.done is not None:
        out.append('P1GO files=%s | P1DONE files=%s' % (st.go, st.done))
    if st.p1err:
        out.append('P1ERR (%d):' % len(st.p1err))
        for e in st.p1err:
            out.append('  P1ERR|%s' % e)
    if st.broken:
        out.append('CANH BAO: %d dong [SoulsV3] P1 gay dinh dang, da bo qua' % st.broken)
    return '\n'.join(out)


def run(logs, out_dir, catalog_path):
    st = State()
    for p in logs:
        with open(p, 'r', encoding='utf-8', errors='replace') as f:
            for line in f:
                feed_line(line.rstrip('\n'), st)
    os.makedirs(out_dir, exist_ok=True)
    cdir = os.path.dirname(catalog_path)
    if cdir:
        os.makedirs(cdir, exist_ok=True)
    rows, ok = assemble(st, out_dir)
    with open(catalog_path, 'w', encoding='utf-8') as f:
        json.dump(st.catalog, f, ensure_ascii=False, indent=1)
        f.write('\n')
    print(report_text(st, rows, ok))
    return st, rows, ok


def self_test():
    import shutil
    import tempfile
    exp_a = 'id,name\n1,A\\B' + '2,C\\z' + 'end'
    len_a = len(exp_a.encode('utf-8'))
    P = 'Dec 27 10:00:00 Mac SOULS(iOS)[123] <Notice>: '
    lines = [
        'Dec 27 10:00:00 Mac SOULS(iOS)[123] <Notice>: SOULS boot noise, khong co tag',
        '[SoulsV3] P1X|tag la|junk',
        P + '[SoulsV3] P1LS|csv|char_a|100',
        '[SoulsV3] P1LS|csv|char_b|50',
        P + '[SoulsV3] P1B|char_a|0/3|id,name\\n1,A\\\\B',
        P + '[SoulsV3] P1B|char_a|1/3|2,C\\z',
        '[SoulsV3] P1B|char_a|2/3|end',
        '[SoulsV3] P1B|char_b|0/3|aa',
        '[SoulsV3] P1B|char_b|1/3|bb',
        '[SoulsV3] P1B|char_c|1/3|x',
        '[SoulsV3] P1B|char_c|2/3|y',
        '[SoulsV3] P1B|char_c|3/3|z',
        '[SoulsV3] P1B|mystery|0/1|hello',
        '[SoulsV3] P1ERR|char_b|enc nil',
        '[SoulsV3] P1F|char_a|len=%d' % len_a,
        '[SoulsV3] P1F|mystery|len=5',
        '[SoulsV3] P1GO|files=4',
        '[SoulsV3] P1DONE|files=4',
        '[SoulsV3] P1B|broken_f|0/',
    ]
    log_path = '/tmp/p1_selftest_%d.log' % os.getpid()
    with open(log_path, 'w', encoding='utf-8') as f:
        f.write('\n'.join(lines) + '\n')
    tmp_out = tempfile.mkdtemp(prefix='p1st_out_')
    cat_path = os.path.join(tmp_out, 'catalog.json')
    raw_dir = os.path.join(tmp_out, 'raw')
    try:
        st, rows, ok = run([log_path], raw_dir, cat_path)
        by = {r['name']: r for r in rows}
        checks = []

        def ck(label, cond):
            checks.append((label, bool(cond)))

        a_path = os.path.join(raw_dir, 'char_a.csv')
        a_data = open(a_path, 'rb').read() if os.path.exists(a_path) else None
        ck('char_a OK, dung content escape (\\, \\n->LF, \\z giu nguyen)',
           by['char_a']['status'] == 'OK' and a_data == exp_a.encode('utf-8'))
        ck('char_a len P1F = wrote = %d' % len_a,
           by['char_a']['len'] == len_a and by['char_a']['wrote'] == len_a)
        ck('char_a chunk 0 tu dong co prefix syslog dai -> van parse',
           'id,name' in (a_data or b'').decode('utf-8'))
        ck('char_b THIEU [2], khong ghi file',
           by['char_b']['missing'] == [2] and by['char_b']['status'] is None
           and not os.path.exists(os.path.join(raw_dir, 'char_b.csv')))
        ck('char_c OK (chunk 1-based duoc normalize)',
           by['char_c']['status'] == 'OK'
           and open(os.path.join(raw_dir, 'char_c.csv'), 'rb').read() == b'xyz')
        ck('mystery khong catalog -> mac dinh .csv, OK',
           by['mystery']['ext'] == 'csv' and by['mystery']['status'] == 'OK'
           and open(os.path.join(raw_dir, 'mystery.csv'), 'rb').read() == b'hello')
        ck('catalog.json dung 2 entry',
           json.load(open(cat_path, encoding='utf-8')) ==
           {'char_a': {'ext': 'csv', 'bytes': 100},
            'char_b': {'ext': 'csv', 'bytes': 50}})
        ck('P1ERR ghi nhan', st.p1err == ['char_b|enc nil'])
        ck('P1GO/P1DONE files=4', st.go == 4 and st.done == 4)
        ck('1 dong gay dinh dang -> canh bao tong = 1', st.broken == 1)
        ck('noise + tag la bi bo qua im lang (broken=0 phan con lai, khong len catalog)',
           set(st.catalog) == {'char_a', 'char_b'} and set(st.files) ==
           {'char_a', 'char_b', 'char_c', 'mystery'})
        ck('broken_f khong xuat hien trong report', 'broken_f' not in by)
        ck('Tong OK = 3', ok == 3)

        fails = 0
        for label, passed in checks:
            print('  [%s] %s' % ('PASS' if passed else 'FAIL', label))
            fails += 0 if passed else 1
        print('SELF-TEST: %d/%d PASS' % (len(checks) - fails, len(checks)))
        return fails == 0
    finally:
        os.remove(log_path)
        shutil.rmtree(tmp_out, ignore_errors=True)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument('logs', nargs='*', default=[DEFAULT_LOG],
                    help='log file (default: %s)' % DEFAULT_LOG)
    ap.add_argument('--out', default=DEFAULT_OUT)
    ap.add_argument('--catalog', default=DEFAULT_CATALOG)
    ap.add_argument('--selftest', action='store_true')
    args = ap.parse_args(argv)
    if args.selftest:
        return 0 if self_test() else 1
    if not args.logs:
        args.logs = [DEFAULT_LOG]
    for p in args.logs:
        if not os.path.isfile(p):
            print('khong tim thay log: %s' % p, file=sys.stderr)
            return 2
    run(args.logs, args.out, args.catalog)
    return 0


if __name__ == '__main__':
    sys.exit(main())
