export function importPhotos(progress, id) {
  return id && progress.import_id === id && !progress.is_running
    ? progress.new_photo_ids || [] : [];
}

export function availableTasks(search, faces, tags) {
  const semantic = Boolean(search.built && search.ready);
  return {
    semantic,
    faces: Boolean(faces.built && faces.ready),
    'smart-tags': Boolean(semantic && tags.built && tags.ready && tags.taxonomyReady)
  };
}

export function configureChoices(inputs, available, run) {
  const [semantic, , tags] = inputs;
  const update = () => { run.disabled = !inputs.some(input => input.checked); };
  for (const input of inputs) {
    input.checked = available[input.value];
    input.disabled = !input.checked;
    input.onchange = () => {
      if (!semantic.checked && input === semantic) tags.checked = false;
      if (tags.checked) semantic.checked = true;
      update();
    };
  }
  update();
}

export async function runTasks(ids, selected, submit, onFaceSummary) {
  if (!ids.length) return;
  async function index() {
    if (!selected.includes('semantic')) return;
    if (await submit('semantic', ids) && selected.includes('smart-tags')) {
      await submit('smart-tags', ids);
    }
  }
  async function faces() {
    if (!selected.includes('faces')) return;
    const totals = { processed: 0, skipped: 0, failed: 0, unknown: 0, unattempted: ids.length };
    for (let i = 0; i < ids.length; i += 1000) {
      const batch = ids.slice(i, i + 1000);
      const job = await submit('faces', batch);
      if (!job) break;
      const processed = job === true ? batch.length : job.processed || 0;
      const skipped = job.skipped || 0;
      const failed = job.failed || 0;
      const confirmed = processed + skipped + failed;
      const unknown = job.state === 'unknown' ? batch.length - confirmed : 0;
      totals.processed += processed;
      totals.skipped += skipped;
      totals.failed += failed;
      totals.unknown += unknown;
      totals.unattempted -= confirmed + unknown;
      if (job !== true && job.state !== 'completed') break;
    }
    onFaceSummary?.(totals);
    return totals;
  }
  const [, faceTotals] = await Promise.all([index(), faces()]);
  return faceTotals;
}

export async function submitJob(api, task, ids, signal, report) {
  const base = '/api/' + task + '/jobs';
  const response = await api.post(base, { scope: 'selected', media_ids: ids, force: false });
  const id = response?.job_id || response?.job?.id || response?.id;
  if (!id) throw new Error('Missing job ID');
  const url = base + '/' + id;
  const cancel = () => api.post(url + '/cancel', {}).catch(() => {
    // Poll below to reconcile an unconfirmed cancellation.
  });
  if (signal.aborted) cancel();
  else signal.addEventListener('abort', cancel, { once: true });
  try {
    let errors = 0;
    for (;;) {
      try {
        const result = await api.get(url);
        const job = result?.job || result;
        if (job?.id !== id || !job.state) throw new Error('Invalid job response');
        report(job);
        if (['completed', 'failed', 'cancelled', 'interrupted'].includes(job.state)) return job;
        errors = 0;
      } catch (error) {
        if (++errors >= 3) throw error;
      }
      await new Promise(resolve => setTimeout(resolve, 750));
    }
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}
