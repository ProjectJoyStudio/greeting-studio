// Loaded only when the emoji button is opened, so the picker and its emoji
// list never weigh on the site or on the rest of the admin area.
import EmojiPicker, { EmojiStyle } from "emoji-picker-react";

export default function EmojiPanel({ onPick, searchPlaceholder }: { onPick: (emoji: string) => void; searchPlaceholder: string }) {
  return (
    <EmojiPicker
      emojiStyle={EmojiStyle.NATIVE}
      autoFocusSearch={false}
      lazyLoadEmojis
      searchPlaceholder={searchPlaceholder}
      previewConfig={{ showPreview: false }}
      width="100%"
      height={360}
      onEmojiClick={(picked) => onPick(picked.emoji)}
    />
  );
}
