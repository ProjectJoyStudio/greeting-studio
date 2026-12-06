# Existing Create Card music in private Preview

The owner reports the separate RunPod Queue endpoint is Ready and its endpoint ID is saved. The app confirms the ID has valid syntax and that the RunPod, Replicate, Runware, R2 and B2 secrets are present. No provider authentication, generation, RunPod job or physical media verification was performed here. Do not redeploy or modify the Memory Book endpoint.

## Saved configuration

- Music Primary: Replicate `minimax/music-2.6`.
- Music Backup: Runware `minimax:music@2.6`, only after a confirmed compatible technical rejection. Uncertain acceptance never permits a duplicate submission.
- Both selected model entries are enabled; the other two entries and all unrelated generator settings are preserved.
- Existing generation, customer, dispatch and MP4 runtime switches remain off.
- Set first/repeat prices, maximum duration and availability separately for instrumental and vocal in Admin → Prices & storage → Music → Create Card. No prices or durations have been invented.

## Remaining external background dependency

Managed `music-process` retains its existing authentication and schedule. The available managed tools expose only a relative target, not a Preview deployment selector. The unpublished production callback is not a usable Preview processor. No schedule was modified.

The smallest prepared alternative is an authenticated external scheduling bridge, not a continuously running application server:

- POST target: `https://project--527db7eb-cbf0-46e8-a821-e3b4695af01e-dev.lovable.app/api/public/music-preview-process`
- At verification time this new hosted Preview path returned HTTP 404, while the existing managed Preview callback returned HTTP 401. The new local handler returned HTTP 503 `music_preview_callback_not_configured`, proving only the local fail-closed boundary. Latest-route availability on hosted Preview must be confirmed after code synchronization; it is not claimed operational.
- Request body: `{}`.
- The external caller sends an Authorization Bearer credential matching the separate `MUSIC_PREVIEW_CALLBACK_SECRET` app secret (at least 32 random characters). No credential is stored in this document, source code or browser. Do not reuse provider keys, user tokens, public keys, or the managed cron credential.
- The external bridge must consume existing service-only `music_queue_signal` wake revisions, schedule the next callback from the protected response's retry plan, preserve retry/wake races, and stop after idle/drain. It must rearm on a new enqueue or activation change. A browser timer is not a substitute.
- The external event subscription, durable delayed-callback service and its separate secret are **not configured**. Choose and authorize that integration before connecting it; the current tools do not provide it. No paid server, schedule, secret or provider request was created for this alternative.
- The optional callback fails closed while its separate secret is absent. It delegates to the same bounded music/MP4 processors, operation leases, provider capacity guards, charge/refund history and storage verification; it is not another music system.
- Admin shows the separate secret's presence and actual callback heartbeat. A missing, stale or failed callback blocks new Create Card paid work. No artificial heartbeat was written to make activation appear ready.

## Owner activation after background setup

After a real protected background callback is recorded and prices are saved, Super Admin can explicitly allow dispatch, generation and customer access using the existing runtime flags. MP4 submissions retain the existing audited Allow/Stop control and require endpoint, key, R2/B2 configuration and background availability. Customer access requires dispatch, generation and MP4 enabled. The UI warns these runtime flags are shared and affect products whose own music tariffs are enabled; no global paid activation is performed automatically.

The owner then starts the first real song and MP4 in the existing Create Card interface. That paid flow has not been verified. Readiness checks and credential presence are not proof of provider access or a successful MP4.

## Preserved lifecycle

Private generated audio and MP4 use existing R2-primary/B2-backup paths, size/SHA-256 checks and retry queues. MP4 remains unavailable until both required placements match. Download/native file share use the exact delivered file; first successful final delivery starts the original order deadline. Open orders have no automatic countdown, recovery/re-download do not reset it, and shared library files remain outside order cleanup. No storage, retention, cleanup or customer files were changed or deleted.