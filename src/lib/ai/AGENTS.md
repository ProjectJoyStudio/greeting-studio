# src/lib/ai

- Live Cards picture descriptions keep `prepareCustomerImagePrompt` and `image-prompt.ts`; Create Card uses `prepareCreateCardImagePrompt` with its provider-free `greeting-card/prompt.ts` rules and configured limits. Both reuse the same configurable prompt-preparation slot for combined translation/enhancement — prevents Create Card-specific design, reference and length rules from altering other products.
- The prepared prompt is kept on the image attempt reservation (`prepared_prompt`) and reused by the same attempt; a fallback to the customer's own text is never stored — avoids repeated paid requests when an attempt waits in the queue.
- `translatePromptToEnglish` stays plain translation for animation, text and Memory Book designs; do not route them through the enhancement.
