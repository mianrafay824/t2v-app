# Third-party skills: sources and safety

Copied on 2026-12-22 from the exact commits below. Nothing here updates itself.

| Skill folder | Source | Commit | License |
|---|---|---|---|
| ponytail, ponytail-* | DietrichGebert/ponytail | c01848810e995f356b91dfcf5d1d24fa8c5dda67 | MIT |
| hallmark | Nutlope/hallmark | 04977e15f3dfd6ee4b74c887dac3eb52665d6c92 | MIT |
| last30days | mvanhorn/last30days-skill | d95277f2d684b4004383158cd71772e82dfd5cdb | MIT |
| humanizer | blader/humanizer | 772ddef05eaca885ea74a24eb3ff56c96a200a3b | MIT |
| impeccable | pbakaus/impeccable | e5dff61ece40654c2c8e7eb0b8149eab3c3b25f7 | Apache-2.0 |
| reverse-engineer-anything | morluto/rea | b606fb0916faf60e3489de9f9ba33d6ad3716a3b | MIT |
| graphify | Graphify-Labs/graphify | 2229fd5871a460d383406b889fe3ba1f7108a418 | Apache-2.0 |
| taste | senlindesign/taste-skill | 6dce223f2f5665d3636ca9a44ec3a7aa1322a9b8 | MIT per its README; the repo has no LICENSE file |
| scrapling-official | D4Vinci/Scrapling | b6d1bb2bf6b545038210027e6ddc4731cf1d7e40 | BSD-3-Clause |
| diagram-design | cathrynlavery/diagram-design | aadb0331b392a43329d6bae45f5976e22a519a24 | MIT |

## Changed from upstream
- Left out: every plugin hook and MCP server, so nothing runs by itself. Skills run only when used.
- Main tool installs pinned: rea-agents 7.1.0, graphifyy 0.9.132, scrapling 0.5.4, @playwright/mcp 0.0.88.
- last30days: unused demo media (`assets/`) removed.
- Manual only (`disable-model-invocation: true` added to SKILL.md) to save tokens: hallmark, humanizer, reverse-engineer-anything, graphify, taste, scrapling-official, diagram-design. Start them with `/name`; delete that line to make one automatic.

## Rules
- last30days: answer No to reading browser cookies, and do not run `--install-hooks`. Its optional extras (yt-dlp, Digg, Grok CLI) are not pinned.
- graphify: keep at 0.9.70 or newer (GHSA-pcc4-rvhr-2pr8, file read when indexing an untrusted repo).
- scrapling, reverse-engineer-anything: only on sites and apps you own or are allowed to examine.
- API keys never go in this repo; it is public.
- To update a skill: read the upstream diff from the commit above, copy the new version, reapply the changes above, update this table.
