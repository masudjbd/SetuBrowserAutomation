# Steps mode — DSL reference

Steps mode lets you write plain-text automation scripts that run directly in the browser without an LLM. One command per line.

Select **Steps** mode in the side panel, write your script, and press Send.

---

## Comments

Lines starting with `#` or `//` are ignored.

```
# This is a comment
// So is this
go to https://example.com
```

---

## Navigation

```
go to https://example.com
navigate to https://example.com
open https://example.com
```

---

## Tabs

```
open new tab
open new tab https://example.com
close tab
switch to tab 2
switch to tab "Gmail"
```

`switch to tab` matches by 1-based index or by partial tab title (case-insensitive).

---

## Clicking

```
click Login
click on "Sign in"
click the Submit button
click at 450 300
```

`click at X Y` uses pixel coordinates. All other forms resolve the element by visible text using fuzzy matching.

---

## Typing

```
type john@example.com into email
type hunter2 into password
fill email with john@example.com
fill in the search box with browser automation
```

The field is found by label, placeholder, `aria-label`, `name`, or `id`.

---

## Waiting

```
wait 2s
wait 500ms
wait for idle
wait for page to load
```

`wait for idle` waits until network activity and DOM mutations settle. Use sparingly — the runtime already waits automatically after each navigation and click.

---

## Scrolling

```
scroll down
scroll down 500
scroll up
scroll up 300
scroll to top
scroll to bottom
scroll to "Submit button"
```

`scroll down / up` with a number scrolls by that many pixels. `scroll to "text"` scrolls the matching element into view.

---

## Extracting data

```
extract from price as price
extract from .product-title as title
get text from body as pageText
get value from #order-id as orderId
```

`as <name>` saves the result into memory. Reference it later with `{{memory.name}}`.

Without `as`, the value is shown in the side panel output but not saved.

---

## Screenshots

```
screenshot
take screenshot
```

Captures the current viewport. The screenshot appears in the side panel and can be shared via integrations after the run.

---

## Memory

```
note "Payment complete" as status
remember {{memory.price}} as savedPrice
```

`note` stores a literal string. `remember` copies an existing memory value under a new key.

---

## Variable substitution

Use `{{memory.KEY}}` anywhere in a command to insert a stored value:

```
go to https://example.com/order/{{memory.orderId}}
type {{memory.name}} into full name
```

---

## Full example

```
# Log in and extract order total
go to https://shop.example.com/login
type me@example.com into email
type mypassword into password
click Sign in
wait for idle
go to https://shop.example.com/orders
extract from .order-total as total
screenshot
note "Extracted order total: {{memory.total}}" as summary
```
