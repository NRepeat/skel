# Functions: rules for the signatures and types a skeleton declares

How skel uses this:
- Skeleton agent reads this file on every skeleton, before writing stubs.
- skel-check (skeleton stage) applies the `[check]` rules mechanically (table at the end); the skeleton
  gate judges the rest. Severity per rule: `error` fails the check, `warn` is reported to the gate;
  `.skel/policy.json` `checks: { "<id>": "error" | "warn" | "off" }` overrides it.
- A rule is a default, not a law: break it only with a reason on the contract line
  (`why: <rule id> <reason>`, e.g. `why: F-flag the wire format has the bit`); skel-check then skips that
  rule for that function or type.
- Reuse before declaring (F-dup): search the existing code first (codegraph when available, else grep).
- Distilled from the refactoring.guru catalog; links point to the full technique.

Format: `id — smell → do`, the links, then one example: a bad and a good signature and the reason
(`<rationale>`, the one line the agent prompts carry beside the id). The id is the same in the prompt, in
skel-check's output, in gate notes and in the task records. `lang="any"` is language-neutral; several
`lang` on one rule show where the languages differ. A test runs skel-check on the examples.

## Parameters

F-params [check] — more than 4 params → group the ones that travel together into one record type.
  https://refactoring.guru/introduce-parameter-object
<example rule="F-params">
<bad lang="ts">export function quote(from: City, to: City, adults: number, kids: number, currency: Currency): Price</bad>
<good lang="ts">export function quote(trip: TripQuery): Price</good>
<rationale>Many positions are easy to swap, and one more breaks every caller; a record names them.</rationale>
</example>
F-whole — caller unpacks 2+ fields of one object to pass them → take the object.
  Exception: the function must accept data from several sources → keep the fields.
  https://refactoring.guru/preserve-whole-object
<example rule="F-whole">
<bad lang="ts">export function label(street: Street, city: City, zip: Zip): Label</bad>
<good lang="ts">export function label(address: Address): Label</good>
<rationale>When the function needs one more field, the callers stay as they are.</rationale>
</example>
F-flag [check] — boolean (or 2-value enum) param that picks a code path → one function per path.
  Exempt: a setter of a boolean property (`setVisible(v)`).
  https://refactoring.guru/replace-parameter-with-explicit-methods
<example rule="F-flag">
<bad lang="ts">export function send(msg: Message, urgent: boolean): void</bad>
<good lang="ts">export function send(msg: Message): void
export function sendUrgent(msg: Message): void</good>
<bad lang="py">def send(msg: Message, *, urgent: bool = False) -> None: ...</bad>
<good lang="py">def send(msg: Message) -> None: ...
def send_urgent(msg: Message) -> None: ...</good>
<rationale>A flag is two functions under one name: two contracts, and a call that does not say which.</rationale>
</example>
F-merge — 2+ functions identical except for one constant → one function, that value as a param.
  Stop when the param starts switching behaviour: that is F-flag again.
  https://refactoring.guru/parameterize-method
<example rule="F-merge">
<bad lang="ts">export function raiseFivePercent(price: Price): Price
export function raiseTenPercent(price: Price): Price</bad>
<good lang="ts">export function raiseBy(price: Price, rate: Rate): Price</good>
<rationale>One contract to hold instead of copies that drift apart.</rationale>
</example>
F-derive — param the callee can get itself (from another param or its own state) → drop it.
  Unused param → drop it. Add a param only when the data is reachable no other way.
  https://refactoring.guru/replace-parameter-with-method-call
  https://refactoring.guru/remove-parameter
  https://refactoring.guru/add-parameter
<example rule="F-derive">
<bad lang="ts">export function total(order: Order, itemCount: number): Money</bad>
<good lang="ts">export function total(order: Order): Money</good>
<rationale>Two sources for one fact can disagree.</rationale>
</example>
F-mutate [check] — result delivered by changing an argument → return it. Params are read-only.
  https://refactoring.guru/remove-assignments-to-parameters
<example rule="F-mutate">
<bad lang="ts">/** Fills list with the open orders. */
export function collectOpen(list: Order[]): void</bad>
<good lang="ts">/** The open orders. */
export function openOrders(orders: readonly Order[]): readonly Order[]</good>
<bad lang="py">def collect_open(out: list[Order]) -> None:
    """Appends to out the open orders."""</bad>
<good lang="py">def open_orders(orders: Sequence[Order]) -> list[Order]:
    """The open orders."""</good>
<bad lang="go">func CollectOpen(out *[]Order) {</bad>
<good lang="go">func OpenOrders(orders []Order) []Order {</good>
<bad lang="rs">pub fn collect_open(out: &mut Vec<Order>) {}</bad>
<good lang="rs">pub fn open_orders(orders: &[Order]) -> Vec<Order> {}</good>
<rationale>A result hidden in an argument is not in the signature, so no test or type sees it.</rationale>
</example>

## One function, one job

F-split [check] — Ensures fall into 2+ clusters about unrelated inputs/outputs, or the name holds
  "And"/"Or" → one function per cluster. One Ensures cluster per function.
  https://refactoring.guru/extract-method
<example rule="F-split">
<bad lang="ts">export function validateAndSave(order: Order): OrderId</bad>
<good lang="ts">export function validate(order: Order): ValidOrder
export function save(order: ValidOrder): OrderId</good>
<rationale>Each job is tested and sent back for rework alone.</rationale>
</example>
F-steps — long algorithm hidden behind one signature → declare its steps as their own functions
  with typed intermediate values, so each is tested alone (contracts.md: expose intermediates).
  Steps that share many locals (>3) → one small stateful object whose methods are the steps.
  https://refactoring.guru/extract-method
  https://refactoring.guru/replace-temp-with-query
  https://refactoring.guru/extract-variable
  https://refactoring.guru/replace-method-with-method-object
<example rule="F-steps">
<bad lang="ts">export function importCsv(text: Csv): Report</bad>
<good lang="ts">export function parseRows(text: Csv): Rows
export function dropRepeats(rows: Rows): Rows
export function report(rows: Rows): Report</good>
<rationale>A fault in a hidden step can be masked by the steps after it.</rationale>
</example>
F-cqs [check] — function returns a value AND changes state → split into a query and a command.
  Exception: atomic read-and-change (pop, claim, delete-returning-count) → keep, write `atomic:`
  on the contract line.
  https://refactoring.guru/separate-query-from-modifier
<example rule="F-cqs">
<bad lang="ts">/** WHEN key missing THEN stores the default */
export function getSetting(key: Key): Setting</bad>
<good lang="ts">export function getSetting(key: Key): Setting
/** WHEN key missing THEN stores the default */
export function storeDefault(key: Key): void</good>
<rationale>A read that writes cannot be called twice, cached or asserted on safely.</rationale>
</example>
F-name [check] — name says how or nothing (`handle`, `process`, `doWork`, `data`, `manager`,
  `helper`, `util`) or disagrees with Ensures → name the result or the effect.
  https://refactoring.guru/rename-method
<example rule="F-name">
<bad lang="ts">export function processData(order: Order): Invoice</bad>
<good lang="ts">export function invoiceFor(order: Order): Invoice</good>
<rationale>The caller reads the name, not the body.</rationale>
</example>
F-inline — function whose body is as clear as its name, one caller, no own Ensures → no stub;
  the caller's contract covers it.
  https://refactoring.guru/inline-method
<example rule="F-inline">
<bad lang="ts">export function checkout(cart: Cart): Order
/** The cart's items; called by checkout only. */
export function itemsOf(cart: Cart): Items</bad>
<good lang="ts">export function checkout(cart: Cart): Order</good>
<rationale>A stub with nothing to check is only a name to keep in step.</rationale>
</example>
F-export — export only what another module calls. Helpers stay unexported (or absent from spec).
  https://refactoring.guru/hide-method
<example rule="F-export">
<bad lang="ts">export function price(order: Order): Money
/** Called by price only. */
export function roundCents(sum: Money): Money</bad>
<good lang="ts">export function price(order: Order): Money</good>
<rationale>Every export is a promise to other modules; an unexported helper can change freely.</rationale>
</example>
F-dup [check] — a function that already exists (same name, or the same typed signature) declared again
  → reuse it and write `reuses: <path#symbol>` on the caller's contract line, no new stub; if it does not
  fit, `new: <why>`. Search first: codegraph (`codegraph query <name>`, its MCP tools), else grep.
<example rule="F-dup">
<given lang="ts" file="src/text.ts">export function slugify(title: string): string</given>
<bad lang="ts">/** A URL slug. */
export function slugify(title: string): string</bad>
<good lang="ts">/** The page of a title. reuses: src/text.ts#slugify */
export function pageFor(title: Title): Page</good>
<rationale>Two copies of one function drift apart, and a fix reaches only one of them.</rationale>
</example>

## Creation

F-factory — construction validates, derives fields or picks a variant → named factory function
  returning the type (and @throws for invalid input). Plain field assignment → plain constructor.
  https://refactoring.guru/replace-constructor-with-factory-method
<example rule="F-factory">
<bad lang="ts">export declare class Money { constructor(text: string) }</bad>
<good lang="ts">/** @throws InvalidAmount WHEN text is not an amount */
export function parseMoney(text: string): Money</good>
<bad lang="go">// MustMoney panics on a bad text.
func MustMoney(text string) Money {</bad>
<good lang="go">// ParseMoney fails with ErrInvalidAmount.
func ParseMoney(text string) (Money, error) {</good>
<bad lang="rs">/// Panics on a bad text.
pub fn money(text: &str) -> Money {}</bad>
<good lang="rs">pub fn parse_money(text: &str) -> Result<Money, InvalidAmount> {}</good>
<rationale>The name and the error say what can go wrong; a bare constructor cannot.</rationale>
</example>
F-immutable — field fixed after creation (id, createdAt) → readonly, set in factory, no setter.
  https://refactoring.guru/remove-setting-method
<example rule="F-immutable">
<bad lang="ts">export declare class Order {
  id: OrderId
}</bad>
<good lang="ts">export declare class Order {
  readonly id: OrderId
}</good>
<bad lang="py">@dataclass
class Order:
    id: OrderId</bad>
<good lang="py">@dataclass(frozen=True)
class Order:
    id: OrderId</good>
<bad lang="go">type Order struct { ID OrderID }</bad>
<good lang="go">type Order struct { id OrderID }
func (o Order) ID() OrderID {</good>
<bad lang="rs">pub struct Order { pub id: OrderId }</bad>
<good lang="rs">pub struct Order { id: OrderId }</good>
<rationale>What never changes after creation should not be changeable by mistake.</rationale>
</example>

## Errors and absent values

F-sentinel [check] — failure signalled by a special value (`-1`, `null`, `false`, `""`) → a named
  error in @throws, or an explicit result type (`Result<T, E>`, `(T, error)`).
  https://refactoring.guru/replace-error-code-with-exception
<example rule="F-sentinel">
<bad lang="ts">/** @returns the position, -1 if the item is missing */
export function positionOf(item: Item, list: Items): number</bad>
<good lang="ts">/** @throws ItemNotFound WHEN item is not in list */
export function positionOf(item: Item, list: Items): number</good>
<bad lang="py">def position_of(item: Item, items: Items) -> int:
    """Returns -1 if the item is missing."""</bad>
<good lang="py">@raises(ItemNotFound, when=lambda item, items: item not in items)
def position_of(item: Item, items: Items) -> int:
    """The position of the item."""</good>
<bad lang="go">// Returns -1 if the item is missing
func PositionOf(item Item, items []Item) int {</bad>
<good lang="go">// Fails with ErrItemNotFound
func PositionOf(item Item, items []Item) (int, error) {</good>
<bad lang="rs">/// Returns -1 if the item is missing
pub fn position_of(item: &Item, items: &[Item]) -> i64 {}</bad>
<good lang="rs">pub fn position_of(item: &Item, items: &[Item]) -> Result<usize, ItemNotFound> {}</good>
<rationale>A special value passes for a real one when the caller forgets to check it.</rationale>
</example>
F-test-first — failure the caller can foresee cheaply (empty, missing key) → expose a predicate or
  return an option; reserve @throws for what the caller cannot check beforehand.
  https://refactoring.guru/replace-exception-with-test
<example rule="F-test-first">
<bad lang="ts">/** @throws EmptyCart WHEN cart has no items */
export function checkout(cart: Cart): Order</bad>
<good lang="ts">export function isEmpty(cart: Cart): boolean
/** Requires: not isEmpty(cart) */
export function checkout(cart: Cart): Order</good>
<rationale>A foreseeable case is an ordinary branch; an exception is for the unexpected.</rationale>
</example>
F-absent — "may be missing" → option type in the signature (`T | undefined`, `Option<T>`) with the
  WHEN in Ensures. 3+ callers all doing the same default on absence → return a null object that
  carries that default instead.
  https://refactoring.guru/introduce-null-object
<example rule="F-absent">
<bad lang="ts">/** The user, if there is one. */
export function findUser(user: UserId): User</bad>
<good lang="ts">/** WHEN no such user THEN undefined */
export function findUser(user: UserId): User | undefined</good>
<bad lang="py">def find_user(user: UserId) -> User:
    """The user, if there is one."""</bad>
<good lang="py">def find_user(user: UserId) -> User | None:
    """WHEN no such user THEN None"""</good>
<bad lang="go">// FindUser is the user, the zero User when missing.
func FindUser(user UserID) User {</bad>
<good lang="go">// WHEN no such user THEN nil
func FindUser(user UserID) *User {</good>
<bad lang="rs">/// The user, if there is one.
pub fn find_user(user: UserId) -> User {}</bad>
<good lang="rs">/// WHEN no such user THEN None
pub fn find_user(user: UserId) -> Option<User> {}</good>
<rationale>With absence in the type, the type checker makes every caller deal with it.</rationale>
</example>
F-requires — function assumes something about its input → state it as a `Requires:` line.
  Bug if violated → assertion. Caused by user/system input → named error in @throws.
  https://refactoring.guru/introduce-assertion
<example rule="F-requires">
<bad lang="ts">/** The average. */
export function mean(list: Numbers): number</bad>
<good lang="ts">/** The average.
 * Requires: list is not empty */
export function mean(list: Numbers): number</good>
<rationale>An unstated assumption is found by whoever breaks it first.</rationale>
</example>

## Conditions inside contracts

F-guards — edge cases first: Ensures list the special WHENs (empty, missing, limit) before the
  main path, each ending the function. No nested WHEN inside WHEN.
  https://refactoring.guru/replace-nested-conditional-with-guard-clauses
<example rule="F-guards">
<bad lang="ts">/** WHEN order paid THEN WHEN stock left THEN shipped, else on backorder */
export function ship(order: Order): Shipment</bad>
<good lang="ts">/** WHEN order unpaid THEN refused
 * WHEN order paid, no stock left THEN on backorder
 * WHEN order paid, stock left THEN shipped */
export function ship(order: Order): Shipment</good>
<rationale>Each line is one predicate and one test; a nested line is several at once.</rationale>
</example>
F-predicate — compound condition with a business meaning → a named predicate function with its own
  contract (`isEligible(order)`), referenced by name in the caller's Ensures.
  https://refactoring.guru/decompose-conditional
<example rule="F-predicate">
<bad lang="ts">/** WHEN user is adult, without debt, in an allowed country THEN a loan offer */
export function offer(user: User): Offer</bad>
<good lang="ts">export function isEligible(user: User): boolean
/** WHEN isEligible(user) THEN a loan offer */
export function offer(user: User): Offer</good>
<rationale>The business rule gets one name, one test and one place to change.</rationale>
</example>
F-same-result — several WHENs with the same THEN → one WHEN joining them (or one predicate).
  The same effect in every branch → one unconditional Ensures line, not repeated per WHEN.
  https://refactoring.guru/consolidate-conditional-expression
  https://refactoring.guru/consolidate-duplicate-conditional-fragments
<example rule="F-same-result">
<bad lang="ts">/** WHEN part is missing THEN refused
 * WHEN part is expired THEN refused */
export function accept(part: Part): Verdict</bad>
<good lang="ts">/** WHEN part is missing or expired THEN refused */
export function accept(part: Part): Verdict</good>
<rationale>One result, one line: nobody has to ask whether the branches differ.</rationale>
</example>

## Kinds and variants

F-kind-label — a kind field that only labels data, no behaviour depends on it → a closed type
  (string-literal union / enum), never a bare string or int.
  https://refactoring.guru/replace-type-code-with-class
<example rule="F-kind-label">
<bad lang="ts">export interface Ticket {
  readonly priority: string
}</bad>
<good lang="ts">export interface Ticket {
  readonly priority: 'low' | 'high'
}</good>
<bad lang="py">class Ticket(TypedDict):
    priority: str</bad>
<good lang="py">class Ticket(TypedDict):
    priority: Literal["low", "high"]</good>
<bad lang="go">type Ticket struct { Priority string }</bad>
<good lang="go">type Priority uint8 // constants PriorityLow, PriorityHigh
type Ticket struct { Priority Priority }</good>
<bad lang="rs">pub struct Ticket { priority: String }</bad>
<good lang="rs">pub enum Priority { Low, High }
pub struct Ticket { priority: Priority }</good>
<rationale>A closed type turns a typo into a compile error and lists every value.</rationale>
</example>
F-kind-behaviour — behaviour depends on kind:
  - < 3 variants, or variants change together → one function, exhaustive switch over the closed type;
  - ≥ 3 variants that change independently (own rules, own owner, added over time) → one
    implementation per variant behind a shared signature (pattern: strategy, see patterns.md);
  - kind changes during the object's life → pattern: state.
  https://refactoring.guru/replace-conditional-with-polymorphism
  https://refactoring.guru/replace-type-code-with-subclasses
  https://refactoring.guru/replace-type-code-with-state-strategy
<example rule="F-kind-behaviour">
<bad lang="ts">/** Ups, Dhl and Post rates, each with its own rules and owner. */
export function rate(carrier: Carrier, parcel: Parcel): Money</bad>
<good lang="ts">/** pattern: strategy */
export interface CarrierRate { rate(parcel: Parcel): Money }
export declare class Ups implements CarrierRate { rate(parcel: Parcel): Money }
export declare class Dhl implements CarrierRate { rate(parcel: Parcel): Money }
export declare class Post implements CarrierRate { rate(parcel: Parcel): Money }</good>
<rationale>Variants that change apart live apart; fewer than that, and the indirection costs more.</rationale>
</example>
F-iface1 [check] — interface/abstract type with fewer than 2 implementations in this change → drop
  it, use the concrete type. Exempt: a port to an external system that tests replace with a fake
  (write `port: <system>` on the contract line).
  https://refactoring.guru/extract-interface
  https://refactoring.guru/collapse-hierarchy
<example rule="F-iface1">
<bad lang="ts">export interface Orders { save(order: Order): void }
export declare class PgOrders implements Orders { save(order: Order): void }</bad>
<good lang="ts">export declare class Orders { save(order: Order): void }</good>
<bad lang="py">class Orders(Protocol):
    def save(self, order: Order) -> None: ...
class PgOrders(Orders):
    def save(self, order: Order) -> None: ...</bad>
<good lang="py">class Orders:
    def save(self, order: Order) -> None: ...</good>
<bad lang="go">type Orders interface { Save(order Order) error }
type PgOrders struct {}
func (p PgOrders) Save(order Order) error {</bad>
<good lang="go">type Orders struct {}
func (o Orders) Save(order Order) error {</good>
<bad lang="rs">pub trait Orders { fn save(&self, order: &Order); }
pub struct PgOrders {}
impl Orders for PgOrders {}</bad>
<good lang="rs">pub struct Orders {}</good>
<rationale>An interface with one implementation is a second copy of it to keep in step.</rationale>
</example>
F-variants-as-data — variants differ only in constant values → one type with fields, no subtypes.
  https://refactoring.guru/replace-subclass-with-fields
<example rule="F-variants-as-data">
<bad lang="ts">export declare class GoldTier extends Tier { readonly discount: Rate }
export declare class SilverTier extends Tier { readonly discount: Rate }</bad>
<good lang="ts">export interface Tier { readonly name: TierName; readonly discount: Rate }</good>
<rationale>A value is a row of data; a new variant should not need a new type.</rationale>
</example>

## Data types

F-magic [check] — number with a meaning (limits, timeouts, rates, sizes) in a signature default or
  contract → a declared named constant, referenced by name. 0, 1, -1 as plain counters are fine.
  https://refactoring.guru/replace-magic-number-with-symbolic-constant
<example rule="F-magic">
<bad lang="ts">export declare function retry(job: Job, times = 5): Outcome</bad>
<good lang="ts">export const MAX_TRIES = 5
export declare function retry(job: Job, times = MAX_TRIES): Outcome</good>
<bad lang="go">// WHEN body over 4096 bytes THEN ErrTooLarge
func Read(body Body) (Doc, error) {</bad>
<good lang="go">const MaxBody = 4096
// WHEN body over MaxBody THEN ErrTooLarge
func Read(body Body) (Doc, error) {</good>
<rationale>A name says why the number is that, and one place changes it.</rationale>
</example>
F-primitive [check] — a domain concept with format or rules (money, email, currency, id of a
  specific entity, date range) passed as a raw string/number → small value type with its own
  factory (F-factory). Most valuable when the concept appears in many signatures.
  https://refactoring.guru/replace-data-value-with-object
<example rule="F-primitive">
<bad lang="ts">export function register(email: string): User
export function invite(email: string): Invite
export function unsubscribe(email: string): void</bad>
<good lang="ts">/** @throws InvalidEmail WHEN text is not an email */
export function parseEmail(text: string): Email
export function register(email: Email): User
export function invite(email: Email): Invite
export function unsubscribe(email: Email): void</good>
<bad lang="py">def register(email: str) -> User: ...
def invite(email: str) -> Invite: ...
def unsubscribe(email: str) -> None: ...</bad>
<good lang="py">Email = NewType("Email", str)
def register(email: Email) -> User: ...
def invite(email: Email) -> Invite: ...
def unsubscribe(email: Email) -> None: ...</good>
<bad lang="go">func Register(email string) User {
func Invite(email string) Invitation {
func Unsubscribe(email string) error {</bad>
<good lang="go">type Email string
func Register(email Email) User {
func Invite(email Email) Invitation {
func Unsubscribe(email Email) error {</good>
<bad lang="rs">pub fn register(email: &str) -> User {}
pub fn invite(email: &str) -> Invite {}
pub fn unsubscribe(email: &str) {}</bad>
<good lang="rs">pub struct Email(String);
pub fn register(email: &Email) -> User {}
pub fn invite(email: &Email) -> Invite {}
pub fn unsubscribe(email: &Email) {}</good>
<rationale>Checked once in the factory, valid everywhere after; a raw string is checked nowhere or everywhere.</rationale>
</example>
F-tuple [check] — array/tuple whose positions mean different things → record with named fields.
  Exempt: the language's own result idioms (Go `(T, error)`, comma-ok `(T, bool)`).
  https://refactoring.guru/replace-array-with-object
<example rule="F-tuple">
<bad lang="ts">export function locate(text: Source): [Line, Column]</bad>
<good lang="ts">export function locate(text: Source): Position</good>
<bad lang="py">def locate(text: Source) -> tuple[Line, Column]: ...</bad>
<good lang="py">def locate(text: Source) -> Position: ...</good>
<bad lang="go">func Locate(text Source) (Line, Column, error) {</bad>
<good lang="go">func Locate(text Source) (Position, error) {</good>
<bad lang="rs">pub fn locate(text: &Source) -> (Line, Column) {}</bad>
<good lang="rs">pub fn locate(text: &Source) -> Position {}</good>
<rationale>A position carries no meaning; a field name does.</rationale>
</example>
F-value-ref — small, immutable, compared by content (Money, Range) → value type, copy freely.
  Has identity and is changed in place, shared by many (Customer) → one entity, referenced by id.
  https://refactoring.guru/change-reference-to-value
  https://refactoring.guru/change-value-to-reference
<example rule="F-value-ref">
<bad lang="ts">export function charge(amount: MoneyId): Receipt
export function rename(copy: Customer, name: Name): Customer</bad>
<good lang="ts">export function charge(amount: Money): Receipt
export function rename(customer: CustomerId, name: Name): Customer</good>
<rationale>Copies of one entity drift apart; a shared value adds a lookup for nothing.</rationale>
</example>
F-collection [check] — type exposes its internal collection mutably → return a read-only view,
  declare add/remove operations with their own Ensures.
  https://refactoring.guru/encapsulate-collection
<example rule="F-collection">
<bad lang="ts">export declare class Cart { items(): Item[] }</bad>
<good lang="ts">export declare class Cart { items(): readonly Item[]; add(item: Item): void }</good>
<bad lang="py">class Cart:
    def items(self) -> list[Item]: ...</bad>
<good lang="py">class Cart:
    def items(self) -> Sequence[Item]: ...
    def add(self, item: Item) -> None: ...</good>
<bad lang="go">func (c Cart) Items() []Item {</bad>
<good lang="go">func (c Cart) Items() iter.Seq[Item] {
func (c Cart) Add(item Item) error {</good>
<bad lang="rs">impl Cart {
    pub fn items(&mut self) -> &mut Vec<Item> {}
}</bad>
<good lang="rs">impl Cart {
    pub fn items(&self) -> &[Item] {}
    pub fn add(&mut self, item: Item) {}
}</good>
<rationale>A caller holding the list changes the type's state past every rule the type has.</rationale>
</example>
F-field [check] — public mutable field on an exported type → readonly field, or a method with a
  contract if writes have rules.
  https://refactoring.guru/encapsulate-field
<example rule="F-field">
<bad lang="ts">export declare class Account {
  balance: Money
}</bad>
<good lang="ts">export declare class Account {
  readonly balance: Money
  deposit(sum: Money): void
}</good>
<rationale>A write anyone can make has no contract, so nothing can be ensured about the field.</rationale>
</example>
F-assoc — links between types one-way by default. Two-way only when both sides navigate it, and
  then an INVARIANTS.md entry says who keeps the two sides in sync.
  https://refactoring.guru/change-bidirectional-association-to-unidirectional
  https://refactoring.guru/change-unidirectional-association-to-bidirectional
<example rule="F-assoc">
<bad lang="ts">export interface Order { readonly customer: CustomerId }
export interface Customer { readonly orders: readonly OrderId[] }</bad>
<good lang="ts">export interface Order { readonly customer: CustomerId }</good>
<rationale>Two ends of one link can disagree; one end cannot.</rationale>
</example>
F-view-state — domain data never lives in UI/view types; the view reads a domain type.
  https://refactoring.guru/duplicate-observed-data
<example rule="F-view-state">
<bad lang="ts">export interface CartDialog { readonly items: readonly Item[]; readonly total: Money }</bad>
<good lang="ts">export interface CartDialog { readonly cart: Cart }</good>
<rationale>A copy in the view goes stale when the domain changes.</rationale>
</example>

## Modules and placement

F-module-split — one module/type holds two groups of fields+functions that never touch each other
  → two modules.
  https://refactoring.guru/extract-class
<example rule="F-module-split">
<bad lang="any">billing: charge(order), refund(order), renderReceipt(order), receiptLogo(shop)</bad>
<good lang="any">billing: charge(order), refund(order)
receipt: renderReceipt(order), receiptLogo(shop)</good>
<rationale>Two reasons to change in one module make each change touch the other.</rationale>
</example>
F-module-fold — module/type with almost nothing in it and no planned growth → fold into its user.
  https://refactoring.guru/inline-class
<example rule="F-module-fold">
<bad lang="any">ids: newOrderId()        (called by orders only)
orders: place(cart)</bad>
<good lang="any">orders: place(cart), newOrderId()</good>
<rationale>A module of one line costs a file, an import and a name for nothing.</rationale>
</example>
F-home — a function lives next to the data it reads most; a field lives with the functions that
  use it.
  https://refactoring.guru/move-method
  https://refactoring.guru/move-field
<example rule="F-home">
<bad lang="any">format: isOverdue(invoice)        (reads only invoice fields)</bad>
<good lang="any">invoice: isOverdue(invoice)</good>
<rationale>Data and its rules change together, so they are found together.</rationale>
</example>
F-chain — callers must walk `a.b().c()` to get work done → give `a` the function they need.
  A type that only forwards calls → remove it, callers use the target.
  https://refactoring.guru/hide-delegate
  https://refactoring.guru/remove-middle-man
<example rule="F-chain">
<bad lang="any">order.customer().address().zip()</bad>
<good lang="any">order.shippingZip()</good>
<rationale>A chain ties the caller to every type on the way.</rationale>
</example>
F-foreign — need a function a third-party type lacks → own function taking that type, or own wrapper
  module if there are several; never patch the library type.
  https://refactoring.guru/introduce-foreign-method
  https://refactoring.guru/introduce-local-extension
<example rule="F-foreign">
<bad lang="any">LibraryDate.nextWorkday = …        (patches the library's type)</bad>
<good lang="any">nextWorkday(date: LibraryDate): LibraryDate</good>
<rationale>A patched library type breaks for everyone at the library's next release.</rationale>
</example>

## Inheritance (most skeletons need none)

F-compose — prefer holding a value over extending a type. Subtype that uses only part of its parent
  → hold the parent as a field. Inherit only when the child is a full substitute (every parent
  Ensures holds for it) and would otherwise forward every call.
  https://refactoring.guru/replace-inheritance-with-delegation
  https://refactoring.guru/replace-delegation-with-inheritance
<example rule="F-compose">
<bad lang="ts">export declare class Stack extends ItemList { push(item: Item): void }</bad>
<good lang="ts">export declare class Stack {
  private readonly items: ItemList
  push(item: Item): void
}</good>
<rationale>A subtype inherits every promise of its parent, including the ones it cannot keep.</rationale>
</example>
F-shared — 2+ types repeat the same fields/functions → shared type or plain shared function;
  members used by only some subtypes → move them down to those; subtype no different from its parent
  → merge.
  https://refactoring.guru/extract-superclass
  https://refactoring.guru/pull-up-field
  https://refactoring.guru/pull-up-method
  https://refactoring.guru/push-down-field
  https://refactoring.guru/push-down-method
  https://refactoring.guru/extract-subclass
<example rule="F-shared">
<bad lang="ts">export interface Invoice { readonly created: Time; readonly author: UserId }
export interface Receipt { readonly created: Time; readonly author: UserId }</bad>
<good lang="ts">export interface Origin { readonly created: Time; readonly author: UserId }
export interface Invoice { readonly origin: Origin }
export interface Receipt { readonly origin: Origin }</good>
<rationale>A repeated group is one concept without a name.</rationale>
</example>
F-same-steps — 2+ functions run the same steps in the same order, one step differs → one function
  taking the differing step as a function param (pattern: template method only if subtypes already
  exist).
  https://refactoring.guru/form-template-method
<example rule="F-same-steps">
<bad lang="ts">export function exportCsv(rows: Rows): Text
export function exportJson(rows: Rows): Text</bad>
<good lang="ts">export function exportRows(rows: Rows, encode: (row: Row) => Text): Text</good>
<rationale>The shared order is written and tested once.</rationale>
</example>

## [check] rules — skel-check (`workspace/skel-lib/rules.cjs`)

TypeScript is parsed in full; Python, Go and Rust for every rule their signatures carry (F-field is
TypeScript only, F-iface1 also covers Python Protocol/ABC, Rust traits and Go interfaces by method set).

| id | detect | how | threshold | severity |
|---|---|---|---|---|
| F-params | params per function | signature parse (self/receiver not counted) | > 4 | error |
| F-flag | boolean-typed param | signature parse; skip `set<X>(v: bool)` | ≥ 1 | error |
| F-mutate | output through an argument | contract text: `<verb> <param>` (sets, fills, appends, updates, mutates, …) or `@param x — … in place`; or Go non-receiver pointer, Rust `&mut`, with no return value | ≥ 1 | error |
| F-split | unrelated Ensures clusters | contract text: group Ensures by the params they name; count disjoint groups. Also `And`/`Or` in the name | > 1 group | warn |
| F-cqs | query that writes | value-returning function (or name prefix get/is/has/find/list/count) whose Ensures contain a write verb (saves, writes, sets, deletes, sends, increments); skip `atomic:` | ≥ 1 | error |
| F-name | vague name | name token in deny-list: handle, process, manage, do, data, info, util, helper, manager, stuff | ≥ 1 | warn |
| F-sentinel | failure as special value | @returns text: `-1`, `null`/`nil`/`undefined`/`false`/empty "if"/"when"/"on" failure; `THEN -1`; nullable return type with no Ensures WHEN for it | ≥ 1 | error |
| F-iface1 | interface with one implementation | signature parse: interfaces/abstract types vs. implementers in `spec/`; skip `port:` | < 2 impls | warn |
| F-magic | unnamed numeric literal | contract text + param defaults: number other than 0, 1, -1 not equal to a declared constant's value; quoted text, ranges and a THEN echoing its WHEN skipped | ≥ 1 | error |
| F-primitive | domain concept as raw primitive | signature parse: param/field name matching id/email/url/amount/price/currency/date/phone typed string/number | same concept in ≥ 3 signatures | warn |
| F-tuple | positional mixed tuple | signature parse: tuple type with ≥ 2 differing element types; skip Go `(T, error)` and `(T, bool)` | ≥ 1 | error |
| F-collection | mutable collection exposed | signature parse: method/getter on exported type returning `T[]`/`Map`/`Set`/slice/`Vec` without readonly | ≥ 1 | error |
| F-field | public mutable field | signature parse: exported class field without `readonly` (TS); other languages by judgment | ≥ 1 | error |
| F-dup | function already exists | name (case and `_` aside) or typed signature equal to an exported function in the base (a scan), plus codegraph's index of the worktree by name; skip `reuses:` / `new:`; the file a stub mirrors is not a duplicate of itself | ≥ 1 | warn |

## Not used for skeletons

Body-level: invisible in a signature, the implementer's call.
- inline-temp — local variable detail.
- split-temporary-variable — local variable detail.
- remove-control-flag — loop control inside a body (F-guards covers the contract side).
- substitute-algorithm — swapping a body; the contract stays the same by definition.
- self-encapsulate-field — how a type reads its own private fields.
- pull-up-constructor-body — constructor code reuse between subtypes.

Coverage: 66 techniques — 60 merged into rules above, 6 skipped here.
