---
name: app-structure
description: How to design an application BEFORE writing it, so it is built from small components and modules instead of a few bloated files. Load it whenever the owner asks to make an app, game, site, bot or tool that will have more than one file, or to restructure or grow one. Covers the structure_propose / structure_get tools (graph cards the owner edits and picks from), file size limits, one responsibility per module, shared/ folder, styles next to components. Русский: как сначала продумать структуру приложения и показать графы на выбор.
---

# App structure first, code second / Сначала структура, потом код

## The rule
1. Do NOT write application code first. Think the structure through, then call `structure_propose`.
2. Offer 2 or 3 genuinely different structures (for example: by layers, by features, by components). One variant only for a tiny app.
3. After the call STOP. Do not repeat the variants in text (one short sentence), do not write code. The owner opens the graph card, edits blocks and links, leaves comments, then picks a variant or asks you to think again. Their answer arrives as the next message.
4. Then call `structure_get`. It returns the chosen variant with the owner's edits and `OWNER COMMENT` lines. Build exactly by it. If something in it must change, call `structure_propose` again and wait; never silently deviate.
5. If the owner asks to think again: read every OWNER COMMENT, keep the ids of blocks that stay, call `structure_propose` with the improved variants, wait.

## An existing project
- Before changing or growing a project that already has code, call `structure_scan` FIRST. It maps the current files as a graph card for the owner and lists files over the size limit and circular dependencies.
- When the owner only asks to SHOW or VISUALIZE the structure of a project, call `structure_scan` with `only_show` true, describe it in a sentence or two and change nothing.
- Then look at it critically and call `structure_propose` with 1-2 IMPROVED variants (keep the ids of blocks that stay). Stop and wait for the owner's choice, apply it step by step.
- After the structure is applied call `structure_save`: it writes `STRUCTURE.md` into the project root. If the project has `STRUCTURE.md`, `structure_scan` returns it: read it at the start of work and build by it; update it (propose, then save) when the structure changes.
- Enforcement: `edit_file` refuses to create the second code file of a chat until the owner has chosen a structure (or the project has `STRUCTURE.md`), and refuses a new code file over about 450 lines.

## How to cut the blocks
- One block = one file = one responsibility. A name that needs "and" is two blocks.
- Size limits: a file over about 300 lines is split; a function over about 60 lines is split; a CSS file over about 200 lines is split by component.
- No `utils`, `helpers`, `misc`, `common` catch-alls. Name by what it does (`chunk-mesher`, `inventory-store`).
- Things used by two or more blocks go to `shared/` (types, constants, small pure helpers, base UI parts). Never copy code between blocks: extract it.
- Styles live next to their component (`Hotbar.js` + `Hotbar.css`), design tokens (colors, spacing) in one shared file; no hex colors inside components.
- Dependencies point one way: entry -> ui/components -> services/stores -> data/util. No cycles; draw each link from the block that USES to the block that is used.
- An entry file (`main`) only wires blocks together; it holds no logic.
- Typical size: 6 to 25 blocks for a medium app. More than 40: group the small ones.

## Block types
`entry`, `ui`, `component`, `module`, `service`, `store`, `data`, `util`, `config`, `style`, `test`, `other`.

## While building
- Create files in the order of the graph (leaves first), one block per file at the path from the graph.
- Before finishing, check line counts; split any file that grew past the limit and tell the owner if the graph changed.
- Adding a feature later: add its blocks through `structure_propose` first when it touches several files.

## Русский кратко
Сначала `structure_propose` (2-3 варианта графов), потом остановка и ожидание выбора владельца, затем `structure_get` и работа строго по выбранному графу. Один блок = один файл = одна ответственность, файл больше ~300 строк делится, общее в `shared/`, стили рядом с компонентом, без файлов-свалок `utils`/`misc`, без дублирования. Комментарии владельца (`OWNER COMMENT`) обязательны к исполнению.
