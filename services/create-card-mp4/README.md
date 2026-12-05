# Separate Create Card MP4 processor

Prepared source and application integration only. Not deployed, built, invoked or verified. Do not point this code
at the existing Memory Book endpoint; it has a different input contract.

After the owner separately approves service launch, deploy this directory as
a new RunPod serverless endpoint. Keep its ID in the server-only project
secret `CREATE_CARD_MP4_ENDPOINT_ID`; reuse the existing `RUNPOD_API_KEY`
only server-side. Set `CARD_MEDIA_ALLOWED_HOSTS` on the worker to the exact
hosts used by its signed R2 inputs/output and authorized legacy-image reads.
There is no wildcard or public URL fallback. Service launch may incur costs.

## Contract

Authenticated app code must claim a durable per-order render job **before**
submission and checkpoint the provider job ID. A network timeout means
uncertain acceptance, never automatic resubmission. Only server-authorized
stored final PNG/audio URLs may be passed; never accept customer-supplied
remote URLs or an output storage key from the client.

```json
{
  "input": {
    "contract": "create-card-static-mp4-v1",
    "image_url": "<server-generated signed final PNG read URL>",
    "audio_url": "<server-generated signed full audio read URL>",
    "output_put_url": "<server-generated signed R2 MP4 write URL>"
  }
}
```

The image stays static; the complete single audio track is used. Output is
H.264/AAC, yuv420p, fast-start MP4. Odd image sizes are padded by at most one
pixel, not cropped or scaled. No database, wallet, library or storage deletion
access exists in this worker.

After status polling reports success, the app must independently adopt the
exact output through the existing R2/B2 checksum-backed customer storage
helper and compare its stored size/SHA-256 with the returned values. Only then
may the final MP4 be selected for actual-file Download/Share under the existing
one-order/one-final-delivery lock. The worker response alone is not storage
verification or permission to close the order.

## Application integration and activation hold

`src/lib/music/card-mp4.server.ts` prepares a durable per-order snapshot,
claims the render before submission, checkpoints the RunPod job ID and polls
that exact job. Missing submission identity moves to `needs_review`, never a
second paid render. It independently digests the R2 output and compares the
worker receipt, then adopts it with existing customer storage and B2 retries.
`ready` requires matching recorded R2/B2 size and SHA-256. It does not deliver
or close an order by itself.

The shared `/api/public/music-process` callback has one active managed schedule
named `music-process`, every two minutes. Its production target currently returns
404 because the website is unpublished; no callback heartbeat has been recorded.
The service-only `music_runtime_state` flags remain false.
Exact MP4 Download/Share/recovery and existing-engine order-owned cleanup are
now wired in application code. PNG delivery reserves one immutable order
snapshot; MP4 uses its existing per-order job identity. The callback uses independent per-job claims and bounded parallel dispatch.
Provider capacity reservations never lock another provider; MP4 runs independently.
A revision-fenced music_queue_signal stores wake/retry/drain intent for orchestration.
The managed schedule tools accept a relative route but expose no Preview/production
target selector. Do not replace managed authentication, hand-author HTTP cron SQL,
or keep work alive in a customer's browser as a substitute for background dispatch.
Do not activate customer work until that background dependency and this
separately approved endpoint are operational. No worker was invoked.

Keep `CREATE_CARD_MP4_ENDPOINT_ID` absent until separate service approval.
The worker's existing Dockerfile/requirements are the deployment source;
the application owns every signed URL and exact output key. Set the exact
`CARD_MEDIA_ALLOWED_HOSTS` on the separate worker, not in browser code.

## Preview activation investigation (2026-12-05)

The owner now authorizes deploying this separate worker if existing access permits;
paid test content and website publication remain prohibited. Deployment was not
performed: the existing RunPod credential passes the existing Memory Book endpoint's
read-only health request, but RunPod account-management GraphQL requests return 401.
No Docker builder or configured image-registry publishing credentials were available.
Do not change the Memory Book endpoint or replace its working key to work around this.

The stable Preview route accepts HTTP requests and rejects an unauthenticated POST
with 401. This proves only entry-point protection, not authenticated processing.
The regular editor Preview address also requires platform access. A private Preview
background target cannot be selected through the currently available managed schedule
tools. Production returns 404; an open tab or a sandbox process is not durable hosting.

Manual RunPod deployment: build/push this existing Dockerfile to the owner's container
registry; create a separate serverless endpoint from that image in the existing account;
apply the supported CPU resources, worker/timeout limits and environment from
`deployment-profile.json`; set exact signed storage hostnames in
`CARD_MEDIA_ALLOWED_HOSTS`; keep minimum workers at zero. Then add only the new endpoint
ID as `CREATE_CARD_MP4_ENDPOINT_ID` in Project Settings → Secrets. A deployed endpoint,
valid authenticated background dispatch to Preview, owner-defined tariffs and selected
enabled language-eligible music generators are still required before activation.

## Conservative deployment profile (not measured)

`deployment-profile.json` is an operator preparation profile, NOT a RunPod API
request or proof that these resources are offered in every region. Use a separate
Serverless CPU endpoint, validate the current RunPod CPU offering and apply the
listed resource/timeout/worker settings in its supported configuration before launch.
Minimum active workers: 0; maximum workers: 2; one synchronous FFmpeg job per
worker. Never substitute a permanently running VPS or Memory Book endpoint.
The app's mp4_concurrency must not exceed endpoint maximum workers.

The proposed worker is 2 vCPU, 4 GiB RAM, 2 GiB temporary disk, 1800-second job
execution timeout, 3600-second queue TTL and 5-second idle timeout. Cold-start,
queue wait and upload must fit the app-issued two-hour signed URL lifetime; jobs exceeding URL
validity fail safely, never extend privileges. Image limit: 16,777,216 pixels;
output: 256 MiB; FFmpeg threads: 2. These are technical safety limits, not
customer entitlements. Image aspect ratio is retained (odd dimensions padded).
No production sizing, CPU-region availability or cost was verified.

Keep the existing limits table submissions_per_day and optional
provider_cost_cap_usd separate from customer tariffs. With a configured cost cap,
unknown completed provider cost blocks further submissions rather than guessing.
A RunPod account-level spending limit must be configured externally before launch;
code cannot guarantee a dollar ceiling for a provider that reports no cost.
