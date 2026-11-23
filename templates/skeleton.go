// spec/<path>/<file>.go — the stub of <path>/<file>.go. Signatures and types; every body panics.
// Contracts terse: one fact per line, Ensures as WHEN/THEN. Complex functions first.
// Beside it: contracts.go (templates/contracts.go). <path>/<file>.go holds the same declarations and one
// region per function: `// @skel:begin Parse` / func Parse(…) { panic("skeleton") } / `// @skel:end Parse`.
package parser

import "errors"

// ErrParse: a line is neither blank nor key=value.
var ErrParse = errors.New("parse")

// MaxItems: upper bound on items; shared with <package>.
const MaxItems = 1000

// Item is one key=value line.
type Item struct {
	Key   string
	Value int
}

// Parsed is what the next stage consumes.
type Parsed struct {
	Items   []Item
	Skipped int
}

// Parse turns text into items; exposes the skipped count for the next stage.
//
//	text — raw input
//	returns — items in input order, plus skipped lines
//	errors — ErrParse (wrapped with the line number)
//
// Ensures:
//
//	WHEN text is empty THEN Items empty and Skipped 0
//	WHEN a line is blank THEN Skipped + 1
//	WHEN more than MaxItems lines THEN ErrParse at line MaxItems+1
func Parse(text string) (Parsed, error) { panic("skeleton") }

// Totals sums values per key.
func Totals(p Parsed) map[string]int { panic("skeleton") }
