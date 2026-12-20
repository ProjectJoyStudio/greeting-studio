// Client-safe vocabulary of the Project Joy storage layer.
//
// Nothing here talks to a provider. These are the logical names the rest of
// Project Joy may use so that product code never mentions Cloudflare,
// Backblaze or any future storage company by name.

/** What a configured storage area is used for, not who runs it. */
export type StorageRole = "primary" | "backup" | "emergency";

/** Technical identifier of one storage company we can talk to. */
export type StorageProviderId = "r2" | "b2";

/** The Project Joy products that own customer files. */
export type StorageProduct =
  | "standard-card"
  | "live-card"
  | "personal-video-greeting"
  | "memory-book"
  | "support";

/** The Project Joy owned (non-customer) asset families. */
export type SystemAssetCategory =
  | "catalog"
  | "music"
  | "decorations"
  | "backgrounds"
  | "templates"
  | "other";

/** One stored object as the storage layer sees it. */
export interface StorageObjectInfo {
  key: string;
  sizeBytes: number;
  contentType: string | null;
  etag?: string | null;
}

export interface StorageVersion { key: string; versionId: string }
export interface StoragePart { number: number; etag: string }

export type StorageCheckResult =
  | { state: "exists"; info: StorageObjectInfo }
  /** confirmedBy: which authoritative answer proved absence. */
  | { state: "missing"; status: number; confirmedBy?: "head" | "get" | "list" }
  | { state: "error"; status: number | null; detail: string; code?: string; message?: string; requestId?: string };

/**
 * Everything one storage company must be able to do for Project Joy.
 * A future third provider only has to supply this, nothing else changes.
 */
export interface StorageAdapter {
  readonly id: StorageProviderId;
  /** True when this installation actually has the settings for it. */
  isReady(): boolean;
  /** Human readable name of the configured area, for reports only. */
  describe(): string;
  head(key: string): Promise<StorageObjectInfo | null>;
  /**
   * Existence check that keeps the reason: "exists", a genuine "missing"
   * (404 / NoSuchKey only), or a retryable "error" with the provider status.
   */
  check(key: string): Promise<StorageCheckResult>;
  put(key: string, body: BodyInit, contentType?: string): Promise<boolean>;
  getBytes(key: string): Promise<Uint8Array | null>;
  signedReadUrl(key: string, seconds: number): Promise<string | null>;
  signedWriteUrl(key: string, seconds: number, contentType: string): Promise<string | null>;
  /** Removes exactly ONE object. Never a folder and never a prefix. */
  deleteObject(key: string): Promise<boolean>;
  readRange(key: string, start: number, end: number): Promise<Uint8Array>;
  digest(key: string): Promise<{ checksum: string; sizeBytes: number }>;
  beginMultipart(key: string, contentType: string): Promise<string>;
  writePart(key: string, uploadId: string, number: number, bytes: Uint8Array): Promise<string>;
  completeMultipart(key: string, uploadId: string, parts: StoragePart[]): Promise<void>;
  abortMultipart(key: string, uploadId: string): Promise<void>;
  /** A short-lived write address for exactly ONE part of ONE multipart upload of ONE key; it opens nothing else. */
  signedPartUrl?(key: string, uploadId: string, number: number, seconds: number): Promise<string | null>;
  /** The parts the storage holds for one multipart upload, as the storage reports them; null when that upload no longer exists. */
  listParts?(key: string, uploadId: string): Promise<Array<{ number: number; etag: string; sizeBytes: number }> | null>;
  listVersions(key: string): Promise<StorageVersion[]>;
  deleteVersion(key: string, versionId: string): Promise<void>;
  /** Read-only inventory: every key (current objects, versions and delete markers) under a folder prefix ending in "/". Never used to delete by prefix. */
  listKeys?(prefix: string): Promise<string[]>;
  /** Read-only, bounded inventory page: current objects with sizes under a prefix ("" = whole area). */
  listPage?(prefix: string, continuation?: string | null): Promise<{ objects: Array<{ key: string; sizeBytes: number }>; next: string | null }>;
}

/**
 * Where one logical Project Joy file physically is right now. A logical file
 * may exist in several providers at once; that never makes it two projects.
 */
export interface StoragePlacement {
  provider: StorageProviderId;
  key: string;
  role: StorageRole;
}
