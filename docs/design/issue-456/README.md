# Issue #456 — Versus loading card locale acceptance

Before/after of the reported route with the art list request held back
(Settings → EN → Play Together → Against CPU → P1 → Ready). Same viewport
(1280×800), same English locale, same delayed request; only the code differs.

- **before** — fresh main `2dbac91`: the start button still prints the
  hard-coded Russian «ЗАГРУЗКА РИСУНКОВ…» beside the English note
  "Preparing the yard and the fighters." The reported defect.
- **after** — fix commit `aae1687`: the whole loading card answers in the
  Settings language, and the fight still starts once the delayed art arrives
  (both captures ended on the live countdown after release).

Captured by the executor (glm-flash) against locally built preview servers;
the served revision was verified by the built chunk hashes before capture.
