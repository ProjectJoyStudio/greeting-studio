# src/lib/ai

- Customer picture descriptions (Create Card, Live Cards pictures) go through `prepareCustomerImagePrompt`: one writing request on the configurable prompt-preparation slot that translates and enhances together, for every language including English. The rules and answer cleaning live in `image-prompt.ts` (provider-free, tested without external calls) — keeps one place for the owner's enhancement rules.
- The prepared prompt is kept on the image attempt reservation (`prepared_prompt`) and reused by the same attempt; a fallback to the customer's own text is never stored — avoids repeated paid requests when an attempt waits in the queue.
- `translatePromptToEnglish` stays plain translation for animation, text and Memory Book designs; do not route them through the enhancement.
