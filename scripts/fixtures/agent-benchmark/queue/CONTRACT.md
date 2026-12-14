deliver(jobs, send, {concurrency = 2, retries = 1} = {}) returns a promise.
Jobs have a string id and an opaque payload. Reject invalid limits with RangeError
before sending anything. Concurrency is a positive integer and retries is a
nonnegative integer. Keep up to concurrency distinct jobs in flight. Start queued
jobs in first-seen order as soon as capacity is free, without waiting for a batch.
The first occurrence of an id owns the payload and all retries. Duplicates share
the result even after completion, within one delivery only.

Call send(originalJob, attempt) with attempts numbered from one. A synchronous
throw or rejection is retryable only if error.retryable === true. Retry within
the same slot up to retries *additional* times. Never abort siblings on failure.
Resolve one result per input position in input order, including duplicates.
Success is {id, ok:true, value, attempts}. Failure is
{id, ok:false, error: error.message, attempts}. Do not mutate the inputs.
