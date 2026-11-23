"""spec/<path>/<module>_contract.py: the stubs of <path>/<module>.py and their executable contracts.

The signatures here are the spec; the decorators are the truth; docstrings are one line. Helper:
`skel-check helper py > spec/_skel.py` (never edited). <path>/<module>.py holds the same names, each
function in a region:

    # @skel:begin parse
    def parse(text: str) -> Parsed:
        raise NotImplementedError
    # @skel:end parse
"""
from __future__ import annotations

from dataclasses import dataclass

from spec._skel import ensures, examples, raises

MAX_ITEMS = 1000


class ParseError(ValueError):
    """A line is neither blank nor key=value."""


@dataclass(frozen=True)
class Parsed:
    items: list[tuple[str, int]]
    skipped: int


def _bad(text):
    return any(l.strip() and "=" not in l for l in text.split("\n"))


@examples(("",), ("a=1\n\nb=2",), ("oops",))
@ensures("WHEN text is empty THEN items [] and skipped 0", lambda r, text: text != "" or (r.items == [] and r.skipped == 0))
@ensures("WHEN a line is blank THEN skipped + 1", lambda r, text: text == "" or r.skipped == sum(1 for l in text.split("\n") if not l.strip()))
@raises(ParseError, when=_bad)
def parse(text: str) -> Parsed:
    """Parse text into items; exposes the skipped count."""
    ...


@examples((Parsed([], 0),))
def totals(parsed: Parsed) -> dict[str, int]:
    """Sum of values per key."""
    ...
