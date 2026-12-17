# Project memory

## Product intent & audience

- No product defined yet; user has only said "prototype" and the codebase is still a blank Vite + React starter.
- User plans to iterate on prototypes in this project; concrete app concept not yet provided.

## Brand personality & voice

- TBD — user has stated a desire for non-generic, production-quality design (see `.bolt/prompt`), implying a preference for distinctive, polished output over templated looks.

## Visual design & UX direction

- Stack conventions in place: React + Tailwind CSS, lucide-react for icons/logos, JSX, hooks. No additional UI/icon packages unless requested or truly necessary.
- `@/` path alias maps to `src/` — prefer `@/components/Foo` over deep relative imports.
- Aesthetic direction (colors, typography, layout) not yet chosen; await product concept before establishing a design system.

## Decisions, constraints & rationale

- Framework: Vite + React. Starter scaffold exists but contains no app logic yet.
- Avoiding extra dependencies keeps the bundle lean and respects the user's default-stack instruction.

## Open questions & assumptions

- What app/domain should the prototype cover? (Awaiting user's concept, key features, and style preferences.)
- Assumed: single-page prototype is acceptable until scope is clarified.
- Assumed: no backend/auth needed for the first prototype; revisit once features are defined.