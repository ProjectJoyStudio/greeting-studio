# Shared generation queue

- One engine for all products: a job in generator_jobs is ONE authorized attempt of one function (function_id = queue partition, FIFO by queued_at). Never add a second queue; add a function by registering its product code in handlers.server.ts.
- Job identity is the attempt id minted where the customer's action enters the server (image request id, claim key, per-click attemptId) — never a hash of prompt or content, so identical but separately authorized requests stay independent and a retry of one attempt reuses its id.
- A job runs through runQueuedJob (customer request) or processGenerationQueue (dispatcher) with the same handler; context.server.ts carries the job so every withGeneratorSlot call inside uses the job's key, and only the job's own function waits durably (helper steps wait in-run).
- Product code must let failover.ts isQueueSignal errors pass untouched (no release, no refund, no fallback): "generator_queued" = back in line with the original turn, "job_in_progress" = handled elsewhere.
- Claim what is paid once per job: save a note in the job state BEFORE the claim/charge RPC, so a repeated run never claims twice. Image attempts are parked (park_image_attempt), not released.
- `resumable: true` only when the product's own record refuses a second provider request (image attempt reservations); otherwise an interrupted run after contact ends as needs_review and is never repeated.
- Past wait_deadline a job gets one last run without waiting, so a busy generator ends it through the product's ordinary "nothing was sent" rule; the engine itself never refunds.
- Screens use useQueuedGeneration: on `queued` they watch the job and repeat the same call with the same attempt id to get the stored outcome. Server functions answer finished jobs from stored records, never by generating.
- /api/public/generation-queue is the dispatcher; it needs generator_queue_config.enabled + its Bearer secret and no schedule exists until the owner approves one. While a page is open, getGenerationJob also drives that customer's job.
- Products with their own async job row (Live Card animations, PVG starting scenes) keep their own sweep and only use holdSeconds; new such tables go into generator_active_jobs, generator_open_jobs and reconcile_generator_capacity.
