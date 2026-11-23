// spec/<pkg>/contracts.go — the executable contracts of the stubs in spec/<pkg>/. Predicates only, no logic.
// skel-check copies this file into <pkg>/ as a test file and runs every entry against the implementation;
// Fn names the function, so the same file compiles against the stub here and the code there.
// Labels are the stub's Ensures lines, word for word. Keep the four types below as they are.
package parser

type skelContract struct {
	Fn       any       // the function itself
	Examples [][]any   // inputs: one argument list each
	Requires []skelPre // an input that fails one is skipped
	Ensures  []skelPost
	Throws   []skelErr // returned (errors.Is) exactly when When holds
}
type skelPre struct {
	Label string
	P     func(in []any) bool
}
type skelPost struct {
	Label string
	P     func(out, in []any) bool
}
type skelErr struct {
	Name string
	Err  error
	When func(in []any) bool
}

var SkelContracts = map[string]skelContract{
	"Parse": {
		Fn:       Parse,
		Examples: [][]any{{""}, {"a=1\n\nb=2"}, {"oops"}},
		Ensures: []skelPost{
			{"WHEN text is empty THEN Items empty and Skipped 0", func(out, in []any) bool {
				p := out[0].(Parsed)
				return in[0] != "" || (len(p.Items) == 0 && p.Skipped == 0)
			}},
		},
		Throws: []skelErr{{"ErrParse", ErrParse, func(in []any) bool { return in[0] == "oops" }}},
	},
	"Totals": {Fn: Totals, Examples: [][]any{{Parsed{}}}},
}
