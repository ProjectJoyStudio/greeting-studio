# Project Joy content-marking worker

Prepared source and website integration only. **Never built, deployed, invoked or verified.** The calls to
TrustMark, AudioSeal, VideoSeal and c2pa-python are written against their published interfaces; the first build must
confirm the versions and those calls before anything is switched on. Launch needs the owner's separate approval
because hosting has external cost.

## What it does

| Operation | Media and formats | Library | Verification inside the worker |
| --- | --- | --- | --- |
| `icon_image` | JPEG, PNG, WebP (transparency, colour profile, orientation kept) | Pillow | re-reads the encoded file: icon in the box, picture unchanged elsewhere |
| `icon_video` | MP4, MOV | ffmpeg | compares the same frames before and after |
| `watermark_embed` / `watermark_detect` | JPEG, PNG, WebP | TrustMark, variant Q (MIT) | reads the payload back from the encoded file |
| `watermark_embed` / `watermark_detect` | MP4, MOV | VideoSeal (MIT) | reads the payload back from sampled frames |
| `watermark_embed` / `watermark_detect` | WAV, MP3, FLAC | AudioSeal (MIT) | detector probability and payload |
| `credentials_sign` / `credentials_validate` | JPEG, PNG, WebP, MP4, MOV, WAV, MP3 | c2pa-python (MIT/Apache-2.0) | validates the signed result; a previous valid manifest becomes the parent ingredient |

An operation answers with the file only after its own verification passed; otherwise it answers an error code and
no file. The watermark payload is public and the same for every file with the same disclosure: it carries no
user, order or file data.

## Security

- Every request is signed with `MARKING_WORKER_SECRET` (HMAC-SHA256) and names the SHA-256 of the file; the answer is
  signed the same way. Requests older than five minutes are refused.
- The worker has no database, storage, wallet or provider access and keeps nothing after a request.
- The signing certificate and private key exist only in the host's secret store, never in this repository or the
  website. Nothing here creates a certificate. Without trust anchors nothing is reported as trusted.
- Limits (file size, pixels, duration, concurrency, timeouts) are environment values with hard maximums.

## Icon appearance (order 32)

`icon_image` and `icon_video` take the appearance saved in the website's administration as job parameters:
`icon_kind` (`ai`, `ai-generated`, `ai-modified`), `icon_variant` (`transparent`, `solid`), `icon_size` (5–12, percent of
the shorter side), `icon_margin` (1.5–6), `icon_corner` (four corners) and `icon_tone` (`auto`, `black`, `white`).
Without them the default icon is drawn (basic icon, 50% disc, 7%, 2.5%, bottom-right, automatic colour). Values outside
these limits are refused (`icon_appearance_not_permitted`), never adjusted. The pictures in `icons/` are the official
European Commission icons, rendered from the official outlines; a variant whose picture is missing answers
`icon_variant_not_installed`. For a film one colour is chosen for its whole length: the one that stays visible on
every sampled frame.

## Readiness (order 32)

`POST /v1/status` (signed like every request, with a nonce) answers what this installation can do: installed
libraries and icon pictures, whether a signing certificate, its private key and a trust list are configured, and the
certificate's expiry. It never returns a key, a certificate, a secret or a host name. The website stores the last
answer for its "Security and Activation" page; an administrator starts the check by hand.

## Large files (order 30)

Files up to 32 MB travel in the request (`POST /v1/run`). Larger files never pass through the website:
`POST /v1/run-stored` carries a signed JSON job with a short-lived read link to exactly one source object and a
short-lived write link to exactly one target object in the private R2 storage, plus the source's SHA-256 and size.

- The worker holds no storage credential. It can reach only the two objects a signed job names, only while their
  links live (one hour), and only on hosts listed in `MARKING_STORAGE_HOSTS` (exact host names, https, no redirects).
- Bytes that do not match the named SHA-256 and size are refused. The result is written to the target only after the
  operation's own verification; the website then accepts it only when storage itself reports that exact object.
- The original object is never written to or deleted. The target is always a new object.
- The worker itself still holds one file in memory while it works (`MARKING_STORED_MAX_BYTES`, default 512 MB,
  hard maximum 4 GB): size its memory for the largest file it should take.

## Deploy later (after approval)

Build `services/content-marking/Dockerfile` from the repository root, run it behind HTTPS, set the secrets above,
then save `MARKING_WORKER_URL` and `MARKING_WORKER_SECRET` on the website. Processing stays locked off in the
database until the owner authorizes activation.
