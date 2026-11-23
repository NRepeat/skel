// spec/src/<module>_contract.rs — the executable contracts of spec/src/<module>.rs. Predicates only.
// skel-check includes it in a generated test next to the module under check (the stub at the skeleton
// gate, the implementation at the code gate), so the module's names are in scope here without a `use`.
// Names, by convention (<fn> is the function, <what> a short slug):
//   examples_<fn>() -> Vec<(args…,)>           inputs; at least one; cover every Ensures and error
//   strategy_<fn>() -> impl Strategy<…>        optional, proptest inputs (when Cargo.toml has proptest)
//   requires_<fn>__<what>(args…) -> bool       precondition: an input that fails it is skipped
//   ensures_<fn>__<what>(args…, out: &Ret) -> bool   its `///` line is the Ensures line, word for word
//   raises_<fn>__<Variant>(args…) -> bool      the result is Err(<Variant>) exactly when this holds
// Predicates take the function's own parameter types. Examples hold owned values; a `&T` parameter is
// handed a reference to its example. Arguments and return types need Debug.

pub fn examples_parse() -> Vec<(&'static str,)> {
    vec![("",), ("a=1\n\nb=2",), ("oops",)]
}

/// WHEN text is empty THEN items [] and skipped 0
pub fn ensures_parse__empty(text: &str, out: &Result<Parsed, ParseError>) -> bool {
    !text.is_empty() || matches!(out, Ok(p) if p.items.is_empty() && p.skipped == 0)
}

/// WHEN a line is blank THEN skipped + 1
pub fn ensures_parse__blank(text: &str, out: &Result<Parsed, ParseError>) -> bool {
    let blank = text.lines().filter(|l| l.trim().is_empty()).count();
    matches!(out, Ok(p) if p.skipped == blank) || out.is_err()
}

pub fn raises_parse__BadLine(text: &str) -> bool {
    text.lines().any(|l| !l.trim().is_empty() && !l.contains('='))
}

pub fn raises_parse__TooMany(text: &str) -> bool {
    text.lines().count() > MAX_ITEMS
}

pub fn examples_totals() -> Vec<(Parsed,)> {
    vec![(Parsed { items: vec![], skipped: 0 },)]
}
