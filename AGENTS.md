# Folio UI conventions

Use shadcn/ui for every interface control. Folio uses the `radix-nova` style (see `components.json`).

- `src/components/ui/` holds shadcn components as generated from the registry. Add new ones with `npx shadcn@latest add <name>` (needs Node 20+) rather than writing them by hand, and avoid editing these files. Four files have local changes, each marked with a `Folio:` comment: `button.tsx` defaults to `type="button"` so only explicit `type="submit"` buttons submit forms, `slider.tsx` passes `aria-label` and `aria-valuetext` to the thumbs, `sonner.tsx` takes `theme` as a prop instead of using next-themes, and `tooltip.tsx` uses popover colors with no arrow so tooltips match the theme.
- `src/components/common.tsx` holds Folio compositions built from those components: `Modal`, `ConfirmDelete`, `Menu`, `MenuSub`, `Popover`, `FormField`, `SelectionCheckbox`, `Cover` and `Stars`. Check it before composing the same thing again.
- Button follows shadcn's API: the default variant is the filled primary button, and secondary actions use `variant="outline"`.
- Theme colors are shadcn's tokens (`--background`, `--foreground`, `--primary`, `--muted`, `--accent`, `--border` and so on), defined with Folio's palette in `src/styles.css`. Use the Tailwind token utilities (`bg-muted`, `text-muted-foreground`) rather than hard-coded colors.
- Wrap form controls in shadcn `Field`, for example `<FormField label="Title">{id => <Input id={id} />}</FormField>`, instead of a bare `<label>`.
- Keep app-specific CSS in `styles.css` to page layout. Don't restyle shadcn components there; pass Tailwind classes through `className` instead.
