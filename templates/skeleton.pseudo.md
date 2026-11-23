# Writing the skeleton yourself (human mode)

You describe the functions; the skeleton agent only turns your description into stubs, contracts and
empty implementation files. It keeps your names, parameters, types and errors exactly, adds nothing, and
asks before filling a gap. Save the description in `.skel/tasks/<ID>/skeleton.pseudo.md`, or paste it in
the chat (the orchestrator saves it word for word).

Write each function in any of three forms, mixed as you like. The text may be in any language; only the
keywords `@requires`, `@ensures`, `@raises` are fixed (`WHEN … THEN …` and `КОГДА … ТО …` both work).

## 1. Pseudocode with decorators

```
parse(text) -> items, skipped
  @requires text — строка
  @ensures КОГДА text пустой ТО items []
  @ensures WHEN a line is blank THEN skipped + 1
  @raises ParseError КОГДА строка не вида key=value

totals(items) -> map key -> sum
  @ensures WHEN items [] THEN {}
```

- First line: the name, the parameters, what it returns.
- `@requires` — what must hold for the inputs.
- `@ensures` — one checkable guarantee per line: a situation and the result you can see.
- `@raises` — the error's name, then when it happens.

## 2. A typed signature with a docstring (the project's language)

```python
def compute_integral(integral: str) -> sympy.Expr:
    """Compute the integral symbolically and return its value as a sympy expression."""
```

```ts
function total(items: Item[]): number /** sum of price × qty, whole kopecks */
```

```rust
/// Percent from a discount code.
/// @raises CodeError::Invalid WHEN there is no dash
pub fn percent(code: &str) -> Result<u32, CodeError>
```

The types you write are kept exactly. Decorators may follow in the docstring or doc comment.

## 3. Free prose

```
Скидочный код: разобрать строку вида NAME-10 в процент; применить процент к сумме с округлением до копеек.
```

The agent proposes the signatures and contracts; nothing goes in until you accept it.

## What happens next

1. The agent reads it. Where a guarantee is missing or vague, an error has no name, or a function has
   no signature, it does not guess: it proposes the exact lines to add, for example
   `applyCode: add "@ensures WHEN qty is 0 THEN total 0"?` or `parseCode: name the error for an empty code?`
2. You accept, change or reject each one. The accepted lines join this description.
3. The agent writes spec/ from the accepted description. A script checks it 1:1: the same function
   names, the same number of parameters, your types, the same number of @requires and @ensures, the
   same error names. Nothing added, nothing dropped.
4. You approve the skeleton as usual; then the tests and the code are written against it.
