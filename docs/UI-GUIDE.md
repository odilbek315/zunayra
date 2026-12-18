# UI Guide (liquid glass)

Fonts: Plus Jakarta Sans (headings, `font-display`), Inter (body). Accent: indigo (`primary`) on a slate neutral base; light and dark via the `.dark` class. Tokens live in `apps/client/src/index.css` (HSL triples, used as `hsl(var(--x) / alpha)`) and are exposed in `tailwind.config.js`.

## Tokens
- Colors (Tailwind): `background foreground muted muted-foreground card border primary primary-foreground destructive success warning info ring`. Opacity works: `bg-primary/15`.
- Surfaces (CSS classes): `.glass` (cards, topbar), `.glass-strong` (modals, sidebar, menus), `.glass-field` (inputs, secondary buttons), `.focus-ring`.
- Radii: `rounded-glass` (cards), `rounded-control` (buttons/inputs). Shadows: `shadow-glass`, `shadow-glass-lg`. Blur: `backdrop-blur-glass`.
- Background mesh is on `body::before`; nothing to add per page. `prefers-reduced-motion` stops animation, `prefers-reduced-transparency` swaps glass for solid surfaces.
- Text on glass: use `text-foreground` / `text-muted-foreground` only (both >= 4.5:1). Never put colored text lighter than the tokens on glass.

## Primitives (`import { ... } from '../components/ui'`)
- `GlassCard` props: `title?`, `actions?`, `strong?`, `flush?` (no padding, for tables).
- `Button` props: `variant` primary | secondary | ghost | danger (`outline` = secondary alias), `size` sm | md | lg. Native button props. `FormActions({busy,onCancel,submitLabel})`.
- `Input`, `Select`, `Textarea`, `Field({label, hint?, children})`.
- `Badge` props: `variant` success | warning | danger | info | neutral (legacy `tone` ok/warn/bad still works).
- `StatCard` props: `label`, `value`, `icon` (lucide), `trend?` (number %), `hint?`.
- `Tabs` props: `tabs: {id,label,icon?}[]`, `value`, `onChange`, `label?`.
- `PageHeader` props: `title`, `subtitle?`, children = actions.
- `Skeleton({className})`. Shared (in `components/`): `DataTable`, `Modal`, `ConfirmDeleteDialog`, `PageState`, `useToast`.

```tsx
<PageHeader title={t('nav.domains')} subtitle="...">
  <Button onClick={add}><Plus size={16} />{t('domains.add')}</Button>
</PageHeader>
<div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
  <StatCard label="Mailboxes" value={42} icon={Mail} trend={5} />
</div>
<GlassCard title="Recent" flush>...</GlassCard>
<Tabs tabs={[{id:'a',label:'A'}]} value={tab} onChange={setTab} />
```
Icons: lucide-react, `size={16|18}`, always `aria-hidden="true"` next to text; icon-only buttons need `aria-label`.

## Status -> Badge variant
| Status | Variant |
|---|---|
| active, SUCCESS, SYNCED, OK, PASS | success |
| PENDING, RUNNING, warn, STALE | warning |
| FAILED, ERROR, FAIL, blocked, critical | danger |
| informational (role, type, count) | info |
| inactive, disabled, unknown | neutral |
