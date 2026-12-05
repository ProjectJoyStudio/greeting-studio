/** Fetches exactly the verified final file; no audio URL or image fallback. */
export async function verifiedMp4File(url: string, cardId: string, sha256: string | null, size: number | null): Promise<File> {
  if (!sha256 || !size) throw new Error("card_mp4_not_verified");
  const response = await fetch(url);
  if (!response.ok) throw new Error("card_mp4_download_failed");
  const blob = await response.blob();
  if (blob.size !== Number(size)) throw new Error("card_mp4_size_mismatch");
  const digest = "sha256:" + [...new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()))].map(b => b.toString(16).padStart(2, "0")).join("");
  if (digest !== sha256) throw new Error("card_mp4_checksum_mismatch");
  return new File([blob], `project-joy-${cardId}.mp4`, { type: "video/mp4" });
}
export function downloadDeliveryFile(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}