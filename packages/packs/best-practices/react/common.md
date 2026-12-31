---
technology: react
updated: "2027-01-02"
---
# React: common rules

## Rules

### BP-REACT-001 Keep render pure
Components, state updaters and reducers only calculate and return. Do not change props, state or outer variables there, and do not write data or send events. React can call them twice or throw the result away.
Good: `const sorted = [...items].sort(byName);`
Bad: `items.sort(byName);` on a prop in the component body.

### BP-REACT-002 Do not read or write refs during render
A change of `ref.current` does not update the screen, and a render may run again or be dropped. Use refs in event handlers and effects, and state for shown values. Creating an object once with `if (ref.current === null)` is fine.
Good: `const onClick = () => { clicks.current += 1; };`
Bad: `return <p>{clicks.current}</p>;`

### BP-REACT-003 Do not define components inside components
A nested component or `lazy()` call makes a new type at every render, so React removes the old subtree with its state and focus. Declare them at module level.
Good: `function Row() { return <input />; } function Table() { return <Row />; }`
Bad: `function Table() { const Row = () => <input />; return <Row />; }`

### BP-REACT-004 Do not call components as functions
`Profile(props)` runs the hooks of `Profile` inside the caller, so a condition or a loop breaks the hook order and mixes state. Render components with JSX.
Good: `{isOpen && <Profile user={user} />}`
Bad: `{isOpen && Profile({ user })}`

### BP-REACT-005 Fix hook lint findings, do not silence them
Run `eslint-plugin-react-hooks` with its recommended config. Call Hooks in the same order on every render, never after an early return (`use` is allowed there). A disabled `exhaustive-deps` line hides stale values.
Good: `useEffect(() => connect(roomId), [roomId]);`
Bad: `useEffect(() => connect(roomId), []); // eslint-disable-line react-hooks/exhaustive-deps`

### BP-REACT-006 Replace state, do not mutate it
React skips the update when the new value is the same object. Create new arrays and objects, also for each changed nested level.
Good: `setItems((prev) => [...prev, item]);`
Bad: `items.push(item); setItems(items);`

### BP-REACT-007 Use an updater when new state needs old state
A state variable is fixed for one render. Repeated calls, or a call after `await` or in a timer, can use an old value and lose changes.
Good: `await save(); setCount((c) => c + 1);`
Bad: `await save(); setCount(count + 1);`

### BP-REACT-008 Do not copy props into state
`useState(props.value)` reads the prop only at the first render, so later changes are lost. Use the prop directly. For an editable draft, name the prop `initialValue`.
Good: `function Price({ value }) { return <b>{format(value)}</b>; }`
Bad: `const [value] = useState(props.value);`

### BP-REACT-009 Calculate derived data during render
Do not keep state that follows from props or other state, and do not sync it with an effect. The effect adds a render that shows old data.
Good: `const total = sum(items);`
Bad: `useEffect(() => setTotal(sum(items)), [items]);`

### BP-REACT-010 Handle user actions in event handlers
An effect runs because the component is shown, not because the user did something. A purchase or a message sent from an effect can be sent again on remount.
Good: `const onBuy = () => api.buy(product.id);`
Bad: `useEffect(() => { if (wantsToBuy) api.buy(product.id); }, [wantsToBuy]);`

### BP-REACT-011 Reset state with a key
When a component starts to show another entity, give it a `key` with the entity ID. A reset in an effect first shows the old state and easily misses a field.
Good: `<ProfileForm key={userId} userId={userId} />`
Bad: `useEffect(() => { setComment(''); }, [userId]);`

### BP-REACT-012 Stop in cleanup what an effect starts
Return a cleanup for each subscription, timer, observer and connection. Strict Mode runs setup, cleanup and setup again in development. Do not hide this with a "run once" ref.
Good: `useEffect(() => { const id = setInterval(poll, 1000); return () => clearInterval(id); }, []);`
Bad: `useEffect(() => { if (started.current) return; started.current = true; chat.connect(); }, []);`

### BP-REACT-013 Ignore old responses in effects
A slow response for an old value can arrive last and overwrite the new one. Abort the request or set a flag in cleanup, or use the data loader of the framework or a query library.
Good: `let stale = false; load(id).then((u) => { if (!stale) setUser(u); }); return () => { stale = true; };`
Bad: `useEffect(() => { load(id).then(setUser); }, [id]);`

### BP-REACT-014 Read external stores with useSyncExternalStore
`getSnapshot` must return the same value until the data changes, or React renders in a loop. With server rendering, also pass `getServerSnapshot`.
Good: `useSyncExternalStore(store.subscribe, store.getSnapshot, getServerSnapshot)`
Bad: `useSyncExternalStore(store.subscribe, () => ({ ...store.data }))`

### BP-REACT-015 Use stable keys from the data
The key decides which item keeps which state. An index mixes up state when items move, and a random key in render remounts every item each time.
Good: `{todos.map((t) => <Todo key={t.id} todo={t} />)}`
Bad: `{todos.map((t, i) => <Todo key={i} todo={t} />)}` in a list that can be sorted or filtered.

### BP-REACT-016 Do not put a number left of &&
`0 && <List />` puts `0` on the screen, and `NaN` is shown in the same way.
Good: `{items.length > 0 && <List items={items} />}`
Bad: `{items.length && <List items={items} />}`

### BP-REACT-017 Keep controlled inputs controlled
`value={undefined}` or `null` makes a text field uncontrolled until a string arrives. `value` without `onChange` or `readOnly` blocks typing. Use `?? ''`, or `defaultValue` for an uncontrolled field.
Good: `<input value={name ?? ''} onChange={onName} />`
Bad: `<input value={user?.name} onChange={onName} />`

### BP-REACT-018 Memoize only for a reason
With React Compiler, new code rarely needs `useMemo`, `useCallback` or `memo`, and existing calls stay until tests prove they can go. Without it, `memo` is useless when a prop is a new object at each render. Correct behavior must not depend on a memo.
Good: `const OPTIONS = { stacked: true }; <MemoChart options={OPTIONS} />`
Bad: `<MemoChart options={{ stacked: true }} />` with `memo` and no compiler.

### BP-REACT-019 Keep context values stable
A new provider value renders all consumers again. Without React Compiler, memoize object and function values, or split the context.
Good: `const auth = useMemo(() => ({ user, logout }), [user, logout]);`
Bad: `<Auth.Provider value={{ user, logout: () => api.logout() }}>`

### BP-REACT-020 Sanitize HTML for dangerouslySetInnerHTML
React does not clean this string, so use a maintained sanitizer, and replace `<` with `\u003c` in JSON for a script tag. Do not spread objects from outside data into an element, because they can set this prop.
Good: `<div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(post.html) }} />`
Bad: `<div {...apiResponse.attributes} />`

### BP-REACT-021 Treat the client bundle as public
Values with the prefix `VITE_`, `NEXT_PUBLIC_` or `REACT_APP_` can be read in the built files. Keep secrets on the server, and check permissions there too, not only by hiding a button.
Good: `await fetch('/api/pay', { method: 'POST' })` and the server holds the key.
Bad: `const key = import.meta.env.VITE_STRIPE_SECRET_KEY;`

### BP-REACT-022 Render the same output on server and client
In a component that renders on both server and client, the current time, random values, `typeof window` checks and local formats cause hydration errors. Pass the value from the server, read it in an effect, and make IDs with `useId`.
Good: `useEffect(() => setWidth(window.innerWidth), []);`
Bad: `const width = typeof window === 'undefined' ? 0 : window.innerWidth;`

### BP-REACT-023 Keep request data out of module variables
On a server, module variables are shared by all requests, so one user can see the data of another. Pass data through props or context, and create query caches and stores per request.
Good: `<UserContext.Provider value={user}><Page /></UserContext.Provider>`
Bad: `let currentUser; export function setUser(u) { currentUser = u; }`

### BP-REACT-024 Catch errors where boundaries cannot
Put error boundaries around main parts of the screen, or one render error removes the whole app. They do not catch errors in event handlers, timers or server rendering. In React 19 they catch errors of form actions and `useTransition`, but not of the imported `startTransition`.
Good: `try { await save(); } catch { setError('Not saved'); }` in the click handler.
Bad: `onClick={async () => { await save(); }}` that relies on a boundary.

### BP-REACT-025 Use real buttons and links
Use `button` for actions and `a href` for navigation, because a clickable `div` has no keyboard support. A button inside a form submits it unless it has `type="button"`.
Good: `<button type="button" onClick={onDelete}>Delete</button>`
Bad: `<div onClick={onDelete}>Delete</div>`

### BP-REACT-026 Give each control an accessible name
Give each input a `label` (preferred) or `aria-label`, name icon buttons, and link error text with `aria-describedby`. A placeholder is not a label. In reusable components, make IDs with `useId`.
Good: `<label htmlFor={id}>Email</label><input id={id} />`
Bad: `<input id="email" placeholder="Email" />`

### BP-REACT-027 Test what the user sees
Find elements by role and name, label or visible text, and act with `userEvent`. Test IDs and CSS selectors are the last choice. Do not assert on internal state.
Good: `await user.click(screen.getByRole('button', { name: /save/i }));`
Bad: `fireEvent.click(container.querySelector('.save-btn'));`

### BP-REACT-028 Await async steps in tests
Await each `user` call and `findBy` query. A `waitFor` callback runs many times, so put only assertions in it. With fake timers, pass `advanceTimers` to `userEvent.setup`.
Good: `await user.click(save); await screen.findByText('Saved');`
Bad: `await waitFor(() => { user.click(save); expect(onSave).toHaveBeenCalled(); });`

## Change log

- 2027-01-02: first version, checked against the React, Next.js and Testing Library documentation.
