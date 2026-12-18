// Server-side inspection of a file: what it is and which machine-readable markings it carries.
// Read-only and local: no request leaves the server.
import { inspectCredentials, type CredentialsInspection } from "./c2pa";
import { mediaOfFormat, sniffFormat, type FileFormat } from "./formats";
import type { Media } from "./model";

// No watermark detector runs on this server, so a watermark is never "found" and never "absent":
//  attested     — a valid signed manifest lists it
//  unverifiable — nothing here can say
export interface WatermarkInspection {
  state: "attested" | "unverifiable";
  schemes: string[];
  reasons: string[];
}

export interface FileInspection {
  format: FileFormat;
  media: Media;
  size: number;
  credentials: CredentialsInspection;
  watermark: WatermarkInspection;
}

export const INSPECTION_MAX_BYTES = 64 * 1024 * 1024;

export async function inspectFile(bytes: Uint8Array): Promise<FileInspection> {
  const format = sniffFormat(bytes);
  const credentials: CredentialsInspection = bytes.length > INSPECTION_MAX_BYTES
    ? { state: "unverifiable", reasons: ["file_too_large"], indicatesAi: false, digitalSourceTypes: [], softBindings: [], signer: null, claimGenerator: null, signatureAlg: null, manifests: 0, trust: "not_evaluated" }
    : await inspectCredentials(bytes, format);
  const attested = credentials.state === "valid" && credentials.softBindings.length > 0;
  return {
    format, media: mediaOfFormat(format), size: bytes.length, credentials,
    watermark: attested
      ? { state: "attested", schemes: credentials.softBindings, reasons: ["listed_in_signed_manifest", "no_detector"] }
      : { state: "unverifiable", schemes: [], reasons: ["no_detector"] },
  };
}
