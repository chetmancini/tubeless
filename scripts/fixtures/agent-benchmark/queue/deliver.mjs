export async function deliver(jobs, send, { concurrency = 2, retries = 1 } = {}) {
  const results = [];
  for (const job of jobs) {
    const value = await send(job, 1);
    results.push({ id: job.id, ok: true, value, attempts: 1 });
  }
  return results;
}
