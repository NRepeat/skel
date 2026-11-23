// spec/src/<module>.rs — the stub of src/<module>.rs. Types, signatures, constants; every body is
// todo!("skeleton"). Doc: one line of prose, `# Errors` naming the enum variants, `# Ensures` as WHEN/THEN.
// Its contract: spec/src/<module>_contract.rs (templates/skeleton_contract.rs). The implementation file
// src/<module>.rs holds the same items with one region per function, which is all the coder fills:
//
//     // @skel:begin parse
//     pub fn parse(text: &str) -> Result<Parsed, ParseError> {
//         todo!("skeleton")
//     }
//     // @skel:end parse

/// Why parsing failed.
#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum ParseError {
    #[error("line {0} is not key=value")]
    BadLine(usize),
    #[error("more than MAX_ITEMS lines")]
    TooMany,
}

/// Upper bound on items; shared with the caller.
pub const MAX_ITEMS: usize = 1000;

#[derive(Debug, Clone, PartialEq)]
pub struct Item {
    pub key: String,
    pub value: i64,
}

/// What the next stage consumes.
#[derive(Debug, Clone, PartialEq)]
pub struct Parsed {
    pub items: Vec<Item>,
    pub skipped: usize,
}

/// Parse text into items; exposes the skipped count for the next stage.
///
/// # Errors
/// - `ParseError::BadLine` — a line is neither blank nor key=value
/// - `ParseError::TooMany` — more than MAX_ITEMS lines
///
/// # Ensures
/// - WHEN text is empty THEN items [] and skipped 0
/// - WHEN a line is blank THEN skipped + 1
pub fn parse(text: &str) -> Result<Parsed, ParseError> {
    todo!("skeleton")
}

/// Sum of values per key.
pub fn totals(parsed: &Parsed) -> std::collections::BTreeMap<String, i64> {
    todo!("skeleton")
}
