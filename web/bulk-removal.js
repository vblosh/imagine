const FACE_LOAD_CONCURRENCY = 4;
const BATCH_SIZE = 1000;

function isPositiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function uniqueMediaIds(mediaIds) {
  return [...new Set(mediaIds.map(Number).filter(isPositiveInteger))];
}

export async function loadBulkNamedFaces(api, mediaIds, { signal } = {}) {
  const ids = uniqueMediaIds(mediaIds);
  const facesByPhoto = new Array(ids.length);
  let nextIndex = 0;

  async function loadNextPhotos() {
    while (nextIndex < ids.length && !signal?.aborted) {
      const index = nextIndex++;
      const mediaId = ids[index];
      try {
        const data = await api.get(`/api/faces/media/${mediaId}`, {}, { signal });
        if (!Array.isArray(data?.faces)) throw new Error('Missing face list');
        facesByPhoto[index] = data.faces.filter(face => face.person_tag_id != null).map(face => {
          const { id, revision, person_tag_id: tagId, person_name: name } = face;
          if (!isPositiveInteger(id) || !isPositiveInteger(revision) || !isPositiveInteger(tagId) ||
              typeof name !== 'string' || !name.trim()) {
            throw new Error('Invalid confirmed face identity');
          }
          return { id, revision, tagId, name, mediaId };
        });
      } catch (_) {
        facesByPhoto[index] = null;
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(ids.length, FACE_LOAD_CONCURRENCY) }, loadNextPhotos));
  signal?.throwIfAborted();
  return {
    faces: facesByPhoto.flatMap(faces => faces ?? []),
    failedMediaIds: ids.filter((_, index) => !facesByPhoto[index])
  };
}

async function runRemovalBatches(targets, submitChunk) {
  const affectedMediaIds = new Set();
  const uncertainMediaIds = new Set();
  const failedMediaIds = new Set();
  let updated = 0;
  let failed = 0;
  let unknown = 0;
  let attempted = 0;

  for (let offset = 0; offset < targets.length; offset += BATCH_SIZE) {
    const chunk = targets.slice(offset, offset + BATCH_SIZE);
    attempted += chunk.length;
    let outcomes;
    try {
      outcomes = await submitChunk(chunk);
    } catch (error) {
      // These routes also return 400 from catch-all handlers that can run after writes.
      const badRequest = error.status === 400 && !/^Invalid (request|JSON):/.test(error.message);
      if (badRequest || error.status === 401 || error.status === 403) {
        failed += chunk.length;
      } else {
        // The server may have applied changes before the response was lost.
        for (const { mediaId } of chunk) uncertainMediaIds.add(mediaId);
        unknown += chunk.length;
      }
      break;
    }
    let incomplete = false;
    for (const { id, mediaId } of chunk) {
      const outcome = outcomes.get(id);
      if (outcome === true) {
        updated++;
        affectedMediaIds.add(mediaId);
      } else if (outcome === false) {
        failed++;
        failedMediaIds.add(mediaId);
      } else {
        incomplete = true;
        unknown++;
        uncertainMediaIds.add(mediaId);
      }
    }
    if (incomplete) break;
  }

  return {
    updated,
    failed,
    unknown,
    unattempted: targets.length - attempted,
    affectedMediaIds: [...affectedMediaIds],
    failedMediaIds: [...failedMediaIds],
    uncertainMediaIds: [...uncertainMediaIds]
  };
}

export function clearBulkFaceIdentities(api, faces) {
  const targets = [...new Map(faces.map(face => [face.id, face])).values()];
  return runRemovalBatches(targets, async chunk => {
    const result = await api.post('/api/faces/batch', {
      action: 'identity',
      tag_id: null,
      faces: chunk.map(({ id, revision }) => ({ id, revision }))
    });
    const updatedIds = new Set(result?.updated?.map(face => face.id));
    const failedIds = new Set(result?.failed?.map(face => face.id));
    const outcomes = new Map();
    for (const { id } of chunk) {
      const didUpdate = updatedIds.has(id);
      if (didUpdate !== failedIds.has(id)) outcomes.set(id, didUpdate);
    }
    return outcomes;
  });
}

export function clearBulkGps(api, mediaIds) {
  const targets = uniqueMediaIds(mediaIds).map(id => ({ id, mediaId: id }));
  return runRemovalBatches(targets, async chunk => {
    const ids = chunk.map(({ id }) => id);
    const result = await api.post('/api/media/batch-gps', { ids, has_gps: false });
    if (!Array.isArray(result?.failed_ids)) return new Map();
    const failedIds = new Set(result.failed_ids);
    const idSet = new Set(ids);
    if (result.updated_count !== ids.length - failedIds.size || result.failed_ids.some(id => !idSet.has(id))) {
      return new Map();
    }
    return new Map(ids.map(id => [id, !failedIds.has(id)]));
  });
}
