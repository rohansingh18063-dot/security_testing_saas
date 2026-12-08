"""Python side of the mutation generator. Run with `python -I`.

usage: pyfacts.py check <file>
       pyfacts.py facts <file> <kind|-> <comma-separated sensitive lines|->
Prints one JSON object. Never executes the file; it is only parsed with ast.
Line numbers are 1-based; columns are character offsets (ast gives UTF-8 byte offsets, converted here).
"""
import ast
import json
import re
import sys

SIMPLE = re.compile(r"""^(['"])([^'"\\\n]*)\1$""")


def load(path):
    with open(path, 'rb') as f:
        data = f.read()
    return data.decode('utf-8')


def main():
    mode, path = sys.argv[1], sys.argv[2]
    text = load(path)
    if mode == 'check':
        try:
            ast.parse(text)
            print(json.dumps({'ok': True, 'version': sys.version.split()[0]}))
        except SyntaxError as e:
            print(json.dumps({'ok': False, 'error': str(e)}))
        return
    kind = sys.argv[3] if len(sys.argv) > 3 else '-'
    sens = set(int(x) for x in sys.argv[4].split(',') if x and x != '-') if len(sys.argv) > 4 else set()
    lines = text.split('\n')
    if lines and lines[-1] == '':
        lines.pop()
    lines = [l.rstrip('\r') for l in lines]
    tree = ast.parse(text)

    def cc(lineno, col):  # utf-8 byte col -> char col
        return len(lines[lineno - 1].encode('utf-8')[:col].decode('utf-8', errors='ignore'))

    parents = {}
    for node in ast.walk(tree):
        for ch in ast.iter_child_nodes(node):
            parents[ch] = node

    # ---- statements
    stmts = []

    def has_yield(n):
        return any(isinstance(x, (ast.Await, ast.Yield, ast.YieldFrom, ast.NamedExpr)) for x in ast.walk(n))

    def visit_body(body, parent, depth):
        for i, s in enumerate(body):
            start = s.lineno
            decos = getattr(s, 'decorator_list', None)
            if decos:
                start = min([start] + [d.lineno for d in decos])
            first = i == 0
            doc = first and isinstance(s, ast.Expr) and isinstance(s.value, ast.Constant) and isinstance(s.value.value, str)
            if isinstance(s, ast.Expr):
                k = 'expr'
            elif isinstance(s, ast.Return):
                k = 'return'
            elif isinstance(s, (ast.Assign, ast.AugAssign)):
                k = 'assign'
            else:
                k = 'other'
            text0 = lines[start - 1]
            stmts.append({
                'startLine': start, 'endLine': s.end_lineno, 'indent': re.match(r'[ \t]*', text0).group(0),
                'depth': depth, 'kind': k, 'insertable': True,
                'inFuncBody': isinstance(parent, (ast.FunctionDef, ast.AsyncFunctionDef)),
                'plain': not has_yield(s), 'directive': bool(doc),
            })
            for field in ('body', 'orelse', 'finalbody'):
                sub = getattr(s, field, None)
                if isinstance(sub, list) and sub and isinstance(sub[0], ast.stmt):
                    visit_body(sub, s, depth + 1)
            for h in getattr(s, 'handlers', []) or []:
                visit_body(h.body, s, depth + 1)
            for c in getattr(s, 'cases', []) or []:
                visit_body(c.body, s, depth + 1)

    visit_body(tree.body, tree, 0)

    # ---- protected lines (continuation lines of multi-line strings)
    prot = set()
    for n in ast.walk(tree):
        if isinstance(n, (ast.Constant, ast.JoinedStr)) and getattr(n, 'end_lineno', None) and n.end_lineno > n.lineno:
            if isinstance(n, ast.JoinedStr) or isinstance(n.value, (str, bytes)):
                for l in range(n.lineno + 1, n.end_lineno + 1):
                    prot.add(l)

    in_joined = set()
    for n in ast.walk(tree):
        if isinstance(n, ast.JoinedStr):
            for ch in ast.walk(n):
                if ch is not n:
                    in_joined.add(id(ch))
    in_pattern = set()
    in_annot = set()
    for n in ast.walk(tree):
        if isinstance(n, ast.match_case):
            for ch in ast.walk(n.pattern):
                in_pattern.add(id(ch))
        if isinstance(n, ast.arg) and n.annotation is not None:
            for ch in ast.walk(n.annotation):
                in_annot.add(id(ch))
        if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and n.returns is not None:
            for ch in ast.walk(n.returns):
                in_annot.add(id(ch))
        if isinstance(n, ast.AnnAssign):
            for ch in ast.walk(n.annotation):
                in_annot.add(id(ch))

    def seg(n):
        if n.lineno != n.end_lineno:
            return None
        return lines[n.lineno - 1][cc(n.lineno, n.col_offset):cc(n.end_lineno, n.end_col_offset)]

    def is_doc(n):
        p = parents.get(n)
        return isinstance(p, ast.Expr)

    def simple_str(n):
        if not (isinstance(n, ast.Constant) and isinstance(n.value, str)):
            return None
        if id(n) in in_joined or id(n) in in_pattern or id(n) in in_annot or is_doc(n):
            return None
        s = seg(n)
        if s is None:
            return None
        m = SIMPLE.match(s)
        return m.group(2) if m else None

    def edit(n, text):
        return {'line': n.lineno, 'col': cc(n.lineno, n.col_offset), 'endCol': cc(n.end_lineno, n.end_col_offset), 'text': text}

    edits = []

    if kind == 'split-strings':
        for n in ast.walk(tree):
            body = simple_str(n)
            if body is not None and len(body) >= 4:
                q = seg(n)[0]
                k = len(body) // 2
                edits.append(edit(n, '(%s%s%s + %s%s%s)' % (q, body[:k], q, q, body[k:], q)))

    elif kind == 'quotes':
        for n in ast.walk(tree):
            body = simple_str(n)
            if body is not None:
                q = seg(n)[0]
                o = '"' if q == "'" else "'"
                edits.append(edit(n, o + body + o))

    elif kind == 'encode-strings':
        k = 0
        for n in sorted([x for x in ast.walk(tree) if isinstance(x, ast.Constant)], key=lambda x: (x.lineno, x.col_offset)):
            body = simple_str(n)
            if body is None or len(body) < 3 or n.lineno in sens or not re.match(r'^[\x20-\x7e]+$', body):
                continue
            import base64
            if k % 2 == 0:
                enc = base64.b64encode(body.encode()).decode()
                edits.append(edit(n, "__import__('base64').b64decode('%s').decode()" % enc))
            else:
                edits.append(edit(n, "bytes.fromhex('%s').decode()" % body.encode().hex()))
            k += 1

    elif kind == 'template-concat':
        def consumed(n):
            return False
        # f-string -> concatenation
        def visit(n):
            if isinstance(n, ast.JoinedStr) and n.lineno == n.end_lineno:
                parts, ok = [], True
                for v in n.values:
                    if isinstance(v, ast.Constant) and isinstance(v.value, str) and not re.search(r"""['"\\\n\r]""", v.value):
                        parts.append("'" + v.value + "'")
                    elif isinstance(v, ast.FormattedValue) and v.conversion == -1 and v.format_spec is None and seg(v.value) is not None:
                        parts.append('str(%s)' % seg(v.value))
                    else:
                        ok = False
                        break
                if ok and parts:
                    if not isinstance(n.values[0], ast.Constant):
                        parts.insert(0, "''")
                    edits.append(edit(n, '(' + ' + '.join(parts) + ')'))
                    return
            if isinstance(n, ast.BinOp) and isinstance(n.op, ast.Add) and n.lineno == n.end_lineno:
                ops = []
                cur = n
                while isinstance(cur, ast.BinOp) and isinstance(cur.op, ast.Add):
                    ops.insert(0, cur.right)
                    cur = cur.left
                ops.insert(0, cur)
                ok = simple_str(ops[0]) is not None and id(n) not in in_joined
                pieces = []
                if ok:
                    for o in ops:
                        s = simple_str(o)
                        if s is not None:
                            if '{' in s or '}' in s:
                                ok = False
                                break
                            pieces.append(('lit', s))
                        elif isinstance(o, ast.Constant):
                            ok = False
                            break
                        else:
                            sg = seg(o)
                            if sg is None or re.search(r"[\\#{}\n]", sg):
                                ok = False
                                break
                            pieces.append(('expr', sg))
                if ok:
                    exprs = ''.join(p[1] for p in pieces if p[0] == 'expr')
                    q = "'" if "'" not in exprs else ('"' if '"' not in exprs else None)
                    if q is not None:
                        body = ''.join(p[1] if p[0] == 'lit' else '{' + p[1] + '}' for p in pieces)
                        new = 'f' + q + body + q
                        try:
                            tr = ast.parse(new, mode='eval').body
                            want = [ast.dump(o) for o in ops if simple_str(o) is None]
                            got = [ast.dump(v.value) for v in tr.values if isinstance(v, ast.FormattedValue)]
                            if isinstance(tr, ast.JoinedStr) and want == got:
                                edits.append(edit(n, new))
                                return
                        except SyntaxError:
                            pass
            for ch in ast.iter_child_nodes(n):
                visit(ch)
        visit(tree)

    elif kind in ('rename-locals', 'alias-imports'):
        module_names = set()
        for s in tree.body:
            if isinstance(s, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                module_names.add(s.name)
            elif isinstance(s, (ast.Assign, ast.AnnAssign, ast.AugAssign)):
                for t in (s.targets if isinstance(s, ast.Assign) else [s.target]):
                    for x in ast.walk(t):
                        if isinstance(x, ast.Name):
                            module_names.add(x.id)
        declared_global = set()
        for n in ast.walk(tree):
            if isinstance(n, (ast.Global, ast.Nonlocal)):
                declared_global.update(n.names)
        joined_names = set()
        if sys.version_info < (3, 12):
            for n in ast.walk(tree):
                if isinstance(n, ast.JoinedStr):
                    joined_names.update(x.id for x in ast.walk(n) if isinstance(x, ast.Name))

        def rename_names(root, mapping):
            for n in ast.walk(root):
                if isinstance(n, ast.Name) and n.id in mapping:
                    edits.append({'line': n.lineno, 'col': cc(n.lineno, n.col_offset), 'endCol': cc(n.lineno, n.col_offset) + len(n.id), 'text': mapping[n.id]})
                elif isinstance(n, ast.arg) and n.arg in mapping:
                    edits.append({'line': n.lineno, 'col': cc(n.lineno, n.col_offset), 'endCol': cc(n.lineno, n.col_offset) + len(n.arg), 'text': mapping[n.arg]})

        if kind == 'rename-locals':
            counter = [0]
            kw = set()
            for n in ast.walk(tree):
                if isinstance(n, ast.Call):
                    for k in n.keywords:
                        if k.arg:
                            kw.add(k.arg)

            def funcs(node):
                for ch in ast.iter_child_nodes(node):
                    if isinstance(ch, (ast.FunctionDef, ast.AsyncFunctionDef)):
                        decorated = bool(ch.decorator_list)
                        names = set()
                        for n in ast.walk(ch):
                            if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store):
                                names.add(n.id)
                            if isinstance(n, ast.arg) and not decorated and n.arg not in ('self', 'cls') and n is not None:
                                names.add(n.arg)
                        # parameters of nested/decorated functions that may be called by keyword are left alone
                        for n in ast.walk(ch):
                            if n is not ch and isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
                                args = n.args
                                for a in args.posonlyargs + args.args + args.kwonlyargs + ([args.vararg] if args.vararg else []) + ([args.kwarg] if args.kwarg else []):
                                    names.discard(a.arg)
                        names -= module_names | declared_global | joined_names | kw
                        mapping = {}
                        for nm in sorted(names):
                            counter[0] += 1
                            mapping[nm] = 'v%d_%s' % (counter[0], nm)
                        # a name that is also read as a free variable of a nested function must stay consistent: textual rename is consistent
                        if mapping:
                            rename_names(ch, {k: v for k, v in mapping.items()})
                    else:
                        funcs(ch)
            funcs(tree)
        else:
            mapping = {}
            alias_edits = []
            for s in tree.body:
                if isinstance(s, ast.Import):
                    for a in s.names:
                        if '.' in a.name and not a.asname:
                            continue
                        loc = a.asname or a.name
                        if loc in declared_global or loc in joined_names:
                            continue
                        mapping[loc] = loc + '_al'
                        if a.lineno == a.end_lineno:
                            alias_edits.append({'line': a.lineno, 'col': cc(a.lineno, a.col_offset), 'endCol': cc(a.end_lineno, a.end_col_offset), 'text': '%s as %s_al' % (a.name, loc)})
                elif isinstance(s, ast.ImportFrom):
                    for a in s.names:
                        if a.name == '*':
                            continue
                        loc = a.asname or a.name
                        if loc in declared_global or loc in joined_names:
                            continue
                        mapping[loc] = loc + '_al'
                        if a.lineno == a.end_lineno:
                            alias_edits.append({'line': a.lineno, 'col': cc(a.lineno, a.col_offset), 'endCol': cc(a.end_lineno, a.end_col_offset), 'text': '%s as %s_al' % (a.name, loc)})
            # only keep names whose import alias edit was emitted
            emitted = {e['text'].split(' as ')[1][:-3] for e in alias_edits}
            mapping = {k: v for k, v in mapping.items() if k in emitted}
            rename_names(tree, mapping)
            edits.extend(alias_edits)

    print(json.dumps({'stmts': stmts, 'protectedLines': sorted(prot), 'edits': edits}))


main()
