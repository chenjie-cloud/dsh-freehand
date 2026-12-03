# Third-party notices

This project ports ideas and adapts text from **FreeHand** by Microsoft:

- Upstream: https://github.com/microsoft/FreeHand
- License: MIT
- Copyright (c) Microsoft Corporation

Specifically:

- The agent preset system prompt in [`cordis.patch.yml`](cordis.patch.yml) is
  adapted from FreeHand's `src/freehand/prompt.md`, rewritten for DeepSeek
  Harness surfaces and the `$DSH_FREEHAND_CONTEXT` variable.
- The model-managed context design (a transcript file the model may rewrite,
  adopted as the next request, plus a per-turn meter) follows FreeHand's
  runtime semantics.

All DeepSeek Harness integration code in [`index.js`](index.js) is original.
