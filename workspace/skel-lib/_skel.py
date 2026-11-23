"""spec/_skel.py: skel's contract helper, no dependencies. Written by `skel-check helper py`; never edit it
(skel-check compares it with its own copy).

    @examples(("",), ("a=1",))                                      # inputs every predicate runs on
    @ensures("WHEN text empty THEN items []", lambda r, text: text != "" or r.items == [])
    @raises("ParseError", when=lambda text: "=" not in text and text != "")
    def parse(text: str) -> "Parsed": ...

The stub's signature is the spec; the predicate is the truth; the label is one line.
"""
import copy as _copy
import inspect
import json
import warnings


def _meta(fn):
    if "__skel__" not in fn.__dict__:
        fn.__skel__ = {"examples": [], "strategies": None, "requires": [], "ensures": [], "raises": []}
    return fn.__skel__


# Decorators apply bottom-up; inserting at the front keeps the order they are written in.
def examples(*inputs):
    def deco(fn):
        _meta(fn)["examples"][:0] = [tuple(i) for i in inputs]
        return fn
    return deco


def strategies(build):
    """Property-based inputs, used when hypothesis is installed: build(st) -> one strategy per parameter."""
    def deco(fn):
        _meta(fn)["strategies"] = build
        return fn
    return deco


def requires(label, pred):
    def deco(fn):
        _meta(fn)["requires"].insert(0, (label, pred))
        return fn
    return deco


def ensures(label, pred):
    def deco(fn):
        _meta(fn)["ensures"].insert(0, (label, pred))
        return fn
    return deco


def raises(error, when):
    """The function raises `error` (a class name) exactly when `when(*args)` holds, and nothing otherwise."""
    def deco(fn):
        _meta(fn)["raises"].insert(0, (error if isinstance(error, str) else error.__name__, when))
        return fn
    return deco


def _ann(a):
    if a is inspect.Parameter.empty:
        return None
    return a if isinstance(a, str) else getattr(a, "__qualname__", None) or repr(a)


def describe(mod):
    out = {}
    for name, fn in vars(mod).items():
        m = getattr(fn, "__skel__", None)
        if m is None or not callable(fn):
            continue
        doc = (fn.__doc__ or "").strip()
        sig = inspect.signature(fn)
        out[name] = {
            "params": list(sig.parameters), "examples": len(m["examples"]),
            "types": [_ann(p.annotation) for p in sig.parameters.values()], "returns": _ann(sig.return_annotation),
            "arbitraries": m["strategies"] is not None, "requires": [r[0] for r in m["requires"]],
            "ensures": [e[0] for e in m["ensures"]], "throws": [r[0] for r in m["raises"]],
            "docLines": len([l for l in doc.splitlines() if l.strip()]),
        }
    return out


def _show(v):
    try:
        return json.dumps(v, default=repr)
    except Exception:
        return repr(v)


def _holds(p, args):
    try:
        return bool(p(*args))
    except Exception:
        return False


def check(impl, contracts, component="", st=None, samples=100):
    out = []
    for name, stub in vars(contracts).items():
        m = getattr(stub, "__skel__", None)
        if m is None or not callable(stub):
            continue
        at = f"{component}:{name}" if component else name
        fn = getattr(impl, name, None)
        if not callable(fn):
            out.append({"component": at, "rule": "missing", "detail": f"{name} is not defined in the implementation"})
            continue
        want, got = list(inspect.signature(stub).parameters), list(inspect.signature(fn).parameters)
        if want != got:
            out.append({"component": at, "rule": "signature", "detail": f"parameters {got}, the spec says {want}"})
        seen = set()

        def fail(rule, detail, args):
            if rule not in seen:
                seen.add(rule)
                out.append({"component": at, "rule": rule, "detail": detail, "counterexample": _show(list(args))})

        inputs = list(m["examples"])
        if st is not None and m["strategies"]:
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                s = st.tuples(*m["strategies"](st))
                inputs += [s.example() for _ in range(samples)]
        for args in inputs:
            if any(not _holds(p, args) for _, p in m["requires"]):
                continue
            due = [e for e, when in m["raises"] if _holds(when, args)]
            try:
                result = fn(*_copy.deepcopy(args))
            except Exception as e:  # noqa: BLE001 — every error is judged against the contract
                kinds = [c.__name__ for c in type(e).__mro__]
                msg = f"raised {kinds[0]}: {e}"
                if not due:
                    fail(f"unexpected {kinds[0]}", msg, args)
                elif not any(d in kinds for d in due):
                    fail(f"@raises {due[0]}", f"expected {' | '.join(due)}, {msg}", args)
                continue
            if due:
                fail(f"@raises {due[0]}", f"returned {_show(result)} instead of raising {' | '.join(due)}", args)
                continue
            for label, p in m["ensures"]:
                if not _holds(p, (result, *args)):
                    fail(label, f"result {_show(result)}", args)
    return out
