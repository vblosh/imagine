/** Browser controls for local face analysis and human identity review. */

import { api, escapeHtml } from './api.js';
import { dom, showToast } from './dom.js';
import { state } from './state.js';
import { t } from './i18n.js';
import { loadMedia, loadMetadata } from './grid.js';

const GRID_GROUP_PAGE_SIZE = 48;
const GRID_GROUP_DOM_LIMIT = GRID_GROUP_PAGE_SIZE * 2;
const FACE_BATCH_SIZE = 1000;
const JOB_REQUEST_KEY = 'imagine_face_job_request';
const JOB_DISMISSED_KEY = 'imagine_face_job_dismissed';
const TERMINAL_JOB_STATES = new Set(['cancelled', 'completed', 'interrupted', 'failed']);
const inspectorFaceById = new Map();
const faceOverlayContexts = new WeakMap();
const faceOverlayTrackers = new WeakMap();
const faceOverlayNodes = new Set();

let faceStatus = null;
let currentJob = null;
let currentRequest = null;
let submissionError = '';
let jobPollTimer = null;
let jobPollInFlight = false;
let jobPollErrorCount = 0;
const MAX_JOB_POLL_ERRORS = 5;

function isScanRunning() {
  return Boolean(currentJob && !TERMINAL_JOB_STATES.has(currentJob.state));
}
let scanDialogSelectedIds = [];
let gridFaces = [];
let gridTotal = 0;
let gridLoadToken = 0;
let gridLoadController = null;
let gridGroupRequestToken = 0;
let gridViewToken = 0;
let gridJobId = null;
let gridSnapshot = '';
let gridGroups = [];
let gridGroupIndex = 0;
let gridGroupTotal = 0;
let gridGroupLoadingMore = false;
let gridLoadedFaces = new Map();
let gridSelectedFaceById = new Map();
let gridPageCache = new Map();
let gridFaceIndexById = new Map();
let gridFaceByIndex = new Map();
let gridPageInflight = new Map();
let gridFailedPageOffsets = new Set();
let gridPendingFaceIds = new Set();
let gridRetainedFacesByIndex = new Map();
let gridRetainedCardsById = new Map();
let gridRetainedGroupKey = '';
let gridRetainedGroupFaceCount = 0;
let gridLastQuerySignature = '';
let gridCardHeightByLayout = new Map();
let gridGroupWindow = { start: 0, end: 0, columns: 1, rowHeight: 240 };
let gridScrollFrame = 0;
let gridViewportResizeObserver = null;
let gridViewportEventsBound = false;
let gridIsLoading = false;
let gridActionBusy = false;
let gridSelection = new Set();
let gridRangeAnchor = null;
let gridRangeAnchorIndex = null;
let gridLastClicked = null;
let gridModalReturnFocus = null;
let scanModalReturnFocus = null;
let forcePendingRequest = null;
let currentInspectorMediaId = null;
let inspectorRequestId = 0;
let busyFaces = new Set();
let lastAutoOpenedJobId = null;
let faceOverlayResizeListenerBound = false;

const byId = id => document.getElementById(id);

function utf8ByteLength(value) {
  let bytes = 0;
  for (const character of String(value)) {
    const codePoint = character.codePointAt(0);
    bytes += codePoint <= 0x7f ? 1 : codePoint <= 0x7ff ? 2 : codePoint <= 0xffff ? 3 : 4;
  }
  return bytes;
}

function isFaceReady() {
  return Boolean(faceStatus && faceStatus.built === true && faceStatus.ready === true);
}

function faceJobNeedsRetry(job = currentJob) {
  return Boolean(job && ((Number(job.remaining) || 0) > 0 || (Number(job.failed) || 0) > 0));
}

function faceSetupMessage() {
  if (!faceStatus) return t('face_status_unavailable');
  if (faceStatus.built !== true) return String(faceStatus.error || t('face_unavailable'));
  if (faceStatus.ready !== true) {
    return String(faceStatus.error || t('face_unavailable'));
  }
  return '';
}

function showSetupNotice(node, message) {
  if (!node) return;
  node.textContent = message || '';
  node.hidden = !message;
}

function updateAnalyzeAvailability() {
  const message = faceSetupMessage();
  showSetupNotice(byId('faceGridNotice'), message);
  showSetupNotice(byId('faceJobNotice'), message);
  if (byId('faceJobStartBtn')) byId('faceJobStartBtn').disabled = !isFaceReady();
}
export function updateSettingsFaceStatus() {
  const el = dom.settingsFaceStatus || byId('settingsFaceStatus');
  if (!el) return;
  if (!faceStatus || !faceStatus.built) {
    el.textContent = 'Status: Face recognition engine not built in this binary';
  } else if (!faceStatus.ready) {
    const indexSize = faceStatus.indexSize != null ? faceStatus.indexSize : (faceStatus.index_size != null ? faceStatus.index_size : 0);
    el.textContent = `Status: Model unavailable or offline (${indexSize} faces indexed)`;
  } else {
    const indexSize = faceStatus.indexSize != null ? faceStatus.indexSize : (faceStatus.index_size != null ? faceStatus.index_size : 0);
    const model = faceStatus.model || faceStatus.modelId || (faceStatus.runtime && faceStatus.runtime.pipeline_version) || 'buffalo_l';
    el.textContent = `Status: Ready (${indexSize} faces indexed, model: ${model})`;
  }
}

export async function refreshFaceStatus(options = {}) {
  const { autoOpen = true } = options;
  try {
    faceStatus = await api.get('/api/faces/status');
  } catch (_) {
    faceStatus = { built: Boolean(state.faceAnalysisBuilt), ready: false, error: t('face_status_unavailable') };
  }
  if (faceStatus && faceStatus.built) {
    if (faceStatus.indexSize == null && faceStatus.index_size == null) {
      try {
        const gridRes = await api.get('/api/faces/grid', { limit: 1, includeDismissed: true });
        if (gridRes && typeof gridRes.total === 'number') {
          faceStatus.indexSize = gridRes.total;
        }
      } catch (_) {
        faceStatus.indexSize = 0;
      }
    }
  }
  state.faceAnalysisAvailable = Boolean(faceStatus && faceStatus.built && faceStatus.ready);
  state.faceAnalysisBuilt = Boolean(faceStatus && faceStatus.built);
  state.faceIndexSize = (faceStatus && (faceStatus.indexSize != null ? faceStatus.indexSize : faceStatus.index_size)) || 0;
  state.faceModelId = (faceStatus && (faceStatus.model || faceStatus.modelId)) || 'buffalo_l';

  updateAnalyzeAvailability();
  updatePeopleReviewCount();
  updateSettingsFaceStatus();
  const job = faceStatus && faceStatus.job;
  if (job && job.id) {
    currentJob = job;
    const needsRetry = (Number(job.remaining) || 0) > 0 || (Number(job.failed) || 0) > 0;
    // The in-memory request is persisted for this browser, but a restarted
    // server may report an interrupted job created by another session. The
    // API intentionally does not expose the original ID list, so offer the
    // safe catalog retry path for any unfinished work in that case.
    currentRequest = readSavedJobRequest(job.id) || (job.state && TERMINAL_JOB_STATES.has(job.state)
      ? (needsRetry ? { scope: 'catalog', media_ids: [] } : null)
      : { scope: 'catalog', media_ids: [] });
    renderJobState();
    const isDismissed = isJobDismissed(job.id);
    if (!TERMINAL_JOB_STATES.has(job.state)) {
      if (autoOpen && !isDismissed) {
        openJobModal();
      }
      scheduleJobPoll(0);
    } else if (needsRetry) {
      if (autoOpen && !isDismissed) {
        openJobModal();
      }
    }
  }
}

function getDismissedJobIds() {
  try {
    const raw = localStorage.getItem(JOB_DISMISSED_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed.map(String) : [String(parsed)]);
  } catch (_) {
    return new Set();
  }
}

function isJobDismissed(jobId) {
  if (!jobId) return false;
  return getDismissedJobIds().has(String(jobId));
}

function dismissJob(jobId) {
  if (!jobId) return;
  try {
    const set = getDismissedJobIds();
    set.add(String(jobId));
    localStorage.setItem(JOB_DISMISSED_KEY, JSON.stringify(Array.from(set)));
  } catch (_) {}
}

function clearDismissedJob(jobId) {
  try {
    if (!jobId) {
      localStorage.removeItem(JOB_DISMISSED_KEY);
    } else {
      const set = getDismissedJobIds();
      set.delete(String(jobId));
      localStorage.setItem(JOB_DISMISSED_KEY, JSON.stringify(Array.from(set)));
    }
  } catch (_) {}
}

function readSavedJobRequest(jobId) {
  try {
    const saved = JSON.parse(localStorage.getItem(JOB_REQUEST_KEY) || 'null');
    return saved && String(saved.job_id) === String(jobId) ? saved.request : null;
  } catch (_) {
    return null;
  }
}

function saveJobRequest(jobId, request) {
  try {
    localStorage.setItem(JOB_REQUEST_KEY, JSON.stringify({ job_id: jobId, request }));
  } catch (_) {}
}

function clearSavedJobRequest(jobId) {
  try {
    const saved = JSON.parse(localStorage.getItem(JOB_REQUEST_KEY) || 'null');
    if (!jobId || (saved && String(saved.job_id) === String(jobId))) {
      localStorage.removeItem(JOB_REQUEST_KEY);
    }
  } catch (_) {}
}

function openJobModal() {
  const modal = byId('faceJobModal');
  if (!modal) return;
  if (modal.style.display !== 'flex') scanModalReturnFocus = document.activeElement;
  modal.style.display = 'flex';
  renderJobState();
  const focusTarget = currentJob ? byId('faceJobCloseBtn') : byId('faceScanScope');
  focusTarget?.focus();
}

function closeJobModal(restoreFocus = true, markDismissed = true) {
  const modal = byId('faceJobModal');
  if (modal) modal.style.display = 'none';
  if (markDismissed === true) {
    const jobId = (currentJob && currentJob.id) || (faceStatus && faceStatus.job && faceStatus.job.id);
    if (jobId) {
      dismissJob(jobId);
    }
  }
  const shouldRestoreFocus = restoreFocus === true || (typeof restoreFocus === 'object' && restoreFocus !== null);
  if (shouldRestoreFocus) {
    let returnTarget = scanModalReturnFocus;
    if (returnTarget && returnTarget.closest && returnTarget.closest('#settingsModal')) {
      returnTarget = byId('settingsBtn') || returnTarget;
    }
    if (returnTarget && typeof returnTarget.focus === 'function' && document.contains(returnTarget)) {
      try {
        returnTarget.focus();
      } catch (_) {}
    }
  }
  scanModalReturnFocus = null;
}

function setJobButton(button, visible, disabled = false) {
  if (!button) return;
  button.hidden = !visible;
  button.style.display = visible ? '' : 'none';
  button.disabled = disabled;
}

function renderJobState() {
  updateAnalyzeAvailability();
  const hasJob = Boolean(currentJob);
  const initial = !hasJob && Boolean(currentRequest);
  const running = hasJob && !TERMINAL_JOB_STATES.has(currentJob.state);
  const canRetry = hasJob && !running && faceJobNeedsRetry(currentJob) && Boolean(currentRequest);
  const stateNode = byId('faceJobState');
  const progressWrap = byId('faceJobProgressWrap');
  const progress = byId('faceJobProgress');
  const counts = byId('faceJobCounts');
  const error = byId('faceJobError');
  const forceOption = byId('faceForceOption');
  const scopeLabel = byId('faceScanScopeWrap');

  if (initial) {
    const count = currentRequest.scope === 'selected' ? currentRequest.media_ids.length : null;
    stateNode.textContent = currentRequest.scope === 'catalog'
      ? t('face_start_catalog_prompt')
      : t('face_start_selected_prompt', { count });
  } else if (hasJob) {
    const stateKey = `face_job_state_${currentJob.state}`;
    stateNode.textContent = t(stateKey);
  } else {
    stateNode.textContent = '';
  }

  if (progressWrap) progressWrap.hidden = !hasJob;
  if (hasJob) {
    const total = Math.max(0, Number(currentJob.total) || 0);
    const processed = Math.max(0, Number(currentJob.processed) || 0);
    const skipped = Math.max(0, Number(currentJob.skipped) || 0);
    const failed = Math.max(0, Number(currentJob.failed) || 0);
    const remaining = Math.max(0, Number(currentJob.remaining) || 0);
    const done = Math.min(total, processed + skipped + failed);
    if (progress) progress.value = total ? Math.round(done * 100 / total) : 0;
    if (counts) counts.textContent = t('face_job_counts', { processed, skipped, failed, remaining, total });
  }

  const errorMessage = submissionError || (hasJob && currentJob.error ? String(currentJob.error) : '');
  if (error) {
    error.textContent = errorMessage;
    error.hidden = !errorMessage;
  }
  if (forceOption) forceOption.hidden = !initial;
  if (scopeLabel) scopeLabel.hidden = !initial;
  if (byId('faceSelectedScopeOption')) {
    byId('faceSelectedScopeOption').disabled = scanDialogSelectedIds.length === 0;
  }

  setJobButton(byId('faceViewFacesBtn'), true);
  setJobButton(byId('faceJobStartBtn'), initial || canRetry, !isFaceReady());
  setJobButton(byId('faceJobStopBtn'), running, currentJob && currentJob.state === 'cancelling');
  setJobButton(byId('faceJobDoneBtn'), true);
}

function selectedPhotoIds() {
  const mediaById = new Map((state.mediaItems || []).map(media => [Number(media.id), media]));
  return Array.from(state.selectedIds)
    .map(Number)
    .filter(id => Number.isInteger(id) && id > 0)
    .filter(id => {
      const item = mediaById.get(id);
      if (!item) return true;
      return !item.media_type || item.media_type === 'photo';
    });
}

export function openFaceAnalysisDialog() {
  const activeJobId = (currentJob && currentJob.id) || (faceStatus && faceStatus.job && faceStatus.job.id);
  if (activeJobId) {
    clearDismissedJob(activeJobId);
  }
  if (currentJob && !TERMINAL_JOB_STATES.has(currentJob.state)) {
    openJobModal();
    return;
  }
  scanDialogSelectedIds = selectedPhotoIds();
  currentJob = null;
  const scope = byId('faceScanScope');
  if (scope) scope.value = scanDialogSelectedIds.length ? 'selected' : 'catalog';
  currentRequest = scanDialogSelectedIds.length
    ? { scope: 'selected', media_ids: [...scanDialogSelectedIds] }
    : { scope: 'catalog', media_ids: [] };
  if (byId('faceForceReanalysis')) byId('faceForceReanalysis').checked = false;
  openJobModal();
}

async function startFaceJob(retry = false) {
  if (!retry) {
    const scope = byId('faceScanScope')?.value || 'catalog';
    currentRequest = scope === 'selected'
      ? { scope, media_ids: [...scanDialogSelectedIds] }
      : { scope, media_ids: [] };
  }
  if (!currentRequest || !isFaceReady()) return;
  const force = !retry && Boolean(byId('faceForceReanalysis')?.checked);
  const request = { ...currentRequest, force };
  if (force && !retry) {
    forcePendingRequest = request;
    openForceWarningModal();
    return;
  }
  await submitFaceJob(request);
}

async function submitFaceJob(request) {
  currentRequest = request;
  submissionError = '';
  const body = { scope: request.scope, force: request.force === true };
  if (request.scope === 'selected') body.media_ids = request.media_ids;

  setJobButton(byId('faceJobStartBtn'), true, true);
  const error = byId('faceJobError');
  if (error) { error.textContent = ''; error.hidden = true; }
  try {
    const result = await api.post('/api/faces/jobs', body);
    currentJob = result && result.job ? result.job : result;
    if (!currentJob || !currentJob.id) throw new Error(t('face_status_unavailable'));
    jobPollErrorCount = 0;
    saveJobRequest(currentJob.id, request);
    clearDismissedJob(currentJob.id);
    renderJobState();
    if (TERMINAL_JOB_STATES.has(currentJob.state)) {
      if (currentJob.state === 'completed') handleCompletedJob(currentJob);
    } else {
      scheduleJobPoll(0);
    }
  } catch (err) {
    submissionError = t('face_job_start_error', { error: err.message });
    renderJobState();
  }
}

function openForceWarningModal() {
  const modal = byId('faceForceWarningModal');
  if (!modal) return submitFaceJob(forcePendingRequest);
  modal.style.display = 'flex';
  byId('faceForceCancelBtn')?.focus();
}

function closeForceWarningModal() {
  const modal = byId('faceForceWarningModal');
  if (modal) modal.style.display = 'none';
  forcePendingRequest = null;
  byId('faceJobStartBtn')?.focus();
}

async function confirmForceWarning() {
  const request = forcePendingRequest;
  if (!request) return closeForceWarningModal();
  const modal = byId('faceForceWarningModal');
  if (modal) modal.style.display = 'none';
  forcePendingRequest = null;
  await submitFaceJob(request);
}

function scheduleJobPoll(delay = 1300) {
  if (jobPollTimer) window.clearTimeout(jobPollTimer);
  if (!currentJob || TERMINAL_JOB_STATES.has(currentJob.state)) return;
  jobPollTimer = window.setTimeout(pollFaceJob, delay);
}

async function pollFaceJob() {
  if (!currentJob || TERMINAL_JOB_STATES.has(currentJob.state) || jobPollInFlight) return;
  jobPollInFlight = true;
  try {
    const result = await api.get(`/api/faces/jobs/${encodeURIComponent(currentJob.id)}`);
    currentJob = result && result.job ? result.job : result;
    jobPollErrorCount = 0;
    renderJobState();
    if (TERMINAL_JOB_STATES.has(currentJob.state)) {
      if (currentJob.state === 'completed') handleCompletedJob(currentJob);
      if (currentInspectorMediaId) refreshInspectorFaces(currentInspectorMediaId, { force: true });
    } else {
      scheduleJobPoll();
    }
  } catch (err) {
    jobPollErrorCount += 1;
    const error = byId('faceJobError');
    if (error) {
      error.textContent = err.message;
      error.hidden = false;
    }
    if (jobPollErrorCount < MAX_JOB_POLL_ERRORS) {
      const backoff = Math.min(30000, 3000 * Math.pow(2, jobPollErrorCount - 1));
      scheduleJobPoll(backoff);
    }
  } finally {
    jobPollInFlight = false;
  }
}

async function cancelFaceJob() {
  if (!currentJob || TERMINAL_JOB_STATES.has(currentJob.state)) return;
  setJobButton(byId('faceJobStopBtn'), true, true);
  try {
    const result = await api.post(`/api/faces/jobs/${encodeURIComponent(currentJob.id)}/cancel`, {});
    currentJob = result && result.job ? result.job : (result && result.id ? result : { ...currentJob, state: 'cancelling' });
    renderJobState();
    scheduleJobPoll(0);
  } catch (err) {
    const error = byId('faceJobError');
    if (error) {
      error.textContent = t('face_job_cancel_error', { error: err.message });
      error.hidden = false;
    }
    renderJobState();
  }
}

async function retryFaceJob() {
  if (!currentRequest) return;
  const retryRequest = { ...currentRequest, force: false };
  if (retryRequest.scope === 'selected') retryRequest.media_ids = [...retryRequest.media_ids];
  currentRequest = retryRequest;
  currentJob = null;
  if (byId('faceForceReanalysis')) byId('faceForceReanalysis').checked = false;
  await startFaceJob(true);
}

function peopleTags() {
  return (state.tags || []).filter(tag => String(tag.category || 'keyword').toLowerCase() === 'people');
}

function peopleOptions() {
  return `<option value="">${escapeHtml(t('face_choose_person'))}</option>` + peopleTags()
    .map(tag => `<option value="${Number(tag.id)}">${escapeHtml(tag.name)}</option>`).join('');
}

function safeCropUrl(face) {
  const fallback = `/api/faces/${encodeURIComponent(Number(face.id) || 0)}/crop?revision=${encodeURIComponent(Number(face.revision) || 0)}`;
  const candidate = typeof face.crop_url === 'string' ? face.crop_url : '';
  if (candidate.startsWith('/') && !candidate.startsWith('//')) return candidate;
  return fallback;
}

function faceCardMarkup(face) {
  const id = Number(face.id);
  if (!Number.isInteger(id) || id <= 0) return '';
  const currentName = face.person_name || t('face_unnamed');
  const image = `<img class="face-card-crop" src="${escapeHtml(safeCropUrl(face))}" alt="${escapeHtml(t('face_crop_alt', { name: currentName }))}" loading="lazy">`;
  const mediaLabel = t('face_open_photo', { id: Number(face.media_id) || '' });
  const suggestion = !face.dismissed && Array.isArray(face.suggestions) ? face.suggestions[0] : null;
  const removeLabel = face.person_tag_id != null ? t('face_clear_identity') : t('face_dismiss');
  const disabled = busyFaces.has(String(id)) ? ' disabled' : '';
  const removeButton = !face.dismissed || face.person_tag_id != null
    ? `<button type="button" class="face-card-remove" data-face-remove title="${escapeHtml(removeLabel)}" aria-label="${escapeHtml(removeLabel)}"${disabled}>×</button>`
    : '';
  const title = face.person_tag_id == null
    ? `<button type="button" class="face-card-title face-card-name" data-face-name aria-expanded="false"${disabled}>${escapeHtml(currentName)}</button>`
    : `<div class="face-card-title" tabindex="-1">${escapeHtml(currentName)}</div>`;
  const detail = face.dismissed ? t('face_dismissed')
    : face.person_tag_id != null ? t('face_confirmed_identity')
      : suggestion ? t('face_suggested_person', { name: suggestion.name || '' }) : '';
  const detailMarkup = detail ? `<div class="face-card-meta">${escapeHtml(detail)}</div>` : '';
  return `<article class="face-card" data-face-id="${id}">
    ${removeButton}<div class="face-card-image-row">${image}<div class="face-card-copy">${title}<div class="face-card-meta">${escapeHtml(mediaLabel)}</div>${detailMarkup}</div></div>
  </article>`;
}

function renderFaceCards(container, faces) {
  if (!container) return;
  inspectorFaceById.clear();
  for (const face of faces || []) inspectorFaceById.set(String(face.id), face);
  container.innerHTML = (faces || []).map(face => faceCardMarkup(face)).join('');
}

function updateFaceOverlayGeometry(svg) {
  const context = faceOverlayContexts.get(svg);
  if (!context) return;
  const { image, wrapper, mediaData, enabled } = context;
  const width = Number(mediaData && mediaData.width);
  const height = Number(mediaData && mediaData.height);
  if (!(enabled && width > 0 && height > 0 && svg.childElementCount > 0 && image && wrapper)) {
    svg.setAttribute('hidden', '');
    return;
  }
  const imageRect = image.getBoundingClientRect();
  const wrapperRect = wrapper.getBoundingClientRect();
  if (!(imageRect.width > 0 && imageRect.height > 0 && wrapperRect.width > 0 && wrapperRect.height > 0)) {
    svg.setAttribute('hidden', '');
    return;
  }
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  svg.style.inset = 'auto';
  svg.style.left = `${imageRect.left - wrapperRect.left}px`;
  svg.style.top = `${imageRect.top - wrapperRect.top}px`;
  svg.style.right = 'auto';
  svg.style.bottom = 'auto';
  svg.style.width = `${imageRect.width}px`;
  svg.style.height = `${imageRect.height}px`;
  svg.style.transform = '';
  svg.removeAttribute('hidden');
}

function scheduleFaceOverlayGeometry(svg, followTransform = false) {
  const tracker = faceOverlayTrackers.get(svg);
  updateFaceOverlayGeometry(svg);
  if (!tracker) return;
  if (followTransform) {
    tracker.followUntil = performance.now() + 240;
  }
  if (tracker.frame) return;
  const tick = now => {
    updateFaceOverlayGeometry(svg);
    if (now < (tracker.followUntil || 0)) {
      tracker.frame = requestAnimationFrame(tick);
    } else {
      tracker.frame = 0;
    }
  };
  if (followTransform) tracker.frame = requestAnimationFrame(tick);
}

function disposeFaceOverlayTracker(svg) {
  const tracker = faceOverlayTrackers.get(svg);
  if (tracker) {
    if (tracker.frame) cancelAnimationFrame(tracker.frame);
    tracker.abortController?.abort();
    tracker.resizeObserver?.disconnect();
    tracker.mutationObserver?.disconnect();
    faceOverlayTrackers.delete(svg);
  }
}

function ensureFaceOverlayTracking(svg, image, wrapper, followTransform = false) {
  if (!svg || !image || !wrapper) return;
  for (const node of faceOverlayNodes) {
    if (!node.isConnected) {
      faceOverlayNodes.delete(node);
      disposeFaceOverlayTracker(node);
    }
  }
  faceOverlayNodes.add(svg);
  if (!faceOverlayResizeListenerBound) {
    window.addEventListener('resize', () => {
      for (const node of faceOverlayNodes) {
        if (!node.isConnected) {
          faceOverlayNodes.delete(node);
          disposeFaceOverlayTracker(node);
        } else {
          scheduleFaceOverlayGeometry(node);
        }
      }
    });
    faceOverlayResizeListenerBound = true;
  }
  const previous = faceOverlayTrackers.get(svg);
  if (previous && previous.image === image && previous.wrapper === wrapper) return;
  if (previous?.frame) cancelAnimationFrame(previous.frame);
  previous?.abortController?.abort();
  previous?.resizeObserver?.disconnect();
  previous?.mutationObserver?.disconnect();
  const abortController = new AbortController();
  const tracker = {
    image,
    wrapper,
    frame: 0,
    followUntil: 0,
    abortController,
    resizeObserver: null,
    mutationObserver: null
  };
  const onLoad = () => scheduleFaceOverlayGeometry(svg, followTransform);
  image.addEventListener('load', onLoad, { signal: abortController.signal });
  image.addEventListener('transitionend', event => {
    if (event.propertyName === 'transform') scheduleFaceOverlayGeometry(svg);
  }, { signal: abortController.signal });
  if (typeof ResizeObserver !== 'undefined') {
    tracker.resizeObserver = new ResizeObserver(() => scheduleFaceOverlayGeometry(svg));
    tracker.resizeObserver.observe(image);
    tracker.resizeObserver.observe(wrapper);
  }
  if (followTransform && typeof MutationObserver !== 'undefined') {
    tracker.mutationObserver = new MutationObserver(() => scheduleFaceOverlayGeometry(svg, true));
    tracker.mutationObserver.observe(image, { attributes: true, attributeFilter: ['style'] });
  }
  faceOverlayTrackers.set(svg, tracker);
}

function renderFaceOverlay(svg, mediaData, enabled, image, wrapper, followTransform = false) {
  if (!svg) return;
  svg.replaceChildren();
  faceOverlayContexts.set(svg, { mediaData, enabled, image, wrapper });
  ensureFaceOverlayTracking(svg, image, wrapper, followTransform);
  const width = Number(mediaData && mediaData.width);
  const height = Number(mediaData && mediaData.height);
  const faces = Array.isArray(mediaData && mediaData.faces) ? mediaData.faces : [];
  if (width > 0 && height > 0) {
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    for (const face of faces) {
      const x = Number(face.x);
      const y = Number(face.y);
      const faceWidth = Number(face.width);
      const faceHeight = Number(face.height);
      if (face.dismissed || ![x, y, faceWidth, faceHeight].every(Number.isFinite) || faceWidth <= 0 || faceHeight <= 0) continue;
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rect.setAttribute('class', 'face-box');
      rect.setAttribute('x', String(x));
      rect.setAttribute('y', String(y));
      rect.setAttribute('width', String(faceWidth));
      rect.setAttribute('height', String(faceHeight));
      const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
      title.textContent = face.person_name || t('face_name_person');
      rect.appendChild(title);
      svg.appendChild(rect);
    }
  }
  scheduleFaceOverlayGeometry(svg, followTransform);
}

async function refreshInspectorFaces(mediaId, { force = false } = {}) {
  const section = byId('inspectorFacesSection');
  const list = byId('inspectorFaceList');
  const status = byId('inspectorFaceState');
  const toggle = byId('inspectorFaceOverlayToggle');
  const image = byId('inspectorImg');
  const wrapper = byId('inspectorPreviewWrapper');
  const id = Number(mediaId);
  if (!Number.isInteger(id) || id <= 0 || !section) return;
  currentInspectorMediaId = id;
  section.style.display = 'block';
  if (!force && list?.dataset.mediaId === String(id) && list.dataset.loaded === 'true') return;
  const requestId = ++inspectorRequestId;
  if (status) status.textContent = t('face_loading');
  if (list) {
    if (list.dataset.mediaId !== String(id)) {
      list.replaceChildren();
      inspectorFaceById.clear();
    }
    list.dataset.mediaId = String(id);
    list.dataset.loaded = 'false';
  }
  try {
    const data = await api.get(`/api/faces/media/${id}`);
    if (requestId !== inspectorRequestId || currentInspectorMediaId !== id) return;
    const faces = Array.isArray(data.faces) ? data.faces : [];
    if (list) {
      renderFaceCards(list, faces);
      list.dataset.loaded = 'true';
    }
    const stateName = String(data.state || '').toLowerCase();
    if (status) {
      if (data.error) status.textContent = t('face_failed', { error: data.error });
      else if (faces.length) status.textContent = t('face_count', { count: faces.length });
      else if (['complete', 'completed', 'done', 'succeeded'].includes(stateName)) status.textContent = t('face_no_faces');
      else if (['failed', 'error'].includes(stateName)) status.textContent = t('face_failed', { error: data.error || t('face_status_unavailable') });
      else status.textContent = t('face_not_analyzed');
    }
    renderFaceOverlay(byId('inspectorFaceOverlay'), data, Boolean(toggle?.checked), image, wrapper);
  } catch (err) {
    if (requestId !== inspectorRequestId || currentInspectorMediaId !== id) return;
    inspectorFaceById.clear();
    if (list) { list.replaceChildren(); list.dataset.loaded = 'false'; }
    if (status) status.textContent = t('face_failed', { error: err.message });
    renderFaceOverlay(byId('inspectorFaceOverlay'), null, false, image, wrapper);
  }
}

function handleInspectorFaceClick(event) {
  const button = event.target.closest('[data-face-name], [data-face-remove], [data-face-name-cancel]');
  if (!button || button.disabled) return;
  const card = button.closest('.face-card');
  const face = inspectorFaceById.get(card?.dataset.faceId);
  if (!face || busyFaces.has(String(face.id))) return;
  const nameButton = card.querySelector('[data-face-name]');
  const form = card.querySelector('.face-card-controls');
  if (button.matches('[data-face-remove]')) {
    if (face.person_tag_id != null) updateInspectorFace(card, 'identity', { tag_id: null });
    else updateInspectorFace(card, 'dismiss', { dismissed: true });
  } else if (form) {
    form.remove();
    nameButton.setAttribute('aria-expanded', 'false');
    nameButton.focus();
  } else if (button === nameButton) {
    card.insertAdjacentHTML('beforeend', `
      <form class="face-card-controls">
        <label>${escapeHtml(t('face_choose_person'))}
          <select class="face-person-select" name="person">${peopleOptions()}</select>
        </label>
        <label>${escapeHtml(t('face_name_person'))}
          <input class="face-name-input" name="personName" type="text" maxlength="100"
            placeholder="${escapeHtml(t('face_name_placeholder'))}">
        </label>
        <div class="face-card-actions">
          <button type="submit" class="btn btn-primary">${escapeHtml(t('face_save_identity'))}</button>
          <button type="button" class="btn btn-secondary" data-face-name-cancel>${escapeHtml(t('cancel'))}</button>
        </div>
      </form>`);
    const editor = card.querySelector('form');
    const input = editor.elements.personName;
    const select = editor.elements.person;
    input.addEventListener('input', () => {
      if (input.value.trim()) select.value = '';
    });
    select.addEventListener('change', () => {
      if (select.value) input.value = '';
    });
    nameButton.setAttribute('aria-expanded', 'true');
    input.focus();
  }
}

function submitInspectorFaceName(event) {
  const form = event.target.closest('.face-card-controls');
  if (!form) return;
  event.preventDefault();
  const fields = readIdentityFields(form.elements.person, form.elements.personName);
  if (fields) updateInspectorFace(form.closest('.face-card'), 'identity', fields);
}

async function updateInspectorFace(card, action, fields) {
  const key = card.dataset.faceId;
  const face = inspectorFaceById.get(key);
  const mediaId = Number(face?.media_id);
  if (!face || busyFaces.has(key) || mediaId !== currentInspectorMediaId) return;
  const form = card.querySelector('.face-card-controls');
  const focusWasInCard = card.contains(document.activeElement);
  const controls = card.querySelectorAll('button, input, select');
  busyFaces.add(key);
  for (const control of controls) control.disabled = true;
  let failed = false;
  try {
    const path = `/api/faces/${encodeURIComponent(key)}/${action}`;
    const updated = await api.post(path, { revision: Number(face.revision), ...fields });
    try {
      await refreshAfterFaceChanges([{ ...face, ...(updated || {}), media_id: Number(updated?.media_id) || mediaId }]);
    } catch (_) {
      if (currentInspectorMediaId === mediaId) await refreshInspectorFaces(mediaId, { force: true });
    }
    try { await refreshOpenFaceGrid(); } catch (_) {}
  } catch (err) {
    failed = true;
    if (currentInspectorMediaId === mediaId) {
      try { await refreshInspectorFaces(mediaId, { force: true }); } catch (_) {}
    }
    try { await refreshOpenFaceGrid(); } catch (_) {}
    showToast(t('face_action_error', { error: err.message }), 'error');
  } finally {
    busyFaces.delete(key);
    for (const control of controls) control.disabled = false;
    if (currentInspectorMediaId === mediaId) {
      const refreshedCard = byId('inspectorFaceList')?.querySelector(`.face-card[data-face-id="${key}"]`);
      const nameButton = refreshedCard?.querySelector('[data-face-name]');
      for (const button of refreshedCard?.querySelectorAll('[data-face-name], [data-face-remove]') || []) {
        button.disabled = false;
      }
      if (failed && form && nameButton && !refreshedCard.querySelector('.face-card-controls')) {
        refreshedCard.append(form);
        nameButton.setAttribute('aria-expanded', 'true');
      }
      if (focusWasInCard && document.activeElement === document.body) {
        if (failed && form?.isConnected) form.elements.personName.focus();
        else refreshedCard?.querySelector('.face-card-title')?.focus();
      }
    }
  }
}

function clearInspectorFaces() {
  inspectorRequestId += 1;
  currentInspectorMediaId = null;
  inspectorFaceById.clear();
  if (byId('inspectorFacesSection')) byId('inspectorFacesSection').style.display = 'none';
  if (byId('inspectorFaceList')) {
    byId('inspectorFaceList').replaceChildren();
    byId('inspectorFaceList').dataset.mediaId = '';
    byId('inspectorFaceList').dataset.loaded = 'false';
  }
  renderFaceOverlay(byId('inspectorFaceOverlay'), null, false, byId('inspectorImg'), byId('inspectorPreviewWrapper'));
}

function faceGridGroupInfo(face) {
  if (face.dismissed) return { key: 'dismissed', type: 'dismissed', title: t('face_grid_group_dismissed') };
  const suggestion = Array.isArray(face.suggestions) ? face.suggestions[0] : null;
  const confirmedTagId = Number(face.person_tag_id);
  const suggestedTagId = Number(suggestion?.tag_id);
  const tagId = confirmedTagId > 0 ? confirmedTagId : suggestedTagId > 0 ? suggestedTagId : 0;
  if (tagId > 0) {
    const title = peopleTags().find(tag => Number(tag.id) === tagId)?.name
      || face.person_name || suggestion?.name;
    return { key: `person:${tagId}`, type: 'person', title: title || t('face_person_unknown'), tagId };
  }
  return { key: 'unnamed', type: 'unnamed', title: t('face_grid_group_unnamed') };
}

function faceGridCardMarkup(face, groupKey, index = null) {
  const id = Number(face.id);
  const suggestion = !face.dismissed && Array.isArray(face.suggestions) ? face.suggestions[0] : null;
  const title = face.person_name || (suggestion && suggestion.name) || t('face_name_person');
  const meta = face.dismissed ? t('face_dismissed')
    : face.person_tag_id != null ? t('face_confirmed_identity')
      : suggestion ? t('face_similarity_score', { score: Number(suggestion.score || 0).toFixed(2) })
        : t('face_unnamed');
  const selected = gridSelection.has(String(id));
  const alt = t('face_crop_alt', { name: title });
  const indexAttr = index !== null && index !== undefined ? ` data-face-index="${index}"` : '';
  return `<label class="face-grid-card${selected ? ' selected' : ''}" data-face-id="${id}"${indexAttr} data-group-key="${escapeHtml(groupKey)}">
    <input class="face-grid-select" type="checkbox" value="${id}" aria-label="${escapeHtml(t('face_grid_select_face', { name: title }))}" ${selected ? 'checked' : ''}>
    <img class="face-grid-crop" src="${escapeHtml(safeCropUrl(face))}" alt="${escapeHtml(alt)}" loading="lazy">
    <span class="face-grid-name">${escapeHtml(title)}</span>
    <span class="face-grid-meta">${escapeHtml(t('face_open_photo', { id: Number(face.media_id) || '' }))}</span>
    <span class="face-grid-meta">${escapeHtml(meta)}</span>
  </label>`;
}

function faceGridCardText(face) {
  const suggestion = !face.dismissed && Array.isArray(face.suggestions) ? face.suggestions[0] : null;
  return {
    title: face.person_name || (suggestion && suggestion.name) || t('face_name_person'),
    meta: face.dismissed ? t('face_dismissed')
      : face.person_tag_id != null ? t('face_confirmed_identity')
        : suggestion ? t('face_similarity_score', { score: Number(suggestion.score || 0).toFixed(2) })
          : t('face_unnamed')
  };
}

function updateFaceGridCard(card, face, groupKey, { stale = false, index = null } = {}) {
  const id = Number(face.id);
  const { title, meta } = faceGridCardText(face);
  const selected = gridSelection.has(String(id));
  card.dataset.faceId = String(id);
  if (index !== null && index !== undefined) {
    card.dataset.faceIndex = String(index);
  }
  card.dataset.groupKey = groupKey;
  card.classList.toggle('face-grid-card-stale', stale);
  card.classList.toggle('selected', selected);
  const checkbox = card.querySelector('.face-grid-select');
  if (checkbox) {
    checkbox.value = String(id);
    checkbox.checked = selected;
    checkbox.disabled = gridIsLoading || gridActionBusy || stale;
    checkbox.setAttribute('aria-label', t('face_grid_select_face', { name: title }));
  }
  const image = card.querySelector('.face-grid-crop');
  if (image) {
    image.alt = t('face_crop_alt', { name: title });
    const geometry = [face.media_id, face.x, face.y, face.width, face.height].join(':');
    const currentUrl = image.getAttribute('src') || '';
    const nextUrl = safeCropUrl(face);
    // Identity review changes the revision without changing crop geometry.
    // Keep an already decoded crop image in place; update the URL if geometry
    // changed or the prior image has not loaded yet.
    if (image.dataset.cropGeometry !== geometry ||
        ((image.naturalWidth <= 0 || !image.complete) && currentUrl !== nextUrl)) {
      if (currentUrl !== nextUrl) image.setAttribute('src', nextUrl);
    }
    image.dataset.cropGeometry = geometry;
  }
  const nameNode = card.querySelector('.face-grid-name');
  if (nameNode && nameNode.textContent !== title) nameNode.textContent = title;
  const metaNodes = card.querySelectorAll('.face-grid-meta');
  if (metaNodes[0]) {
    const mediaLabel = t('face_open_photo', { id: Number(face.media_id) || '' });
    if (metaNodes[0].textContent !== mediaLabel) metaNodes[0].textContent = mediaLabel;
  }
  if (metaNodes[1] && metaNodes[1].textContent !== meta) metaNodes[1].textContent = meta;
}

function faceMatchesGridFilters(face) {
  const showNamed = Boolean(byId('faceGridShowNamed')?.checked ?? false);
  const showUnnamed = Boolean(byId('faceGridShowUnnamed')?.checked ?? true);
  const showDismissed = Boolean(byId('faceGridIncludeDismissed')?.checked ?? false);
  const confirmedPersonId = byId('faceGridConfirmedPersonFilter')?.value || '';

  if (confirmedPersonId && String(face.person_tag_id ?? '') !== confirmedPersonId) {
    return false;
  }
  if (face.dismissed) {
    return showDismissed;
  }
  const named = face.person_tag_id != null;
  return named ? showNamed : showUnnamed;
}

function filteredGridFaces() {
  return gridFaces.filter(faceMatchesGridFilters);
}

function currentGridPageFaces() {
  return filteredGridFaces();
}

function gridPageFaceAt(index) {
  if (gridFaceByIndex.has(index)) return gridFaceByIndex.get(index);
  const offset = Math.floor(index / GRID_GROUP_PAGE_SIZE) * GRID_GROUP_PAGE_SIZE;
  return gridPageCache.get(offset)?.[index - offset] || null;
}

function gridPageOffsetsForRange(start, end) {
  if (end <= start) return [];
  const first = Math.floor(start / GRID_GROUP_PAGE_SIZE) * GRID_GROUP_PAGE_SIZE;
  const last = Math.floor((end - 1) / GRID_GROUP_PAGE_SIZE) * GRID_GROUP_PAGE_SIZE;
  const offsets = [];
  for (let offset = first; offset <= last; offset += GRID_GROUP_PAGE_SIZE) offsets.push(offset);
  return offsets;
}

function computeGridWindow(group, cardsElement, existingCardHeight = 0, requestedScrollTop = null) {
  const list = byId('faceGridList');
  const style = getComputedStyle(cardsElement);
  const tracks = style.gridTemplateColumns.split(/\s+/).filter(Boolean);
  const columns = Math.max(1, tracks.length);
  const firstTrackWidth = Number.parseFloat(tracks[0]) || Math.max(112, cardsElement.clientWidth / columns);
  const measuredCard = cardsElement.querySelector('.face-grid-card:not(.face-grid-card-placeholder)');
  const rowGap = Number.parseFloat(style.rowGap) || 0;
  const layoutKey = `${columns}:${Math.round(firstTrackWidth)}`;
  const measuredHeight = measuredCard?.getBoundingClientRect().height || 0;
  if (measuredHeight > 0) gridCardHeightByLayout.set(layoutKey, measuredHeight);
  const cardHeight = measuredHeight || gridCardHeightByLayout.get(layoutKey) || existingCardHeight || firstTrackWidth + 76;
  const rowHeight = Math.max(1, cardHeight + rowGap);
  const total = Math.max(0, Number(group.faces_count) || 0);
  const totalRows = Math.ceil(total / columns);
  const listRect = list.getBoundingClientRect();
  const cardsRect = cardsElement.getBoundingClientRect();
  const cardsTop = cardsRect.top - listRect.top + list.scrollTop;
  const scrollTop = requestedScrollTop === null ? list.scrollTop : requestedScrollTop;
  const scrollInCards = Math.max(0, scrollTop - cardsTop);
  const firstVisibleRow = Math.floor(scrollInCards / rowHeight);
  const visibleRows = Math.max(1, Math.ceil(list.clientHeight / rowHeight));
  const maxRows = Math.max(1, Math.floor(GRID_GROUP_DOM_LIMIT / columns));
  const windowRows = Math.min(totalRows || 1, maxRows, visibleRows + 4);
  let startRow = Math.max(0, firstVisibleRow - 2);
  if (startRow + windowRows > totalRows) startRow = Math.max(0, totalRows - windowRows);
  const endRow = Math.min(totalRows, startRow + windowRows);
  return { start: startRow * columns, end: Math.min(total, endRow * columns), startRow, endRow, totalRows, columns, rowHeight, rowGap };
}

function renderFaceGrid(schedulePages = true) {
  const list = byId('faceGridList');
  const empty = byId('faceGridEmpty');
  const pagination = byId('faceGridPagination');
  if (!list) return;
  const group = gridGroups[gridGroupIndex] || null;
  const requestedScrollTop = list.scrollTop;
  const existingCards = new Map(Array.from(list.querySelectorAll('.face-grid-card'), card => [card.dataset.faceId, card]));
  const oldCardHeight = list.querySelector('.face-grid-card:not(.face-grid-card-placeholder)')?.getBoundingClientRect().height || 0;
  const existingContainer = list.querySelector('.face-grid-group-cards');
  const requestedWindow = group && existingContainer
    ? computeGridWindow(group, existingContainer, oldCardHeight, requestedScrollTop)
    : null;
  if (!group) {
    list.replaceChildren();
    gridFaces = [];
    gridLoadedFaces.clear();
  } else {
  const acceptPhotos = Number(group.suggestion_photos_count) || 0;
    const disabled = gridIsLoading || gridActionBusy ? 'disabled' : '';
    const groupAction = group.type === 'person' && acceptPhotos > 0
      ? `<button type="button" class="btn btn-primary btn-sm" data-face-group-accept="${escapeHtml(group.key)}" ${disabled}>${escapeHtml(t('face_grid_accept_group', { count: acceptPhotos }))}</button>`
      : group.type === 'dismissed' && gridFaces.filter(face => face.dismissed).length
        ? `<button type="button" class="btn btn-secondary btn-sm" data-face-group-restore="dismissed" ${disabled}>${escapeHtml(t('face_grid_restore_visible', { count: gridFaces.filter(face => face.dismissed).length }))}</button>`
        : '';
    list.innerHTML = `<section class="face-grid-group" data-group-key="${escapeHtml(group.key)}">
      <div class="face-grid-group-header"><h4>${escapeHtml(group.name || t(group.type === 'dismissed' ? 'face_grid_group_dismissed' : group.type === 'unnamed' ? 'face_grid_group_unnamed' : 'face_person_unknown'))}</h4><span class="face-grid-group-count">${escapeHtml(t('face_grid_group_count', { count: Number(group.faces_count) || 0 }))}</span>${groupAction}</div>
      <div class="face-grid-group-cards"></div>
    </section>`;
    const container = list.querySelector('.face-grid-group-cards');
    const window = requestedWindow || computeGridWindow(group, container, oldCardHeight, requestedScrollTop);
    gridGroupWindow = window;
    const topSpacer = document.createElement('div');
    topSpacer.className = 'face-grid-virtual-spacer';
    topSpacer.setAttribute('aria-hidden', 'true');
    topSpacer.style.height = window.startRow > 0
      ? `${window.startRow * window.rowHeight - window.rowGap}px`
      : '0px';
    container.appendChild(topSpacer);
    const windowFaces = [];
    const windowRows = [];
    const template = document.createElement('template');
    const markup = [];
    for (let index = window.start; index < window.end; index += 1) {
      const freshFace = gridPageFaceAt(index);
      const retainedFace = !freshFace && String(gridRetainedGroupKey) === String(group.key)
        && Number(gridRetainedGroupFaceCount) === Number(group.faces_count)
        ? gridRetainedFacesByIndex.get(index) : null;
      const face = freshFace || retainedFace || null;
      windowRows.push({ index, face, fresh: Boolean(freshFace) });
      if (face) {
        if (freshFace) windowFaces.push(freshFace);
        markup.push(faceGridCardMarkup(face, group.key, index));
      } else {
        const placeholderHeight = Math.max(1, window.rowHeight - window.rowGap);
        markup.push(`<div class="face-grid-card face-grid-card-placeholder" style="height:${placeholderHeight}px" aria-hidden="true"></div>`);
      }
    }
    template.innerHTML = markup.join('');
    const nodes = Array.from(template.content.children);
    const freshCards = new Map(nodes.filter(card => card.dataset.faceId).map(card => [card.dataset.faceId, card]));
    const fragment = document.createDocumentFragment();
    let nodeIndex = 0;
    for (const row of windowRows) {
      const templateNode = nodes[nodeIndex++];
      if (!row.face) {
        fragment.appendChild(templateNode);
        continue;
      }
      const face = row.face;
      const id = String(face.id);
      const card = existingCards.get(id) || gridRetainedCardsById.get(id) || freshCards.get(id) || templateNode;
      updateFaceGridCard(card, face, group.key, { stale: !row.fresh, index: row.index });
      gridRetainedCardsById.delete(id);
      fragment.appendChild(card);
    }
    container.appendChild(fragment);
    const bottomSpacer = document.createElement('div');
    bottomSpacer.className = 'face-grid-virtual-spacer';
    bottomSpacer.setAttribute('aria-hidden', 'true');
    const remainingRows = Math.max(0, window.totalRows - window.endRow);
    bottomSpacer.style.height = remainingRows > 0
      ? `${remainingRows * window.rowHeight - window.rowGap}px`
      : '0px';
    container.appendChild(bottomSpacer);
    list.scrollTop = requestedScrollTop;
    gridFaces = windowFaces;
    for (const face of windowFaces) {
      gridLoadedFaces.set(String(face.id), face);
    }
    if (group.type === 'dismissed') {
      const header = list.querySelector('.face-grid-group-header');
      const existingRestoreBtn = header?.querySelector('[data-face-group-restore="dismissed"]');
      const dismissedCount = windowFaces.filter(face => face.dismissed).length;
      if (header) {
        if (dismissedCount > 0) {
          const label = t('face_grid_restore_visible', { count: dismissedCount });
          if (existingRestoreBtn) {
            existingRestoreBtn.textContent = label;
            existingRestoreBtn.disabled = Boolean(gridIsLoading || gridActionBusy);
          } else {
            header.insertAdjacentHTML(
              'beforeend',
              `<button type="button" class="btn btn-secondary btn-sm" data-face-group-restore="dismissed" ${disabled}>${escapeHtml(label)}</button>`
            );
          }
        } else if (existingRestoreBtn) {
          existingRestoreBtn.remove();
        }
      }
    }
  }
  if (empty) {
    empty.textContent = gridGroups.length ? '' : t('face_grid_empty');
    empty.hidden = gridGroups.length > 0 || gridIsLoading;
  }
  if (pagination) pagination.hidden = gridGroups.length <= 1 || gridIsLoading;
  const pageStatus = byId('faceGridPageStatus');
  if (pageStatus) pageStatus.textContent = group
    ? t('face_review_page', { page: gridGroupIndex + 1, pages: gridGroups.length, count: Number(group.faces_count) || 0 })
    : '';
  const prev = byId('faceGridPrevBtn');
  const next = byId('faceGridNextBtn');
  if (prev) prev.disabled = gridGroupIndex <= 0 || gridIsLoading || gridActionBusy;
  if (next) next.disabled = gridGroupIndex + 1 >= gridGroups.length || gridIsLoading || gridActionBusy;
  const count = byId('faceGridCount');
  if (count) count.textContent = t('face_grid_loaded_count', { loaded: gridFaces.length, total: gridTotal });
  updateGridSelectionUi();
  if (group && schedulePages) scheduleGridVisiblePages();
}

function trimGridPageCache(requiredOffsets = []) {
  const required = new Set(requiredOffsets);
  while (gridPageCache.size > 4) {
    const removable = Array.from(gridPageCache.keys()).find(offset => !required.has(offset));
    if (removable === undefined) break;
    gridPageCache.delete(removable);
  }
}

async function requestGridGroupPage(offset, group, snapshot, requestToken, viewToken) {
  if (gridPageCache.has(offset)) {
    const cached = gridPageCache.get(offset);
    gridPageCache.delete(offset);
    gridPageCache.set(offset, cached);
    return cached;
  }
  const inFlight = gridPageInflight.get(offset);
  if (inFlight) return inFlight.promise;

  const controller = new AbortController();
  const promise = api.get('/api/faces/group', {
    key: group.key,
    snapshot,
    offset,
    limit: GRID_GROUP_PAGE_SIZE
  }, { signal: controller.signal }).then(result => {
    if (requestToken !== gridGroupRequestToken || viewToken !== gridViewToken || controller.signal.aborted
        || snapshot !== gridSnapshot || String(group.key) !== String(gridGroups[gridGroupIndex]?.key)
        || byId('faceGridModal')?.style.display !== 'flex') return null;
    if (String(result.snapshot ?? '') !== String(snapshot)) throw new Error(t('face_grid_snapshot_changed'));
    const items = Array.isArray(result.items) ? result.items : [];
    const total = Math.max(0, Number(result.total) || 0);
    const expectedLength = Math.max(0, Math.min(GRID_GROUP_PAGE_SIZE, total - offset));
    const summaryTotal = Math.max(0, Number(group.faces_count) || 0);
    if (Number(result.offset) !== offset || total !== summaryTotal || items.length !== expectedLength) {
      throw new Error(t('face_grid_incomplete_load', { loaded: offset + items.length, total }));
    }
    gridGroupTotal = total;
    gridFailedPageOffsets.delete(offset);
    gridPageCache.set(offset, items);
    for (let i = 0; i < items.length; i++) {
      const face = items[i];
      const id = String(face.id);
      const faceIndex = offset + i;
      gridFaceIndexById.set(id, faceIndex);
      gridFaceByIndex.set(faceIndex, face);
      gridLoadedFaces.set(id, face);
      if (gridSelection.has(id)) gridSelectedFaceById.set(id, face);
    }
    trimGridPageCache(gridPageOffsetsForRange(gridGroupWindow.start, gridGroupWindow.end));
    return items;
  }).catch(err => {
    if (requestToken === gridGroupRequestToken && viewToken === gridViewToken && !controller.signal.aborted
        && snapshot === gridSnapshot && String(group.key) === String(gridGroups[gridGroupIndex]?.key)
        && byId('faceGridModal')?.style.display === 'flex') {
      gridFailedPageOffsets.add(offset);
      const stateNode = byId('faceGridState');
      if (stateNode) stateNode.textContent = t('face_grid_load_error', { error: err.message });
      const retry = byId('faceGridRetryBtn');
      if (retry) retry.hidden = false;
    }
    return null;
  }).finally(() => {
    if (gridPageInflight.get(offset)?.promise === promise) gridPageInflight.delete(offset);
    gridGroupLoadingMore = gridPageInflight.size > 0;
  });
  gridPageInflight.set(offset, { controller, promise });
  return promise;
}

async function loadGridVisiblePages() {
  const group = gridGroups[gridGroupIndex];
  if (!group || !gridSnapshot) return;
  const requestToken = gridGroupRequestToken;
  const viewToken = gridViewToken;
  const snapshot = gridSnapshot;
  const offsets = gridPageOffsetsForRange(gridGroupWindow.start, gridGroupWindow.end);
  const required = new Set(offsets);
  for (const [offset, request] of gridPageInflight) {
    if (!required.has(offset)) {
      gridPageInflight.delete(offset);
      request.controller.abort();
    }
  }
  const missing = offsets.filter(offset => !gridPageCache.has(offset) && !gridFailedPageOffsets.has(offset));
  if (!missing.length) return offsets.every(offset => gridPageCache.has(offset));
  gridGroupLoadingMore = true;
  const results = await Promise.all(missing.map(offset => requestGridGroupPage(offset, group, snapshot, requestToken, viewToken)));
  if (requestToken === gridGroupRequestToken && viewToken === gridViewToken && snapshot === gridSnapshot) {
    gridGroupLoadingMore = gridPageInflight.size > 0;
    renderFaceGrid(false);
  }
  return requestToken === gridGroupRequestToken && offsets.every(offset => gridPageCache.has(offset))
    && results.every(result => result !== null);
}

function scheduleGridVisiblePages() {
  if (gridScrollFrame || gridIsLoading || !gridSnapshot) return;
  gridScrollFrame = requestAnimationFrame(() => {
    gridScrollFrame = 0;
    if (gridIsLoading || !gridSnapshot) return;
    const group = gridGroups[gridGroupIndex];
    const list = byId('faceGridList');
    const cards = list?.querySelector('.face-grid-group-cards');
    if (group && cards) {
      const height = cards.querySelector('.face-grid-card:not(.face-grid-card-placeholder)')?.getBoundingClientRect().height || 0;
      const next = computeGridWindow(group, cards, height);
      const changed = next.start !== gridGroupWindow.start || next.end !== gridGroupWindow.end
        || next.columns !== gridGroupWindow.columns || Math.abs(next.rowHeight - gridGroupWindow.rowHeight) > 1;
      if (changed) renderFaceGrid(false);
    }
    loadGridVisiblePages();
  });
}

function bindGridViewportEvents() {
  if (gridViewportEventsBound) return;
  const list = byId('faceGridList');
  if (!list) return;
  gridViewportEventsBound = true;
  list.addEventListener('scroll', scheduleGridVisiblePages, { passive: true });
  if ('ResizeObserver' in window) {
    gridViewportResizeObserver = new ResizeObserver(scheduleGridVisiblePages);
    gridViewportResizeObserver.observe(list);
  } else {
    window.addEventListener('resize', scheduleGridVisiblePages, { passive: true });
  }
}

function selectedGridFaces() {
  return Array.from(gridSelection, id => gridSelectedFaceById.get(String(id)))
    .filter(face => face && faceMatchesGridFilters(face));
}

function updateGridSelectionUi() {
  const selected = selectedGridFaces();
  const selectedCount = byId('faceGridSelectedCount');
  if (selectedCount) selectedCount.textContent = t('face_grid_selected_count', { count: selected.length });
  const actionScope = byId('faceGridActionScope');
  if (actionScope) actionScope.textContent = selected.length ? t('face_grid_action_scope', { count: selected.length }) : '';
  const filtered = filteredGridFaces();
  const allSelected = filtered.length > 0 && filtered.every(face => gridSelection.has(String(face.id)));
  const selectAll = byId('faceGridSelectAllBtn');
  if (selectAll) {
    selectAll.textContent = t(allSelected ? 'face_grid_deselect_all_loaded' : 'face_grid_select_all_loaded', { count: filtered.length });
    selectAll.disabled = !filtered.length || gridIsLoading || gridActionBusy;
  }
  const selectedIds = new Set(selected.map(face => String(face.id)));
  byId('faceGridList')?.querySelectorAll('.face-grid-card').forEach(card => {
    const active = selectedIds.has(card.dataset.faceId);
    card.classList.toggle('selected', active);
    const checkbox = card.querySelector('.face-grid-select');
    if (checkbox) {
      checkbox.checked = active;
      checkbox.disabled = gridIsLoading || gridActionBusy || card.classList.contains('face-grid-card-stale');
    }
  });
  byId('faceGridList')?.querySelectorAll('[data-face-group-accept], [data-face-group-restore]').forEach(button => {
    button.disabled = gridIsLoading || gridActionBusy;
  });
  const hasSelection = selected.length > 0;
  const suggestionTargets = selected.filter(face => !face.dismissed && face.person_tag_id == null && Number(face.suggestions?.[0]?.tag_id) > 0);
  const suggestionIds = suggestionTargets.map(face => Number(face.suggestions[0].tag_id));
  const commonSuggestion = suggestionTargets.length > 0 && suggestionIds.every(id => id === suggestionIds[0]);
  const hasIdentity = selected.some(face => face.person_tag_id != null);
  const hasRejectedSuggestion = suggestionTargets.length > 0;
  const hasDismissed = selected.some(face => face.dismissed);
  const setEnabled = (id, enabled) => {
    const button = byId(id);
    if (button) button.disabled = !enabled || gridIsLoading || gridActionBusy;
  };
  setEnabled('faceGridApplyNameBtn', hasSelection);
  setEnabled('faceGridDismissBtn', selected.some(face => !face.dismissed));
  setEnabled('faceGridAcceptBtn', commonSuggestion);
  setEnabled('faceGridClearBtn', hasIdentity);
  setEnabled('faceGridRejectBtn', hasRejectedSuggestion);
  setEnabled('faceGridRestoreBtn', hasDismissed);
  const panel = byId('faceGridSidePanel');
  if (panel) panel.setAttribute('aria-disabled', hasSelection ? 'false' : 'true');
  for (const button of byId('faceGridSidePanel')?.querySelectorAll('button') || []) {
    if (gridIsLoading || gridActionBusy) button.disabled = true;
  }
  const input = byId('faceGridNameInput');
  if (input) input.disabled = gridIsLoading || gridActionBusy;
  const personSelect = byId('faceGridPersonSelect');
  if (personSelect) personSelect.disabled = gridIsLoading || gridActionBusy;
  const confirmedPersonFilter = byId('faceGridConfirmedPersonFilter');
  if (confirmedPersonFilter) confirmedPersonFilter.disabled = gridIsLoading || gridActionBusy || confirmedPersonFilter.options.length <= 1;
  for (const id of ['faceGridShowNamed', 'faceGridShowUnnamed', 'faceGridIncludeDismissed']) {
    byId(id)?.toggleAttribute('disabled', gridIsLoading || gridActionBusy);
  }
  const prev = byId('faceGridPrevBtn');
  const next = byId('faceGridNextBtn');
  if (prev) prev.disabled = gridGroupIndex <= 0 || gridIsLoading || gridActionBusy;
  if (next) next.disabled = gridGroupIndex + 1 >= gridGroups.length || gridIsLoading || gridActionBusy;
}

function updateFaceGridLoading(loading) {
  gridIsLoading = loading;
  const stateNode = byId('faceGridState');
  if (loading && stateNode && !stateNode.textContent) stateNode.textContent = t('face_grid_loading');
  updateGridSelectionUi();
}

function currentGridQuery(jobId = gridJobId) {
  const query = {
    show_named: Boolean(byId('faceGridShowNamed')?.checked ?? false),
    show_unnamed: Boolean(byId('faceGridShowUnnamed')?.checked ?? true),
    include_dismissed: Boolean(byId('faceGridIncludeDismissed')?.checked ?? false)
  };
  const personTagId = byId('faceGridConfirmedPersonFilter')?.value || '';
  if (personTagId) query.person_tag_id = Number(personTagId);
  if (jobId !== null && jobId !== undefined && jobId !== '') query.job_id = jobId;
  return query;
}

function clearGridGroupWindow() {
  if (gridScrollFrame) {
    cancelAnimationFrame(gridScrollFrame);
    gridScrollFrame = 0;
  }
  gridGroupRequestToken += 1;
  for (const request of gridPageInflight.values()) request.controller.abort();
  gridPageInflight.clear();
  gridPageCache.clear();
  gridFaceIndexById.clear();
  gridFaceByIndex.clear();
  gridFailedPageOffsets.clear();
  gridGroupLoadingMore = false;
  gridGroupTotal = 0;
  gridGroupWindow = { start: 0, end: 0, columns: 1, rowHeight: 240 };
  gridFaces = [];
  gridLoadedFaces.clear();
  gridRangeAnchor = null;
  gridRangeAnchorIndex = null;
}

function pruneGridSelectionToGroups(groups) {
  const groupKeys = new Set((groups || []).map(group => String(group.key)));
  for (const [id, face] of gridSelectedFaceById) {
    if (!faceMatchesGridFilters(face) || !groupKeys.has(faceGridGroupInfo(face).key)) {
      gridSelection.delete(id);
      gridSelectedFaceById.delete(id);
    }
  }
}

async function loadFaceGroups({ jobId = gridJobId, preserveSelection = false, preserveGroupKey = null, preserveGroupIndex = false, removedFaceIds = null } = {}) {
  const query = currentGridQuery(jobId);
  const querySignature = JSON.stringify(query);
  gridLoadController?.abort();
  const controller = new AbortController();
  gridLoadController = controller;
  const token = ++gridLoadToken;
  const previousGroupKey = preserveGroupKey || gridGroups[gridGroupIndex]?.key || null;
  const previousGroupIndex = preserveGroupIndex ? gridGroupIndex : 0;
  const previousScrollTop = byId('faceGridList')?.scrollTop || 0;
  const previousGroup = gridGroups[gridGroupIndex] || null;

  const list = byId('faceGridList');
  let scrollAnchorState = null;
  if (previousGroup && list) {
    const existingCardsContainer = list.querySelector('.face-grid-group-cards');
    if (existingCardsContainer) {
      const listRect = list.getBoundingClientRect();
      const cardsRect = existingCardsContainer.getBoundingClientRect();
      const cardsTop = cardsRect.top - listRect.top + previousScrollTop;
      const style = getComputedStyle(existingCardsContainer);
      const tracks = style.gridTemplateColumns.split(/\s+/).filter(Boolean);
      const columns = Math.max(1, tracks.length);
      const firstTrackWidth = Number.parseFloat(tracks[0]) || Math.max(112, existingCardsContainer.clientWidth / columns);
      const measuredCard = existingCardsContainer.querySelector('.face-grid-card:not(.face-grid-card-placeholder)');
      const rowGap = Number.parseFloat(style.rowGap) || 0;
      const layoutKey = `${columns}:${Math.round(firstTrackWidth)}`;
      const measuredHeight = measuredCard?.getBoundingClientRect().height || 0;
      if (measuredHeight > 0) gridCardHeightByLayout.set(layoutKey, measuredHeight);
      const cardHeight = measuredHeight || gridCardHeightByLayout.get(layoutKey) || firstTrackWidth + 76;
      const rowHeight = Math.max(1, cardHeight + rowGap);
      const scrollInCards = Math.max(0, previousScrollTop - cardsTop);
      const firstVisibleRow = Math.floor(scrollInCards / rowHeight);
      const rowOffset = scrollInCards - firstVisibleRow * rowHeight;
      const firstVisibleIndex = firstVisibleRow * columns;
      const totalBefore = Number(previousGroup.faces_count) || 0;

      const removedIndices = [];
      if (removedFaceIds && removedFaceIds.size) {
        for (const id of removedFaceIds) {
          const idx = gridFaceIndexById.get(String(id));
          if (idx !== undefined && idx >= 0) {
            removedIndices.push(idx);
          }
        }
        removedIndices.sort((a, b) => a - b);
      }

      scrollAnchorState = {
        cardsTop,
        columns,
        rowHeight,
        firstVisibleRow,
        firstVisibleIndex,
        rowOffset,
        totalBefore,
        removedIndices
      };
    }
  }

  if (preserveSelection && previousGroup && gridLastQuerySignature === querySignature) {
    const retained = new Map();
    for (let index = gridGroupWindow.start; index < gridGroupWindow.end; index += 1) {
      const face = gridPageFaceAt(index);
      if (face) retained.set(index, face);
    }
    gridRetainedFacesByIndex = retained;
    gridRetainedGroupKey = String(previousGroup.key);
    gridRetainedGroupFaceCount = Number(previousGroup.faces_count) || 0;
  } else {
    gridRetainedFacesByIndex.clear();
    gridRetainedGroupKey = '';
    gridRetainedGroupFaceCount = 0;
  }
  const retainedCards = new Map(gridRetainedCardsById);
  for (const card of byId('faceGridList')?.querySelectorAll('.face-grid-card[data-face-id]') || []) {
    retainedCards.set(String(card.dataset.faceId), card);
  }
  while (retainedCards.size > GRID_GROUP_DOM_LIMIT) retainedCards.delete(retainedCards.keys().next().value);
  gridRetainedCardsById = retainedCards;
  gridSnapshot = '';
  clearGridGroupWindow();
  updateFaceGridLoading(true);
  if (!preserveSelection) {
    gridGroups = [];
    gridTotal = 0;
    gridSelection.clear();
    gridSelectedFaceById.clear();
  } else {
    updateGridSelectionUi();
  }
  const stateNode = byId('faceGridState');
  if (stateNode) stateNode.textContent = t('face_grid_loading');
  const retry = byId('faceGridRetryBtn');
  if (retry) retry.hidden = true;
  const actionError = byId('faceGridActionError');
  if (actionError) { actionError.textContent = ''; actionError.hidden = true; }
  const empty = byId('faceGridEmpty');
  if (empty) empty.hidden = true;
  try {
    const result = await api.get('/api/faces/groups', query, { signal: controller.signal });
    if (token !== gridLoadToken || controller.signal.aborted || byId('faceGridModal')?.style.display !== 'flex') return false;
    const groups = Array.isArray(result.groups) ? result.groups : [];
    const snapshot = String(result.snapshot || '');
    if (!snapshot && groups.length) throw new Error(t('face_grid_snapshot_changed'));
    if (preserveSelection && gridPendingFaceIds.size) {
      const pendingIds = Array.from(gridPendingFaceIds);
      const pendingFaces = await lookupGridFaces(pendingIds, gridViewToken, controller.signal);
      if (token !== gridLoadToken || controller.signal.aborted) return false;
      for (const [id, face] of pendingFaces) {
        if (faceMatchesGridFilters(face)) {
          gridSelectedFaceById.set(id, face);
        } else {
          gridSelection.delete(id);
          gridSelectedFaceById.delete(id);
        }
      }
      for (const id of pendingIds) {
        if (!pendingFaces.has(id)) {
          gridSelection.delete(id);
          gridSelectedFaceById.delete(id);
        }
        gridPendingFaceIds.delete(id);
      }
    }
    gridSnapshot = snapshot;
    gridGroups = groups;
    gridTotal = Math.max(0, Number(result.total) || 0);
    gridLastQuerySignature = querySignature;
    if (preserveSelection) pruneGridSelectionToGroups(groups);
    const preservedIndex = previousGroupKey ? groups.findIndex(group => String(group.key) === String(previousGroupKey)) : -1;
    gridGroupIndex = preservedIndex >= 0 ? preservedIndex : Math.min(previousGroupIndex, Math.max(0, groups.length - 1));
    const nextGroup = groups[gridGroupIndex];
    if (!nextGroup || String(nextGroup.key) !== gridRetainedGroupKey
        || Number(nextGroup.faces_count) !== gridRetainedGroupFaceCount) {
      gridRetainedFacesByIndex.clear();
      gridRetainedGroupKey = '';
      gridRetainedGroupFaceCount = 0;
    }
    let targetScrollTop = preservedIndex >= 0 ? previousScrollTop : 0;
    if (preservedIndex >= 0 && nextGroup && scrollAnchorState && list) {
      const nextFacesCount = Number(nextGroup.faces_count) || 0;
      const nextTotalRows = Math.ceil(nextFacesCount / scrollAnchorState.columns);
      const maxScrollTop = Math.max(0, scrollAnchorState.cardsTop + nextTotalRows * scrollAnchorState.rowHeight - list.clientHeight);

      if (nextFacesCount < scrollAnchorState.totalBefore) {
        if (previousScrollTop > scrollAnchorState.cardsTop && scrollAnchorState.removedIndices.length > 0) {
          const removedSet = new Set(scrollAnchorState.removedIndices);
          let anchorIndex = scrollAnchorState.firstVisibleIndex;
          while (anchorIndex < scrollAnchorState.totalBefore && removedSet.has(anchorIndex)) {
            anchorIndex++;
          }
          if (anchorIndex < scrollAnchorState.totalBefore) {
            const removedBeforeAnchor = scrollAnchorState.removedIndices.filter(idx => idx < anchorIndex).length;
            const newAnchorIndex = anchorIndex - removedBeforeAnchor;
            const newAnchorRow = Math.floor(newAnchorIndex / scrollAnchorState.columns);
            targetScrollTop = scrollAnchorState.cardsTop + newAnchorRow * scrollAnchorState.rowHeight + scrollAnchorState.rowOffset;
          } else {
            targetScrollTop = maxScrollTop;
          }
        } else {
          targetScrollTop = Math.min(previousScrollTop, maxScrollTop);
        }
        targetScrollTop = Math.max(0, Math.min(targetScrollTop, maxScrollTop));
      } else {
        targetScrollTop = Math.min(previousScrollTop, maxScrollTop);
      }
    }
    // Keep a newer user scroll when the group survives a slow summary request.
    if (list && (preservedIndex < 0 || list.scrollTop === previousScrollTop)) list.scrollTop = targetScrollTop;
    if (groups.length) {
      clearGridGroupWindow();
      renderFaceGrid(false);
      const loaded = await loadGridVisiblePages();
      if (token !== gridLoadToken || controller.signal.aborted) return false;
      const currentGroup = groups[gridGroupIndex];
      gridGroupTotal = Math.max(0, Number(currentGroup.faces_count) || 0);
      if (!loaded) return false;
      gridRetainedFacesByIndex.clear();
      gridRetainedCardsById.clear();
      gridRetainedGroupKey = '';
      gridRetainedGroupFaceCount = 0;
    } else {
      clearGridGroupWindow();
      gridFaces = [];
      gridLoadedFaces.clear();
      renderFaceGrid(false);
      gridRetainedFacesByIndex.clear();
      gridRetainedCardsById.clear();
    }
    if (stateNode && stateNode.textContent === t('face_grid_loading')) stateNode.textContent = '';
    if (retry && !gridFailedPageOffsets.size) retry.hidden = true;
    return true;
  } catch (err) {
    if (token !== gridLoadToken || controller.signal.aborted) return false;
    if (stateNode) stateNode.textContent = t('face_grid_load_error', { error: err.message });
    if (retry) retry.hidden = false;
    if (empty) empty.hidden = true;
    return false;
  } finally {
    if (gridLoadController === controller) gridLoadController = null;
    if (token === gridLoadToken) {
      updateFaceGridLoading(false);
      renderFaceGrid();
    }
  }
}

function openFaceGrid({ jobId = null, includeDismissed = false, showNamed = false, showUnnamed = true, title = null } = {}) {
  if (isScanRunning()) {
    openScanBusyModal();
    return;
  }
  const modal = byId('faceGridModal');
  if (!modal) return;
  if (modal.style.display !== 'flex') gridModalReturnFocus = document.activeElement;
  gridViewToken += 1;
  gridJobId = jobId;
  gridSelection.clear();
  gridSelectedFaceById.clear();
  gridPendingFaceIds.clear();
  gridRangeAnchor = null;
  gridRangeAnchorIndex = null;
  gridGroupIndex = 0;
  gridGroups = [];
  gridSnapshot = '';
  gridTotal = 0;
  gridLastQuerySignature = '';
  gridRetainedFacesByIndex.clear();
  gridRetainedCardsById.clear();
  gridRetainedGroupKey = '';
  gridRetainedGroupFaceCount = 0;
  const showNamedToggle = byId('faceGridShowNamed');
  if (showNamedToggle) showNamedToggle.checked = showNamed;
  const showUnnamedToggle = byId('faceGridShowUnnamed');
  if (showUnnamedToggle) showUnnamedToggle.checked = showUnnamed;
  const includeDismissedToggle = byId('faceGridIncludeDismissed');
  if (includeDismissedToggle) includeDismissedToggle.checked = includeDismissed;
  const confirmedPersonFilter = byId('faceGridConfirmedPersonFilter');
  if (confirmedPersonFilter) confirmedPersonFilter.value = '';
  byId('faceGridNameInput').value = '';
  byId('faceGridPersonSelect').value = '';
  const subtitle = byId('faceGridSubtitle');
  if (subtitle) subtitle.textContent = title || (jobId ? t('face_grid_job_scope', { job: jobId }) : t('face_grid_catalog_scope'));
  modal.style.display = 'flex';
  renderGridJobIssue(jobId);
  byId('faceGridCloseBtn')?.focus();
  updateAnalyzeAvailability();
  populateFaceGridPeople();
  populateFaceGridConfirmedPeople();
  bindGridViewportEvents();
  loadFaceGroups({ jobId, preserveSelection: false });
}

function closeFaceGrid(restoreFocus = true) {
  const modal = byId('faceGridModal');
  if (modal) modal.style.display = 'none';
  if (gridJobId) {
    dismissJob(gridJobId);
  }
  gridLoadController?.abort();
  gridLoadController = null;
  gridLoadToken += 1;
  clearGridGroupWindow();
  gridPendingFaceIds.clear();
  gridRetainedFacesByIndex.clear();
  gridRetainedCardsById.clear();
  gridViewToken += 1;
  gridIsLoading = false;
  if (restoreFocus && gridModalReturnFocus && typeof gridModalReturnFocus.focus === 'function' && document.contains(gridModalReturnFocus)) {
    gridModalReturnFocus.focus();
  }
  gridModalReturnFocus = null;
}

function populateFaceGridPeople() {
  const select = byId('faceGridPersonSelect');
  if (!select) return;
  const selected = select.value;
  select.innerHTML = peopleOptions();
  if (Array.from(select.options).some(option => option.value === selected)) select.value = selected;
}

function populateFaceGridConfirmedPeople() {
  const select = byId('faceGridConfirmedPersonFilter');
  if (!select) return;
  const selected = select.value;
  const options = peopleTags().map(tag => ({ id: String(Number(tag.id)), name: tag.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  select.innerHTML = `<option value="">${escapeHtml(t('face_grid_all_confirmed_people'))}</option>`
    + options.map(person => `<option value="${escapeHtml(person.id)}">${escapeHtml(person.name)}</option>`).join('');
  if (options.some(person => person.id === selected)) select.value = selected;
}

function renderGridJobIssue(jobId) {
  const issue = byId('faceGridJobIssue');
  const message = byId('faceGridJobIssueText');
  const retry = byId('faceGridJobRetryBtn');
  const matchesJob = currentJob && jobId !== null && String(currentJob.id) === String(jobId);
  const visible = Boolean(matchesJob && faceJobNeedsRetry(currentJob));
  if (issue) issue.hidden = !visible;
  if (message) {
    message.textContent = visible
      ? t('face_job_finished_with_failures', {
        failed: Number(currentJob.failed) || 0,
        remaining: Number(currentJob.remaining) || 0
      })
      : '';
  }
  if (retry) retry.hidden = !visible;
}

function openFailedJobFromGrid() {
  if (!currentJob || !faceJobNeedsRetry(currentJob)) return;
  clearDismissedJob(currentJob.id);
  const returnFocus = gridModalReturnFocus;
  closeFaceGrid(false);
  openJobModal();
  if (returnFocus) scanModalReturnFocus = returnFocus;
}

let scanBusyModalReturnFocus = null;

function openScanBusyModal() {
  const modal = byId('faceScanBusyModal');
  if (!modal) return;
  scanBusyModalReturnFocus = document.activeElement;
  modal.style.display = 'flex';
  byId('faceScanBusyOkBtn')?.focus();
}

function closeScanBusyModal() {
  const modal = byId('faceScanBusyModal');
  if (modal) modal.style.display = 'none';
  if (scanBusyModalReturnFocus && typeof scanBusyModalReturnFocus.focus === 'function' && document.contains(scanBusyModalReturnFocus)) {
    scanBusyModalReturnFocus.focus();
  }
  scanBusyModalReturnFocus = null;
}

async function openFaceGridFromScanDialog() {
  if (isScanRunning()) {
    openScanBusyModal();
    return;
  }
  const returnFocus = scanModalReturnFocus;
  closeJobModal(false, false);
  openFaceGrid({ jobId: null, includeDismissed: false });
  if (returnFocus && byId('faceGridModal')) gridModalReturnFocus = returnFocus;
}

async function openPeopleFaceReview() {
  if (isScanRunning()) {
    openScanBusyModal();
    return;
  }
  openFaceGrid({ jobId: null, includeDismissed: false });
}

async function updatePeopleReviewCount() {
  const count = byId('faceReviewCount');
  if (!count) return;
  try {
    const result = await api.get('/api/faces/review', { offset: 0, limit: 1 });
    count.textContent = String(Math.max(0, Number(result.total) || 0));
  } catch (_) {
    count.textContent = '0';
  }
}

function handleGridSelectionClick(event) {
  if (gridIsLoading || gridActionBusy) return;
  const card = event.target.closest('.face-grid-card');
  if (!card) return;
  const id = card.dataset.faceId;
  const shiftKey = Boolean(event.shiftKey || (gridLastClicked?.id === id && gridLastClicked.shiftKey));
  gridLastClicked = { id, shiftKey };
}

async function handleGridSelectionChange(event) {
  if (gridIsLoading || gridActionBusy) return;
  const checkbox = event.target.closest('.face-grid-select');
  if (!checkbox) return;
  const isChecked = Boolean(checkbox.checked);
  const card = checkbox.closest('.face-grid-card');
  const id = String(checkbox.value);
  const face = gridLoadedFaces.get(id) || (gridFaceIndexById.has(id) ? gridPageFaceAt(gridFaceIndexById.get(id)) : null);

  const targetIndex = card?.dataset.faceIndex !== undefined && card.dataset.faceIndex !== ''
    ? Number(card.dataset.faceIndex)
    : (gridFaceIndexById.has(id) ? gridFaceIndexById.get(id) : -1);

  const anchorIndex = gridRangeAnchorIndex !== null && gridRangeAnchorIndex !== undefined && gridRangeAnchorIndex >= 0
    ? gridRangeAnchorIndex
    : (gridRangeAnchor !== null && gridFaceIndexById.has(String(gridRangeAnchor)) ? gridFaceIndexById.get(String(gridRangeAnchor)) : -1);

  const isShift = Boolean(gridLastClicked?.id === id && gridLastClicked.shiftKey);
  const lastClickedWasShift = Boolean(gridLastClicked?.shiftKey);
  gridLastClicked = null;

  if (isShift && anchorIndex >= 0 && targetIndex >= 0) {
    const low = Math.min(anchorIndex, targetIndex);
    const high = Math.max(anchorIndex, targetIndex);
    const group = gridGroups[gridGroupIndex];
    if (group && gridSnapshot) {
      const requiredOffsets = gridPageOffsetsForRange(low, high + 1);
      const missingOffsets = requiredOffsets.filter(offset => {
        if (gridPageCache.has(offset)) return false;
        const pageCount = Math.min(GRID_GROUP_PAGE_SIZE, (Number(group.faces_count) || 0) - offset);
        for (let i = 0; i < pageCount; i++) {
          if (!gridFaceByIndex.has(offset + i)) return true;
        }
        return false;
      });
      if (missingOffsets.length > 0) {
        const viewToken = gridViewToken;
        const requestToken = gridGroupRequestToken;
        const snapshot = gridSnapshot;
        await Promise.all(missingOffsets.map(offset => requestGridGroupPage(offset, group, snapshot, requestToken, viewToken)));
        if (viewToken !== gridViewToken || requestToken !== gridGroupRequestToken || snapshot !== gridSnapshot
            || byId('faceGridModal')?.style.display !== 'flex') return;
      }
    }
    for (let index = low; index <= high; index++) {
      const rangeFace = gridPageFaceAt(index);
      if (!rangeFace || !faceMatchesGridFilters(rangeFace)) continue;
      const rangeId = String(rangeFace.id);
      if (isChecked) {
        gridSelection.add(rangeId);
        gridSelectedFaceById.set(rangeId, rangeFace);
      } else {
        gridSelection.delete(rangeId);
        gridSelectedFaceById.delete(rangeId);
      }
    }
  } else if (isChecked && face) {
    gridSelection.add(id);
    gridSelectedFaceById.set(id, face);
  } else {
    gridSelection.delete(id);
    gridSelectedFaceById.delete(id);
  }

  if ((!lastClickedWasShift || gridRangeAnchor === null) && targetIndex >= 0) {
    gridRangeAnchor = id;
    gridRangeAnchorIndex = targetIndex;
  }
  updateGridSelectionUi();
}

async function refreshAfterFaceChanges(updatedFaces, { refreshCurrentInspector = false, refreshLoupe = false } = {}) {
  const affectedIds = new Set((updatedFaces || []).map(face => Number(face.media_id)).filter(id => id > 0));
  try {
    await loadMetadata();
    // Re-run the active server-side media query so changed People tags, counts,
    // sorting and pagination are reflected in the current view. loadMedia
    // reconciles selection against the refreshed result without restoring a
    // stale selection snapshot or overwriting changes made while awaiting.
    await loadMedia();
  } catch (_) {
    // Metadata/media refresh is best-effort; keep face review available if it fails.
  } finally {
    await refreshFaceViews(affectedIds, { refreshCurrentInspector, refreshLoupe });
  }
}

async function refreshFaceViews(affectedIds, { refreshCurrentInspector = false, refreshLoupe = false } = {}) {
  await updatePeopleReviewCount();
  populateFaceGridPeople();
  populateFaceGridConfirmedPeople();
  if (currentInspectorMediaId && (refreshCurrentInspector || affectedIds.has(currentInspectorMediaId))) {
    await refreshInspectorFaces(currentInspectorMediaId, { force: true });
  }
  if (refreshLoupe && state.loupeIndex >= 0) {
    await refreshLoupeFaces(state.mediaItems[state.loupeIndex]?.id);
  }
}

export async function refreshBulkFaceViews(mediaIds) {
  if (!mediaIds.length) return;
  await refreshFaceViews(new Set(mediaIds), { refreshLoupe: true });
  await refreshOpenFaceGrid();
}

async function refreshOpenFaceGrid() {
  const modal = byId('faceGridModal');
  if (modal?.style.display !== 'flex') return;
  return loadFaceGroups({ preserveSelection: true, preserveGroupIndex: true });
}

async function applyFaceBatch(action, faces, fields = {}) {
  const targetFaces = Array.from(new Map((faces || []).map(face => [String(face.id), face])).values());
  if (!targetFaces.length || gridActionBusy) return;
  const actionViewToken = gridViewToken;
  const actionJobId = gridJobId;
  const actionGroupKey = gridGroups[gridGroupIndex]?.key || null;
  const actionGroupIndex = gridGroupIndex;
  gridActionBusy = true;
  updateGridSelectionUi();
  const stateNode = byId('faceGridState');
  if (stateNode) stateNode.textContent = t('face_grid_applying', { count: targetFaces.length });
  const successFaces = [];
  const failures = [];
  try {
    for (let offset = 0; offset < targetFaces.length; offset += FACE_BATCH_SIZE) {
      const chunk = targetFaces.slice(offset, offset + FACE_BATCH_SIZE);
      const body = {
        action,
        faces: chunk.map(face => {
          const item = { id: Number(face.id), revision: Number(face.revision) };
          if (face.tag_id != null) item.tag_id = Number(face.tag_id);
          return item;
        }),
        ...fields
      };
      try {
        const result = await api.post('/api/faces/batch', body);
        successFaces.push(...(Array.isArray(result.updated) ? result.updated : []));
        failures.push(...(Array.isArray(result.failed) ? result.failed : []));
      } catch (err) {
        failures.push(...chunk.map(face => ({ id: Number(face.id), error: err.message })));
      }
    }
    const refreshPromise = successFaces.length ? refreshAfterFaceChanges(successFaces) : Promise.resolve();
    let gridRefreshPromise = Promise.resolve(false);
    if (actionViewToken === gridViewToken && byId('faceGridModal')?.style.display === 'flex') {
      for (const face of successFaces) gridSelection.delete(String(face.id));
      for (const failure of failures) gridSelection.add(String(failure.id));
      // A changed exemplar can also change suggestions on skipped selections.
      // Resolve all remaining IDs against the new catalog before allowing retry.
      gridPendingFaceIds = new Set(gridSelection);
      gridSelectedFaceById.clear();
      gridGroupIndex = actionGroupIndex;
      const removedFaceIds = new Set(successFaces
        .filter(face => !faceMatchesGridFilters(face) || faceGridGroupInfo(face).key !== actionGroupKey)
        .map(face => String(face.id)));
      gridRefreshPromise = loadFaceGroups({ jobId: actionJobId, preserveSelection: true, preserveGroupKey: actionGroupKey, preserveGroupIndex: true, removedFaceIds });
    } else {
      gridRefreshPromise = refreshOpenFaceGrid();
    }
    const [, gridLoaded] = await Promise.all([refreshPromise, gridRefreshPromise]);
    populateFaceGridPeople();
    populateFaceGridConfirmedPeople();
    if (actionViewToken === gridViewToken && byId('faceGridModal')?.style.display === 'flex' &&
        (gridLoaded || failures.length)) {
      showGridActionResult(successFaces.length, failures);
    }
    return { successCount: successFaces.length, failures };
  } finally {
    if (stateNode && stateNode.textContent === t('face_grid_applying', { count: targetFaces.length })) stateNode.textContent = '';
    gridActionBusy = false;
    updateGridSelectionUi();
  }
}

function showGridActionResult(successCount, failures) {
  const error = byId('faceGridActionError');
  if (!error) return;
  if (failures.length) {
    const firstError = failures.find(item => item.error)?.error || '';
    error.textContent = t('face_grid_partial_error', { succeeded: successCount, failed: failures.length, error: firstError });
    error.hidden = false;
  } else {
    error.textContent = '';
    error.hidden = true;
    const state = byId('faceGridState');
    if (state) state.textContent = t('face_grid_action_success', { count: successCount });
  }
}

async function rejectSelectedSuggestions(faces) {
  const targetFaces = faces.filter(face => !face.dismissed && face.person_tag_id == null && Number(face.suggestions?.[0]?.tag_id) > 0);
  if (!targetFaces.length || gridActionBusy) return;
  const facesWithTag = targetFaces.map(face => ({
    ...face,
    tag_id: Number(face.suggestions[0].tag_id)
  }));
  return applyFaceBatch('reject', facesWithTag);
}

function readIdentityFields(select, input) {
  const tagId = select?.value || '';
  const name = input?.value.trim() || '';
  if (!tagId && !name) {
    showToast(t('face_name_required'), 'error');
    input?.focus();
    return null;
  }
  if (utf8ByteLength(name) > 100) {
    showToast(t('face_name_too_long'), 'error');
    input?.focus();
    return null;
  }
  return name ? { name } : { tag_id: Number(tagId) };
}

async function applySelectedIdentity() {
  const selected = selectedGridFaces();
  if (!selected.length) return;
  const fields = readIdentityFields(byId('faceGridPersonSelect'), byId('faceGridNameInput'));
  if (!fields) return;
  const viewToken = gridViewToken;
  const result = await applyFaceBatch('identity', selected, fields);
  if (viewToken === gridViewToken && result?.failures.length === 0) {
    byId('faceGridNameInput').value = '';
    byId('faceGridPersonSelect').value = '';
  }
}

function applySelectedSuggestion() {
  const selected = selectedGridFaces();
  const eligible = selected.filter(face => !face.dismissed && face.person_tag_id == null && Number(face.suggestions?.[0]?.tag_id) > 0);
  const tagId = Number(eligible[0]?.suggestions?.[0]?.tag_id);
  if (!eligible.length || !tagId || eligible.some(face => Number(face.suggestions?.[0]?.tag_id) !== tagId)) return;
  applyFaceBatch('accept', eligible, { tag_id: tagId });
}

function toggleAllLoadedFaces() {
  const filtered = filteredGridFaces();
  if (!filtered.length || gridActionBusy || gridIsLoading) return;
  const allSelected = filtered.every(face => gridSelection.has(String(face.id)));
  for (const face of filtered) {
    const id = String(face.id);
    if (allSelected) {
      gridSelection.delete(id);
      gridSelectedFaceById.delete(id);
    } else {
      gridSelection.add(id);
      gridSelectedFaceById.set(id, face);
    }
  }
  updateGridSelectionUi();
}

async function lookupGridFaces(faceIds, actionViewToken, signal) {
  const details = new Map();
  const chunks = [];
  for (let offset = 0; offset < faceIds.length; offset += 200) chunks.push(faceIds.slice(offset, offset + 200));
  let cursor = 0;
  const workers = Array.from({ length: Math.min(4, chunks.length) }, async () => {
    while (cursor < chunks.length && actionViewToken === gridViewToken && !signal?.aborted) {
      const ids = chunks[cursor++];
      const result = await api.get('/api/faces/lookup', { ids: ids.join(',') }, { signal });
      for (const face of result.items) {
        const id = String(face.id);
        if (ids.includes(id)) details.set(id, face);
      }
    }
  });
  await Promise.all(workers);
  return details;
}

async function acceptSuggestionGroup(groupKey) {
  const group = gridGroups.find(candidate => String(candidate.key) === String(groupKey));
  if (!group || group.type !== 'person' || Number(group.suggestion_faces_count) <= 0 || gridActionBusy) return;
  const actionViewToken = gridViewToken;
  const actionSnapshot = gridSnapshot;
  const actionJobId = gridJobId;
  const actionIndex = gridGroupIndex;
  gridActionBusy = true;
  updateGridSelectionUi();
  const stateNode = byId('faceGridState');
  const applyingMessage = t('face_grid_applying', { count: Number(group.suggestion_faces_count) || 0 });
  if (stateNode) stateNode.textContent = applyingMessage;
  try {
    const result = await api.post('/api/faces/groups/accept', { snapshot: actionSnapshot, key: group.key });
    const updatedCount = Math.max(0, Number(result.updated_count) || 0);
    if (actionViewToken !== gridViewToken || byId('faceGridModal')?.style.display !== 'flex') {
      if (updatedCount) await Promise.all([
        refreshAfterFaceChanges([], { refreshCurrentInspector: true, refreshLoupe: true }),
        refreshOpenFaceGrid()
      ]);
      return;
    }
    const failures = Array.isArray(result.failed) ? result.failed : [];
    gridSelection = new Set(failures.map(item => String(item.id)));
    gridSelectedFaceById = new Map(failures.filter(item => item.face).map(item => [String(item.id), item.face]));
    gridPendingFaceIds = new Set(failures.filter(item => !item.face).map(item => String(item.id)));
    gridGroupIndex = actionIndex;
    const refreshPromise = updatedCount
      ? refreshAfterFaceChanges([], { refreshCurrentInspector: true, refreshLoupe: true })
      : Promise.resolve();
    const gridRefreshPromise = loadFaceGroups({
      jobId: actionJobId,
      preserveSelection: true,
      preserveGroupKey: group.key,
      preserveGroupIndex: true
    });
    await Promise.all([refreshPromise, gridRefreshPromise]);
    if (actionViewToken === gridViewToken && byId('faceGridModal')?.style.display === 'flex') {
      updateGridSelectionUi();
      showGridActionResult(updatedCount, failures);
    }
  } catch (err) {
    if (actionViewToken === gridViewToken && byId('faceGridModal')?.style.display === 'flex') {
      showToast(t('face_grid_load_error', { error: err.message }), 'error');
      const state = byId('faceGridState');
      if (state) state.textContent = t('face_grid_snapshot_changed');
      byId('faceGridRetryBtn')?.removeAttribute('hidden');
      await loadFaceGroups({ jobId: actionJobId, preserveSelection: true, preserveGroupKey: group.key, preserveGroupIndex: true });
    }
  } finally {
    if (stateNode && stateNode.textContent === applyingMessage) {
      stateNode.textContent = '';
    }
    gridActionBusy = false;
    updateGridSelectionUi();
  }
}

function restoreDismissedGroup(groupKey) {
  if (groupKey !== 'dismissed') return;
  const faces = gridFaces.filter(face => face.dismissed);
  applyFaceBatch('dismiss', faces, { dismissed: false });
}

function clearSelectedIdentity() {
  applyFaceBatch('identity', selectedGridFaces().filter(face => face.person_tag_id != null), { tag_id: null });
}

function dismissSelected(dismissed) {
  const selected = selectedGridFaces().filter(face => Boolean(face.dismissed) !== dismissed);
  applyFaceBatch('dismiss', selected, { dismissed });
}

async function updateGridPage(delta) {
  const nextIndex = Math.max(0, Math.min(gridGroups.length - 1, gridGroupIndex + delta));
  if (nextIndex === gridGroupIndex || !gridGroups.length || gridIsLoading || gridActionBusy) return;
  gridGroupIndex = nextIndex;
  clearGridGroupWindow();
  gridRangeAnchor = null;
  gridRangeAnchorIndex = null;
  const list = byId('faceGridList');
  if (list) list.scrollTop = 0;
  const viewToken = gridViewToken;
  const requestToken = gridGroupRequestToken;
  updateFaceGridLoading(true);
  const stateNode = byId('faceGridState');
  if (stateNode) stateNode.textContent = t('face_grid_loading');
  renderFaceGrid(false);
  try {
    const loaded = await loadGridVisiblePages();
    if (loaded && stateNode && stateNode.textContent === t('face_grid_loading')) stateNode.textContent = '';
  } finally {
    if (viewToken === gridViewToken && requestToken === gridGroupRequestToken) {
      updateFaceGridLoading(false);
      renderFaceGrid();
    }
  }
}

async function handleCompletedJob(job) {
  const jobId = String(job.id);
  if (lastAutoOpenedJobId === jobId) return;
  lastAutoOpenedJobId = jobId;
  currentJob = job;
  if (faceJobNeedsRetry(job)) {
    showToast(t('face_job_finished_with_failures', {
      failed: Number(job.failed) || 0,
      remaining: Number(job.remaining) || 0
    }), 'error');
  } else {
    showToast(t('face_job_finished'), 'success');
    clearSavedJobRequest(job.id);
  }
  closeScanBusyModal();
  const isDialogVisible = byId('faceJobModal')?.style.display === 'flex';
  if (!isDialogVisible && isJobDismissed(job.id)) {
    return;
  }
  const returnFocus = scanModalReturnFocus;
  closeJobModal(false, false);
  openFaceGrid({ jobId: job.id, includeDismissed: false });
  renderGridJobIssue(job.id);
  if (returnFocus && byId('faceGridModal')) gridModalReturnFocus = returnFocus;
}

function trapModalFocus(event, modal, close) {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    close();
    return;
  }
  if (event.key !== 'Tab') return;
  const focusable = Array.from(modal.querySelectorAll('button:not([hidden]):not(:disabled), input:not([hidden]):not(:disabled), select:not([hidden]):not(:disabled), [tabindex="0"]'))
    .filter(element => element.getClientRects().length > 0);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

async function refreshLoupeFaces(mediaId) {
  const toggle = byId('loupeFaceOverlayToggle');
  const svg = byId('loupeFaceOverlay');
  const image = byId('loupeImg');
  const wrapper = byId('loupeImageViewport');
  const id = Number(mediaId);
  if (state.loupeDisabledActions || !toggle?.checked || !Number.isInteger(id) || id <= 0) {
    renderFaceOverlay(svg, null, false, image, wrapper, true);
    return;
  }
  try {
    const data = await api.get(`/api/faces/media/${id}`);
    if (!toggle.checked || Number(state.mediaItems[state.loupeIndex]?.id) !== id) return;
    renderFaceOverlay(svg, data, true, image, wrapper, true);
  } catch (_) {
    renderFaceOverlay(svg, null, false, image, wrapper, true);
  }
}

function setupLoupeOverlay() {
  const toggle = byId('loupeFaceOverlayToggle');
  const img = byId('loupeImg');
  const overlay = byId('loupeFaceOverlay');
  const inspectorImg = byId('inspectorImg');
  const inspectorOverlay = byId('inspectorFaceOverlay');
  ensureFaceOverlayTracking(inspectorOverlay, inspectorImg, byId('inspectorPreviewWrapper'));
  ensureFaceOverlayTracking(overlay, img, byId('loupeImageViewport'), true);
  toggle?.addEventListener('change', () => {
    const id = state.loupeIndex >= 0 ? state.mediaItems[state.loupeIndex]?.id : null;
    refreshLoupeFaces(id);
  });
  window.addEventListener('imagine:loupeChanged', event => {
    refreshLoupeFaces(event.detail && event.detail.mediaId);
  });
}

function bindFaceActions() {
  for (const id of ['faceToolbarBtn', 'faceCategoryToolbarBtn']) {
    byId(id)?.addEventListener('click', openFaceAnalysisDialog);
  }
  byId('faceReviewBtn')?.addEventListener('click', openPeopleFaceReview);
  byId('faceViewFacesBtn')?.addEventListener('click', openFaceGridFromScanDialog);
  byId('faceScanScope')?.addEventListener('change', renderJobState);
  byId('faceForceReanalysis')?.addEventListener('change', renderJobState);
  byId('faceJobCloseBtn')?.addEventListener('click', closeJobModal);
  byId('faceJobBackdrop')?.addEventListener('click', closeJobModal);
  byId('faceJobStartBtn')?.addEventListener('click', () => {
    if (currentJob && TERMINAL_JOB_STATES.has(currentJob.state) && faceJobNeedsRetry(currentJob)) {
      retryFaceJob();
    } else {
      startFaceJob(false);
    }
  });
  byId('faceJobStopBtn')?.addEventListener('click', cancelFaceJob);
  byId('faceJobDoneBtn')?.addEventListener('click', closeJobModal);
  byId('faceForceCancelBtn')?.addEventListener('click', closeForceWarningModal);
  byId('faceForceWarningBackdrop')?.addEventListener('click', closeForceWarningModal);
  byId('faceForceConfirmBtn')?.addEventListener('click', confirmForceWarning);

  byId('faceGridCloseBtn')?.addEventListener('click', () => closeFaceGrid());
  byId('faceGridDoneBtn')?.addEventListener('click', () => closeFaceGrid());
  byId('faceGridBackdrop')?.addEventListener('click', () => closeFaceGrid());
  byId('faceGridRetryBtn')?.addEventListener('click', () => loadFaceGroups({ jobId: gridJobId, preserveSelection: true, preserveGroupKey: gridGroups[gridGroupIndex]?.key || null, preserveGroupIndex: true }));
  byId('faceGridPrevBtn')?.addEventListener('click', () => updateGridPage(-1));
  byId('faceGridNextBtn')?.addEventListener('click', () => updateGridPage(1));
  byId('faceGridSelectAllBtn')?.addEventListener('click', toggleAllLoadedFaces);
  byId('faceGridJobRetryBtn')?.addEventListener('click', openFailedJobFromGrid);
  const refreshGridFilters = () => {
    gridRangeAnchor = null;
    gridRangeAnchorIndex = null;
    loadFaceGroups({ jobId: gridJobId, preserveSelection: true, preserveGroupKey: null, preserveGroupIndex: false });
  };
  byId('faceGridIncludeDismissed')?.addEventListener('change', refreshGridFilters);
  byId('faceGridConfirmedPersonFilter')?.addEventListener('change', refreshGridFilters);
  byId('faceGridShowNamed')?.addEventListener('change', refreshGridFilters);
  byId('faceGridShowUnnamed')?.addEventListener('change', refreshGridFilters);
  byId('faceGridList')?.addEventListener('click', handleGridSelectionClick);
  byId('faceGridList')?.addEventListener('change', handleGridSelectionChange);
  byId('faceGridList')?.addEventListener('click', event => {
    const accept = event.target.closest('[data-face-group-accept]');
    if (accept && !accept.disabled) {
      acceptSuggestionGroup(accept.dataset.faceGroupAccept);
      return;
    }
    const restore = event.target.closest('[data-face-group-restore]');
    if (restore && !restore.disabled) restoreDismissedGroup(restore.dataset.faceGroupRestore);
  });
  byId('faceGridApplyNameBtn')?.addEventListener('click', applySelectedIdentity);
  byId('faceGridNameInput')?.addEventListener('input', event => {
    if (event.target.value.trim()) byId('faceGridPersonSelect').value = '';
  });
  byId('faceGridPersonSelect')?.addEventListener('change', event => {
    if (event.target.value) byId('faceGridNameInput').value = '';
  });
  byId('faceGridNameInput')?.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      applySelectedIdentity();
    }
  });
  byId('faceGridAcceptBtn')?.addEventListener('click', applySelectedSuggestion);
  byId('faceGridClearBtn')?.addEventListener('click', clearSelectedIdentity);
  byId('faceGridRejectBtn')?.addEventListener('click', () => rejectSelectedSuggestions(selectedGridFaces()));
  byId('faceGridDismissBtn')?.addEventListener('click', () => dismissSelected(true));
  byId('faceGridRestoreBtn')?.addEventListener('click', () => dismissSelected(false));

  byId('inspectorFaceList')?.addEventListener('click', handleInspectorFaceClick);
  byId('inspectorFaceList')?.addEventListener('submit', submitInspectorFaceName);
  byId('inspectorFaceOverlayToggle')?.addEventListener('change', async () => {
    if (currentInspectorMediaId) await refreshInspectorFaces(currentInspectorMediaId, { force: true });
  });
  byId('faceJobModal')?.addEventListener('keydown', event => trapModalFocus(event, byId('faceJobModal'), closeJobModal));
  byId('faceForceWarningModal')?.addEventListener('keydown', event => trapModalFocus(event, byId('faceForceWarningModal'), closeForceWarningModal));
  byId('faceGridModal')?.addEventListener('keydown', event => trapModalFocus(event, byId('faceGridModal'), () => closeFaceGrid()));
  byId('faceScanBusyModal')?.addEventListener('keydown', event => trapModalFocus(event, byId('faceScanBusyModal'), closeScanBusyModal));
  byId('faceScanBusyCloseBtn')?.addEventListener('click', closeScanBusyModal);
  byId('faceScanBusyOkBtn')?.addEventListener('click', closeScanBusyModal);
  byId('faceScanBusyBackdrop')?.addEventListener('click', closeScanBusyModal);

  window.addEventListener('imagine:inspectorMediaChanged', event => {
    const detail = event.detail || {};
    const item = detail.item;
    if (item && item.media_type !== 'photo') {
      clearInspectorFaces();
      return;
    }
    if (!detail.mediaId) {
      clearInspectorFaces();
      return;
    }
    refreshInspectorFaces(detail.mediaId);
  });
  window.addEventListener('imagine:languageChanged', () => {
    renderJobState();
    if (currentInspectorMediaId) refreshInspectorFaces(currentInspectorMediaId, { force: true });
    if (byId('faceGridModal')?.style.display === 'flex') {
      populateFaceGridPeople();
      populateFaceGridConfirmedPeople();
      renderFaceGrid();
    }
    updatePeopleReviewCount();
  });
  setupLoupeOverlay();
}

export function initFaceAnalysis() {
  bindFaceActions();
  refreshFaceStatus();
  updatePeopleReviewCount();
}

export function getFaceAnalysisStatus() {
  return faceStatus;
}
