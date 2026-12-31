---
technology: vue
updated: "2027-01-02"
---
# Vue: common rules

## Rules

### BP-VUE-001 Use .value outside templates
A ref is an object, so `if (isOpen)` is always true in script code. Templates unwrap only top-level refs, not refs inside a plain object.
Good: `if (isOpen.value) close();`
Bad: `const state = { isOpen: ref(false) }` with `v-if="state.isOpen"`

### BP-VUE-002 Do not copy values out of reactive objects
A primitive that you destructure or pass from a `reactive()` object does not update. Return refs from composables, or use `toRefs` or `toRef`.
Good: `const { count } = toRefs(state);`
Bad: `const { count } = reactive({ count: 0 });`

### BP-VUE-003 Change state through the reactive proxy
A new value assigned to a variable that held `reactive()` is not tracked. A change on the original raw object updates nothing. Use `ref` for a value that you replace.
Good: `users.value = await api.list();`
Bad: `let users = reactive([]); users = await api.list();`

### BP-VUE-004 Replace the value of a shallowRef
Only `.value` of a `shallowRef` is reactive, so a change inside the object updates nothing. Replace the value, or call `triggerRef` after the change.
Good: `rows.value = [...rows.value, row];`
Bad: `rows.value.push(row);` on a `shallowRef`

### BP-VUE-005 Do not make class instances deeply reactive
`ref` and `reactive` wrap class instances in a proxy, and methods that use `#private` fields then throw a `TypeError`. Use `shallowRef` or `markRaw` for editor, map or client instances.
Good: `const editor = shallowRef(new Editor());`
Bad: `const editor = ref(new Editor());`

### BP-VUE-006 Derive state with a pure computed
Use `computed` for derived values, not a watcher that writes a second ref. The getter has no side effects and does not `sort` a source array in place. It does not update when `Date.now()` or the DOM changes.
Good: `computed(() => items.value.toSorted(byName))`
Bad: `computed(() => items.value.sort(byName))`

### BP-VUE-007 Give watch and composables a source, not a value
`watch(props.id, ...)` passes only the current value, so a new `id` is not seen. Pass a ref or a getter. A composable reads it with `toValue` inside its effect.
Good: `watch(() => props.id, load);`
Bad: `watch(props.id, load);`

### BP-VUE-008 Cancel old async work in watchers
A slow response for an old value can arrive last and replace the new one. Abort it or ignore it in the cleanup of the watcher.
Good: `watch(id, async (v, _, onCleanup) => { const c = new AbortController(); onCleanup(() => c.abort()); user.value = await load(v, c.signal); });`
Bad: `watch(id, async (v) => { user.value = await load(v); });`

### BP-VUE-009 Set up effects and hooks before await
`watchEffect` tracks only what it reads before the first `await`. Hooks and watchers created after `await` in `setup()` or a composable are not bound to the component. Only `<script setup>` restores this after its own `await`.
Good: `onUnmounted(stop); await connect();`
Bad: `async function useFeed() { await connect(); onUnmounted(stop); }`

### BP-VUE-010 Release resources in the right hook
Vue does not stop the timers, global listeners or sockets of a component. Release them in `onUnmounted`. `<KeepAlive>` hides a component without unmounting it, so also stop them in `onDeactivated` and start them in `onActivated`.
Good: `onActivated(startPolling); onDeactivated(stopPolling);`
Bad: `onMounted(startPolling); onUnmounted(stopPolling);` in a cached view

### BP-VUE-011 Do not mutate props
A child can change a nested object or array of a prop without a warning, and this changes parent state. Emit an event or use `defineModel`. Edit a copy for drafts.
Good: `emit('rename', draft.value);`
Bad: `props.user.name = draft.value;`

### BP-VUE-012 A ref made from a prop does not follow it
`ref(props.value)` copies only the first value. Show the prop or a `computed`. Reset an editable draft in a watcher or with a `key`.
Good: `<UserForm :key="user.id" :user="user" />`
Bad: `const name = ref(props.user.name);` in a form that is reused for other users

### BP-VUE-013 An absent Boolean prop is false
A `Boolean` prop that is not passed is `false`, not `undefined`, so a `??` fallback is never used. Declare the default.
Good: `withDefaults(defineProps<{ closable?: boolean }>(), { closable: true })`
Bad: `const closable = computed(() => props.closable ?? true);`

### BP-VUE-014 Declare every emitted event
An `@change` listener on a component that does not declare `change` is also added to its root element, so the parent gets native events too. A declared native name such as `click` reaches the parent only when you emit it.
Good: `const emit = defineEmits<{ change: [value: string] }>();`
Bad: `$emit('change', value)` without `defineEmits`

### BP-VUE-015 Use stable keys in v-for
Use a unique ID from the data as `key`. With the index, input and component state stays in place after a sort, insert or delete.
Good: `<TodoRow v-for="t in todos" :key="t.id" :todo="t" />`
Bad: `<TodoRow v-for="(t, i) in todos" :key="i" :todo="t" />`

### BP-VUE-016 Sanitize HTML before v-html
`v-html` does not escape, so user content can run script. Render text with `{{ }}`. For rich text, use a maintained sanitizer such as DOMPurify.
Good: `const html = computed(() => DOMPurify.sanitize(post.body));` with `v-html="html"`
Bad: `<div v-html="post.body"></div>`

### BP-VUE-017 Do not spread untrusted objects with v-bind
`v-bind="obj"` and the props of `h()` set every key. A key such as `onclick` or `innerHTML` from an API or a user runs script. Bind the allowed attributes by name.
Good: `<a :title="link.title" :href="safeUrl(link.url)">`
Bad: `<a v-bind="linkFromApi">`

### BP-VUE-018 Never build templates from data
A Vue template is code. Do not join user content into a `template` string, and do not mount an app on HTML that already holds user content, for example a server page.
Good: `{ props: ['text'], template: '<p>{{ text }}</p>' }`
Bad: `createApp({ template: '<p>' + userText + '</p>' })`

### BP-VUE-019 Check user URLs and styles in bindings
Vue does not block `javascript:` URLs in `:href`. A full `:style` value from a user can cover the page and catch clicks. Allow only expected protocols and bind single style properties.
Good: `<a :href="safeUrl(user.site)" :style="{ color: user.color }">`
Bad: `<a :href="user.site" :style="user.css">`

### BP-VUE-020 Keep secrets out of VITE_ variables
Vite writes each `VITE_` variable that client code reads into the bundle, so every visitor can read it. Keep private keys on a server.
Good: `fetch('/api/pay', options)` where the server adds the key
Bad: `import.meta.env.VITE_PAYMENT_SECRET_KEY`

### BP-VUE-021 Do not trust route guards for security
Guards run in the browser, so the server checks each request. `beforeEnter` does not run when only params, query or hash change, so check those in `beforeEach`.
Good: `router.beforeEach((to) => canView(to) || { name: 'denied' });` and a check in the API
Bad: `{ path: '/users/:id', beforeEnter: checkAccess }` as the only check

### BP-VUE-022 React to param changes in reused views
The router reuses the component when only params or query change, so `setup` and `onMounted` do not run again. Watch the values that you use. Params are strings.
Good: `watch(() => route.params.id, load, { immediate: true });`
Bad: `onMounted(() => load(route.params.id));`

### BP-VUE-023 Destructure a store with storeToRefs
State and getters that you destructure from a Pinia store lose reactivity. Use `storeToRefs` for them. Actions can be destructured directly.
Good: `const { items } = storeToRefs(cart); const { add } = cart;`
Bad: `const { items, total } = useCartStore();`

### BP-VUE-024 Return all state from setup stores
A `ref` that a setup store does not return is not Pinia state, so SSR hydration, devtools and plugins miss it. Do not return state as `readonly`.
Good: `return { items, page, load };`
Bad: `const page = ref(1); return { items, load };`

### BP-VUE-025 Write your own $reset in setup stores
Pinia has `$reset` only for option stores. In a setup store it throws in development and does nothing in production, so old data stays, for example after logout.
Good: `function $reset() { items.value = []; }` returned from the store
Bad: `useCartStore().$reset();` on a setup store without its own `$reset`

### BP-VUE-026 Know that $patch merges nested objects
The object form of `$patch` merges plain objects, so old keys stay. Use the function form to replace a nested object.
Good: `store.$patch((s) => { s.filters = {}; });`
Bad: `store.$patch({ filters: {} });`

### BP-VUE-027 Do not call useStore at module top level
A call such as `useAuthStore()` there can run before `app.use(pinia)`. Call it in `setup`, actions or guards. With SSR, pass `pinia` to it in guards.
Good: `router.beforeEach(() => { const auth = useAuthStore(); });`
Bad: `const auth = useAuthStore();` at the top of `router.ts`

### BP-VUE-028 Keep request data out of module state with SSR
On the server, all requests share a module-level `ref` or `reactive`. Create the app, router and Pinia for each request.
Good: `export function createApp() { return createSSRApp(App).use(createPinia()); }`
Bad: `export const currentUser = ref(null);` in a file that the server loads

### BP-VUE-029 Keep browser work out of setup with SSR
`setup` also runs on the server, where `window` does not exist and timers are never cleared. Time and random values there cause hydration mismatches. Do such work in `onMounted`.
Good: `onMounted(() => { width.value = window.innerWidth; });`
Bad: `const width = ref(window.innerWidth);`

### BP-VUE-030 Escape state that goes into the page
`JSON.stringify` does not escape `</script>`, so user data in the state can run script. Use a serializer that is safe in HTML, such as `devalue`.
Good: `'<script>window.__STATE__=' + uneval(state) + '</script>'`
Bad: `'<script>window.__STATE__=' + JSON.stringify(state) + '</script>'`

### BP-VUE-031 Use real buttons and links
`@click` on a `div` or `span` does not work with a keyboard. Use `<button>` for actions and `RouterLink` for navigation. In a form, set `type="button"` on buttons that must not submit.
Good: `<button type="button" @click="remove(item)">Delete</button>`
Bad: `<div class="btn" @click="remove(item)">Delete</div>`

### BP-VUE-032 Make element IDs unique for each instance
A fixed `id` in a reusable component repeats, so a `label` or `aria-describedby` can point to the wrong element. Use `useId()` (3.5+), and call it outside `computed`.
Good: `const id = useId();` with `<label :for="id">` and `<input :id="id">`
Bad: `<input id="email">` in `TextField.vue`

### BP-VUE-033 Pass attributes to the real control
A wrapper component puts `aria-*`, `id` and listeners on its root element, not on the inner input. Set `inheritAttrs: false` and bind `$attrs` to the control.
Good: `defineOptions({ inheritAttrs: false });` with `<div><input v-bind="$attrs"></div>`
Bad: `<div><input></div>` used as `<TextField aria-label="Search" />`

### BP-VUE-034 Move focus after a route change
A route change loads no page, so screen readers get no signal and focus stays behind. Focus the main region or heading after navigation.
Good: `watch(() => route.path, () => main.value?.focus());` with `<main ref="main" tabindex="-1">`
Bad: an app shell with `<RouterView />` and no focus code

### BP-VUE-035 Await UI changes in tests
Vue updates the DOM later. Await `trigger`, `setValue` and `setProps`. For requests and other promises, await `flushPromises()` too.
Good: `await wrapper.get('form').trigger('submit'); await flushPromises();`
Bad: `wrapper.get('button').trigger('click'); expect(wrapper.text()).toContain('Saved');`

### BP-VUE-036 Know that a testing Pinia stubs actions
`createTestingPinia` replaces all actions with stubs, so their effects do not happen. Set `stubActions: false` when a test needs them. In store tests, create a new Pinia before each test.
Good: `createTestingPinia({ createSpy: vi.fn, stubActions: false })`
Bad: `expect(cart.items).toHaveLength(1);` after `cart.add(item)` on a default testing Pinia

## Change log

- 2027-01-02: first version, checked against the Vue, Vue Router, Pinia, Vue Test Utils and Vite documentation and source code.
