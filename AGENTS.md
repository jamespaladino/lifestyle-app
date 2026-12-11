# Folio UI conventions

Use shadcn/ui for every interface control. Folio uses the `radix-nova` style (see `components.json`).

- `src/components/ui/` holds shadcn components as generated from the registry. Add new ones with `npx shadcn@latest add <name>` (needs Node 20+) rather than writing them by hand, and avoid editing these files. Four files have local changes, each marked with a `Folio:` comment: `button.tsx` defaults to `type="button"` so only explicit `type="submit"` buttons submit forms, `slider.tsx` passes `aria-label` and `aria-valuetext` to the thumbs, `sonner.tsx` takes `theme` as a prop instead of using next-themes, and `tooltip.tsx` uses popover colors with no arrow so tooltips match the theme.
- `src/components/ai-elements/` holds the AI Elements chat components (Conversation, Message, Prompt Input, Shimmer, Suggestion), added with `npx shadcn@latest add https://registry.ai-sdk.dev/<name>.json`. Use them for the reading companion's conversation screen. When adding more, decline overwriting existing `ui/` files.
- `src/components/common.tsx` holds Folio compositions built from those components: `Modal`, `ConfirmDelete`, `Menu`, `MenuSub`, `Popover`, `FormField`, `SelectionCheckbox`, `Cover` and `Stars`. Check it before composing the same thing again.
- Use the shared shadcn `Menu` and menu item variants for dropdown actions and filters. Use radio items for single-choice menus and the shared filter components for searchable multi-select menus. Use the registry item hover and focus states. Reserve `Command` for command palettes and searchable record pickers.
- Use the shared Command compositions in `src/components/command.tsx` for palettes and searchable pickers so input edges, result rows, and group labels align. Use `CommandRow` for shared pointer and keyboard states and its destructive variant for destructive actions.
- Match the spacing of adjacent rows and sections by reusing their layout or composition. Check interactive states in the browser when changing menu styles or behavior.
- Button follows shadcn's API: the default variant is the filled primary button, and secondary actions use `variant="outline"`.
- Theme colors are shadcn's tokens (`--background`, `--foreground`, `--primary`, `--muted`, `--accent`, `--border` and so on), defined with Folio's palette in `src/styles.css`. Use the Tailwind token utilities (`bg-muted`, `text-muted-foreground`) rather than hard-coded colors.
- Wrap form controls in shadcn `Field`, for example `<FormField label="Title">{id => <Input id={id} />}</FormField>`, instead of a bare `<label>`.
- Keep app-specific CSS in `styles.css` to page layout. Don't restyle shadcn components there; pass Tailwind classes through `className` instead.
