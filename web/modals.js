/**
 * IMAGINE Photo Organizer - Modal Dialogs Management
 * Pure Vanilla JavaScript (Offline-ready, no dependencies)
 */

import {
  api,
  escapeHtml,
  formatDate,
  formatDateTime,
  formatBytes,
  normalizeImportProgress,
  getOriginalMediaUrl,
  getApiToken,
  setApiToken,
  clearApiToken
} from './api.js';
import { availableTasks, configureChoices, importPhotos, runTasks, submitJob } from './import-analysis.js';
import { state } from './state.js';
import { dom, showToast } from './dom.js';
import { loadMetadata, loadMedia, updateBatchBar, batchUpdateDates, expandTagCategory } from './media-grid.js';
import { updateInspector } from './inspector.js';
import { t } from './i18n.js';
import { checkSemanticStatus } from './semantic-status.js';
import { refreshBulkFaceViews, refreshFaceStatus } from './face-analysis.js';
import { clearBulkFaceIdentities, clearBulkGps, loadBulkNamedFaces } from './bulk-removal.js';

let activeImportId;
let modalLoupeDeleteHandler = null;
export function setModalLoupeDeleteHandler(fn) {
  modalLoupeDeleteHandler = fn;
}

// Internal pending state
let pendingAddToAlbumIds = [];
let pendingTagTargetMediaIds = [];
let pendingGpsPhotoIds = [];
let pendingTagModalMode = 'add';
let tagCategoryChosen = false;
let pendingRemoveTagOptions = [];
let pendingRemoveFacePeople = null;
let pendingRemoveFaceLoad = null;
let bulkRemoveBusy = false;
let pendingDeleteMediaIds = [];
let deletingMedia = false;
let pendingDeleteTag = null;
let pendingBatchMoveIds = [];

// --- Modal Dialog Semantics & Focus Trapping ---
const modalReturnFocusMap = new WeakMap();
const openModalStack = [];

const FOCUSABLE_SELECTOR = [
  'button:not([disabled]):not([hidden]):not([tabindex="-1"])',
  'input:not([disabled]):not([hidden]):not([type="hidden"]):not([tabindex="-1"])',
  'select:not([disabled]):not([hidden]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([hidden]):not([tabindex="-1"])',
  'a[href]:not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"]):not([disabled]):not([hidden])'
].join(', ');

export function getFocusableElements(container) {
  if (!container) return [];
  return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter(el => {
    return el.offsetParent !== null || el.offsetWidth > 0 || el.offsetHeight > 0 || (typeof el.getClientRects === 'function' && el.getClientRects().length > 0);
  });
}

export function getActiveModal() {
  for (let i = openModalStack.length - 1; i >= 0; i--) {
    const modal = openModalStack[i];
    if (modal && modal.style.display !== 'none' && modal.style.display !== '' && !modal.hidden) {
      return modal;
    }
  }
  return null;
}

export function focusFirstInModal(modal) {
  if (!modal) return;
  const focusables = getFocusableElements(modal);
  if (focusables.length > 0) {
    focusables[0].focus();
  } else {
    if (!modal.hasAttribute('tabindex')) {
      modal.setAttribute('tabindex', '-1');
    }
    modal.focus();
  }
}

export function showModal(modalEl, defaultFocusEl = null) {
  if (!modalEl) return;
  const currentActive = document.activeElement;
  if (currentActive && currentActive !== document.body && !modalEl.contains(currentActive)) {
    modalReturnFocusMap.set(modalEl, currentActive);
  }

  // Ensure ARIA semantics
  if (!modalEl.getAttribute('role')) modalEl.setAttribute('role', 'dialog');
  if (!modalEl.getAttribute('aria-modal')) modalEl.setAttribute('aria-modal', 'true');

  modalEl.style.display = 'flex';

  const stackIdx = openModalStack.indexOf(modalEl);
  if (stackIdx !== -1) openModalStack.splice(stackIdx, 1);
  openModalStack.push(modalEl);

  const target = (defaultFocusEl && typeof defaultFocusEl.focus === 'function' && modalEl.contains(defaultFocusEl))
    ? defaultFocusEl
    : null;

  if (target) {
    target.focus();
  } else {
    focusFirstInModal(modalEl);
  }
}

export function hideModal(modalEl) {
  if (!modalEl) return;
  modalEl.style.display = 'none';

  const stackIdx = openModalStack.indexOf(modalEl);
  if (stackIdx !== -1) openModalStack.splice(stackIdx, 1);

  let returnEl = modalReturnFocusMap.get(modalEl);
  modalReturnFocusMap.delete(modalEl);

  // If photos are selected in the media grid and no other modal remains open,
  // prefer returning focus to the active photo card so grid keyboard navigation (Enter, Arrows, Escape) continues smoothly
  if (state.loupeIndex < 0 && openModalStack.length === 0 && state.selectedIds && state.selectedIds.size > 0 && dom.mediaGrid) {
    const activeCard = dom.mediaGrid.querySelector('.photo-card[tabindex="0"]') ||
      (state.lastSelectedId ? dom.mediaGrid.querySelector(`.photo-card[data-id="${state.lastSelectedId}"]`) : null) ||
      dom.mediaGrid.querySelector('.photo-card.selected');
    if (activeCard && document.contains(activeCard)) {
      returnEl = activeCard;
    }
  }

  if (state.loupeIndex >= 0) {
    if (document.activeElement && typeof document.activeElement.blur === 'function') {
      try {
        document.activeElement.blur();
      } catch (_) {}
    }
    return;
  }

  if (returnEl && typeof returnEl.focus === 'function' && document.contains(returnEl)) {
    try {
      returnEl.focus();
    } catch (_) {}
  }
}

export function trapModalFocus(event, modal = null) {
  const activeModal = modal || getActiveModal();
  if (!activeModal) return false;

  if (event.key === 'Tab') {
    const focusable = getFocusableElements(activeModal);
    if (!focusable.length) {
      event.preventDefault();
      return true;
    }

    const firstEl = focusable[0];
    const lastEl = focusable[focusable.length - 1];
    const currentActive = document.activeElement;

    if (event.shiftKey) {
      if (currentActive === firstEl || !activeModal.contains(currentActive)) {
        event.preventDefault();
        lastEl.focus();
        return true;
      }
    } else {
      if (currentActive === lastEl || !activeModal.contains(currentActive)) {
        event.preventDefault();
        firstEl.focus();
        return true;
      }
    }
  }
  return false;
}

let modalSemanticsInitialized = false;

export function initModalSemantics() {
  if (modalSemanticsInitialized) return;
  modalSemanticsInitialized = true;

  // Enhance all existing modal dialogs
  const modals = document.querySelectorAll('.modal');
  modals.forEach(modal => {
    if (!modal.getAttribute('role')) {
      modal.setAttribute('role', 'dialog');
    }
    if (!modal.getAttribute('aria-modal')) {
      modal.setAttribute('aria-modal', 'true');
    }
    if (!modal.getAttribute('aria-labelledby')) {
      const heading = modal.querySelector('h1, h2, h3, h4, .modal-header h3');
      if (heading) {
        if (!heading.id) {
          heading.id = `${modal.id || 'modal'}Title`;
        }
        modal.setAttribute('aria-labelledby', heading.id);
      }
    }
  });

  // Global keydown capture for Tab focus trapping
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      const activeModal = getActiveModal();
      if (activeModal) {
        trapModalFocus(e, activeModal);
      }
    }
  }, true);

  // Global focusin listener: prevent focus from escaping active modal
  document.addEventListener('focusin', (e) => {
    const activeModal = getActiveModal();
    if (!activeModal) return;
    const insideAnyModal = Boolean(e.target.closest && e.target.closest('.modal, [role="dialog"]'));
    if (!insideAnyModal) {
      focusFirstInModal(activeModal);
    }
  });
}

// --- Settings Modal ---
export function openSettingsModal() {
  if (!dom.settingsModal) return;
  if (dom.settingsApiTokenInput) {
    dom.settingsApiTokenInput.value = getApiToken();
  }
  checkSemanticStatus();
  refreshFaceStatus({ autoOpen: false });
  showModal(dom.settingsModal, dom.settingsApiTokenInput);
}

export function closeSettingsModal() {
  hideModal(dom.settingsModal);
}

export function saveSettings() {
  const token = dom.settingsApiTokenInput ? dom.settingsApiTokenInput.value : '';
  setApiToken(token);
  closeSettingsModal();
  showToast(t(token.trim() ? 'settings_saved' : 'settings_token_cleared'), 'success');
}

export function clearSettingsToken() {
  clearApiToken();
  if (dom.settingsApiTokenInput) dom.settingsApiTokenInput.value = '';
  showToast(t('settings_token_cleared'), 'success');
}

// --- Import Modal & Workflow ---
export function openImportModal() {
  if (!dom.importModal) return;
  if (state.isImporting) {
    if (dom.importProgressBox) dom.importProgressBox.style.display = 'flex';
    if (dom.startImportBtn) dom.startImportBtn.disabled = true;
    showModal(dom.importModal, dom.cancelImportBtn);
  } else {
    if (dom.startImportBtn) dom.startImportBtn.disabled = false;
    showModal(dom.importModal, dom.importPathInput);
  }
}

export function closeImportModal() {
  hideModal(dom.importModal);
  if (dom.importProgressBox) dom.importProgressBox.style.display = 'none';
  if (!state.isImporting && state.importPollInterval) {
    clearTimeout(state.importPollInterval);
    state.importPollInterval = null;
  }
}

export async function cancelImport() {
  if (state.isImporting) {
    try {
      if (dom.importStatusCounts) {
        dom.importStatusCounts.textContent = t('cancelling_import');
      }
      await api.post('/api/import/cancel');
    } catch (err) {
      console.warn('Failed to cancel import:', err);
    }
  }
  closeImportModal();
}

export async function pollImportProgress() {
  if (!state.isImporting) return;

  try {
    const rawProg = await api.get('/api/import/progress');
    if (!state.isImporting) return;
    const prog = normalizeImportProgress(rawProg);

    const total = prog.total_files || 0;
    const processed = prog.processed_files || 0;
    const imported = prog.imported_files || 0;
    const skipped = prog.skipped_files || 0;
    const failed = prog.failed_files || 0;

    if (total > 0 && dom.importProgressBar) {
      const percent = Math.min(100, Math.round((processed / total) * 100));
      dom.importProgressBar.style.width = `${percent}%`;
    }

    if (prog.is_running && total === 0) {
      if (dom.importProgressBar) dom.importProgressBar.style.width = '10%';
      if (dom.importStatusCounts) {
        dom.importStatusCounts.textContent = t('scanning_folders');
      }
      if (dom.importCurrentFile) {
        dom.importCurrentFile.textContent = prog.current_file || t('scanning_folders');
      }
    } else {
      if (dom.importStatusCounts) {
        dom.importStatusCounts.textContent =
          t('import_progress_counts', { processed, total, imported, skipped, failed });
      }
      if (dom.importCurrentFile) {
        dom.importCurrentFile.textContent = prog.current_file || '';
      }
    }

    if (prog.is_running) {
      state.importPollInterval = setTimeout(pollImportProgress, 500);
    } else {
      state.importPollInterval = null;
      state.isImporting = false;
      if (dom.importProgressBar) dom.importProgressBar.style.width = '100%';
      const summaryMsg = (total === 0 && imported === 0 && skipped === 0)
        ? t('import_finished_empty')
        : t('import_completed_summary', { imported, skipped });
      if (dom.importStatusCounts) dom.importStatusCounts.textContent = summaryMsg;
      const photos = importPhotos(prog, activeImportId);
      setTimeout(() => {
        if (state.isImporting) return;
        if (dom.startImportBtn) dom.startImportBtn.disabled = false;
        hideModal(dom.importModal);
        if (dom.importProgressBox) dom.importProgressBox.style.display = 'none';
        loadMetadata();
        loadMedia();
        showToast(summaryMsg, 'success');
        if (photos.length) offerAnalysis(photos);
      }, 1200);
    }
  } catch (pollErr) {
    console.warn('Progress poll error:', pollErr);
    if (state.isImporting) {
      state.importPollInterval = setTimeout(pollImportProgress, 1000);
    }
  }
}

function showImportError(message) {
  const dialog = document.getElementById('importErrorModal');
  document.getElementById('importErrorMessage').textContent = message;
  const close = () => {
    hideModal(dialog);
    if (dom.importModal.style.display === 'flex') dom.importPathInput.focus();
  };
  dialog.querySelectorAll('button, .modal-backdrop').forEach(el => { el.onclick = close; });
  dialog.onkeydown = event => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      close();
    }
  };
  showModal(dialog, dialog.querySelector('.btn-primary'));
}

export async function triggerImport(path, recursive) {
  if (!path) {
    showImportError(t('import_path_required'));
    return;
  }
  try {
    state.isImporting = true;
    if (dom.importProgressBox) dom.importProgressBox.style.display = 'flex';
    if (dom.importProgressBar) dom.importProgressBar.style.width = '5%';
    if (dom.importStatusCounts) dom.importStatusCounts.textContent = 'Import started...';
    if (dom.startImportBtn) dom.startImportBtn.disabled = true;

    const started = await api.post('/api/import', { path, recursive });
    activeImportId = started.import_id;

    // Poll progress via recursive setTimeout
    if (state.importPollInterval) {
      clearTimeout(state.importPollInterval);
      state.importPollInterval = null;
    }
    state.importPollInterval = setTimeout(pollImportProgress, 500);

  } catch (err) {
    state.isImporting = false;
    showImportError(t('toast_import_error', { error: err.message }));
    if (dom.startImportBtn) dom.startImportBtn.disabled = false;
    if (dom.importProgressBox) dom.importProgressBox.style.display = 'none';
  }
}

// --- New Album Modal ---
export function openAlbumModal() {
  if (!dom.newAlbumModal) return;
  if (dom.albumNameInput) {
    dom.albumNameInput.value = '';
  }
  if (dom.albumDescInput) dom.albumDescInput.value = '';
  showModal(dom.newAlbumModal, dom.albumNameInput);
}

export function closeAlbumModal() {
  hideModal(dom.newAlbumModal);
}

export async function submitCreateAlbum() {
  const name = dom.albumNameInput ? dom.albumNameInput.value.trim() : '';
  if (!name) {
    showToast(t('album_name_required'), 'error');
    try { alert('Album name is required'); } catch (_) {}
    return;
  }
  try {
    await api.post('/api/albums', {
      name,
      description: dom.albumDescInput ? dom.albumDescInput.value.trim() : ''
    });
    closeAlbumModal();
    loadMetadata();
  } catch (err) {
    showToast(t('toast_failed_create_album', { error: err.message }), 'error');
  }
}

// --- Add to Album Modal ---
export function openAddToAlbumModal(mediaIds) {
  if (!mediaIds || mediaIds.length === 0 || !dom.addToAlbumModal) return;
  pendingAddToAlbumIds = mediaIds;
  const count = mediaIds.length;
  if (dom.addToAlbumTargetCount) {
    dom.addToAlbumTargetCount.textContent = count === 1
      ? t('add_to_album_single')
      : t('add_to_album_n', { count });
  }

  const hasAlbums = state.albums && state.albums.length > 0;
  if (!hasAlbums) {
    if (dom.addToAlbumSelectGroup) dom.addToAlbumSelectGroup.style.display = 'none';
    if (dom.noAlbumsNotice) dom.noAlbumsNotice.style.display = 'block';
    if (dom.confirmAddToAlbumBtn) dom.confirmAddToAlbumBtn.disabled = true;
  } else {
    if (dom.addToAlbumSelectGroup) dom.addToAlbumSelectGroup.style.display = 'flex';
    if (dom.noAlbumsNotice) dom.noAlbumsNotice.style.display = 'none';
    if (dom.confirmAddToAlbumBtn) dom.confirmAddToAlbumBtn.disabled = false;

    if (dom.addToAlbumSelect) {
      dom.addToAlbumSelect.innerHTML = state.albums.map(album => {
        const photoNoun = (album.item_count === 1) ? t('photo_singular') : t('photo_plural');
        return `<option value="${album.id}">${escapeHtml(album.name)} (${album.item_count || 0} ${photoNoun})</option>`;
      }).join('');
    }
  }

  const focusTarget = hasAlbums ? dom.addToAlbumSelect : dom.cancelAddToAlbumBtn;
  showModal(dom.addToAlbumModal, focusTarget);
}

export function closeAddToAlbumModal() {
  hideModal(dom.addToAlbumModal);
  pendingAddToAlbumIds = [];
}

export async function submitAddToAlbum() {
  if (pendingAddToAlbumIds.length === 0) {
    closeAddToAlbumModal();
    return;
  }
  const albumId = dom.addToAlbumSelect ? parseInt(dom.addToAlbumSelect.value, 10) : NaN;
  if (!albumId) return;

  try {
    await api.post(`/api/albums/${albumId}/media`, {
      media_ids: pendingAddToAlbumIds
    });
    closeAddToAlbumModal();
    await loadMetadata();
    if (state.activeAlbumId === albumId) {
      await loadMedia();
    }
  } catch (err) {
    showToast(t('toast_failed_add_to_album', { error: err.message }), 'error');
  }
}

// --- Tag Modal Dialog ---
function getRemoveTagOptions(mediaIds) {
  const byId = new Map();
  mediaIds.forEach(id => {
    const item = state.mediaItems.find(media => media.id === id);
    if (!item || !Array.isArray(item.tags)) return;
    item.tags.forEach(tag => {
      if (tag && Number.isFinite(Number(tag.id))) {
        byId.set(Number(tag.id), {
          ...tag,
          id: Number(tag.id),
          category: (tag.category || 'keyword').toLowerCase()
        });
      }
    });
  });
  return Array.from(byId.values()).sort((a, b) => {
    const categoryCompare = a.category.localeCompare(b.category);
    return categoryCompare || a.name.localeCompare(b.name);
  });
}

const bulkRemoveLabels = {
  tag: 'remove_tag_btn',
  face: 'batch_remove_face',
  gps: 'batch_remove_gps'
};

function getBulkRemoveAction() {
  return dom.batchRemoveAction?.value || 'tag';
}

export function updateRemoveTagSubmitState() {
  if (!dom.createTagSubmitBtn || pendingTagModalMode !== 'remove') return;
  const action = getBulkRemoveAction();
  const hasTarget = action === 'tag'
    ? pendingRemoveTagOptions.some(tag => String(tag.id) === dom.removeTagSelect?.value)
    : action === 'face'
      ? pendingRemoveFacePeople?.has(dom.removeFacePersonSelect?.value)
      : action === 'gps' && pendingGpsPhotoIds.length > 0;
  dom.createTagSubmitBtn.disabled = bulkRemoveBusy || !hasTarget || pendingTagTargetMediaIds.length === 0;
}

function setBulkRemoveStatus(text = '', retry = false) {
  if (dom.batchRemoveStatus) {
    dom.batchRemoveStatus.hidden = !text;
    dom.batchRemoveStatus.textContent = text;
  }
  if (dom.batchRemoveRetryBtn) dom.batchRemoveRetryBtn.hidden = !retry;
}

function setBulkRemoveBusy(busy) {
  bulkRemoveBusy = busy;
  for (const control of [dom.batchRemoveAction, dom.removeTagSelect, dom.cancelTagBtn, dom.closeNewTagModalBtn]) {
    if (control) control.disabled = busy;
  }
  if (dom.tagCategoryGroup) dom.tagCategoryGroup.inert = busy;
  if (dom.removeFacePersonSelect) dom.removeFacePersonSelect.disabled = busy || !pendingRemoveFacePeople?.size;
  updateRemoveTagSubmitState();
  if (busy) dom.newTagModal?.focus();
}

function cancelBulkFaceLoad() {
  pendingRemoveFaceLoad?.abort();
  pendingRemoveFaceLoad = null;
}

function renderBulkFacePeople() {
  if (!dom.removeFacePersonSelect) return;
  const select = dom.removeFacePersonSelect;
  const previous = select.value;
  select.replaceChildren(new Option(t('batch_remove_person_placeholder'), ''));
  const sorted = [...(pendingRemoveFacePeople?.entries() || [])]
    .sort(([, a], [, b]) => a[0].name.localeCompare(b[0].name));
  for (const [id, faces] of sorted) {
    select.add(new Option(faces[0].name, id));
  }
  if (pendingRemoveFacePeople?.has(previous)) select.value = previous;
  select.disabled = bulkRemoveBusy || !sorted.length;
  updateRemoveTagSubmitState();
}

export async function loadBulkRemovePeople() {
  if (pendingTagModalMode !== 'remove' || getBulkRemoveAction() !== 'face' || bulkRemoveBusy || pendingRemoveFaceLoad) return;
  const controller = new AbortController();
  pendingRemoveFaceLoad = controller;
  const selectedIds = pendingTagTargetMediaIds;
  const nonPhotoIds = new Set(state.mediaItems.filter(item => item.media_type !== 'photo').map(item => item.id));
  const photoIds = selectedIds.filter(id => !nonPhotoIds.has(id));

  pendingRemoveFacePeople = null;
  renderBulkFacePeople();
  setBulkRemoveStatus(t('batch_remove_face_loading'));
  let failedCount = photoIds.length;
  try {
    const { faces, failedMediaIds } = await loadBulkNamedFaces(api, photoIds, { signal: controller.signal });
    if (pendingRemoveFaceLoad !== controller) return;
    failedCount = failedMediaIds.length;
    if (!failedCount) {
      pendingRemoveFacePeople = new Map();
      for (const face of faces) {
        const key = String(face.tagId);
        if (!pendingRemoveFacePeople.has(key)) pendingRemoveFacePeople.set(key, []);
        pendingRemoveFacePeople.get(key).push(face);
      }
      renderBulkFacePeople();
      setBulkRemoveStatus(faces.length ? '' : t('batch_remove_face_empty'));
      return;
    }
  } catch (err) {
    if (pendingRemoveFaceLoad !== controller) return;
    console.warn('Failed to load named faces for removal:', err);
  } finally {
    if (pendingRemoveFaceLoad === controller) pendingRemoveFaceLoad = null;
  }
  setBulkRemoveStatus(t('batch_remove_face_load_failed', { count: failedCount }), true);
}

export function updateBulkRemoveAction() {
  if (bulkRemoveBusy) return;
  const removeMode = pendingTagModalMode === 'remove';
  const action = getBulkRemoveAction();
  if (dom.batchRemoveActionGroup) dom.batchRemoveActionGroup.hidden = !removeMode;
  if (dom.removeTagSelectGroup) dom.removeTagSelectGroup.style.display = removeMode && action === 'tag' ? '' : 'none';
  if (dom.tagCategoryGroup) dom.tagCategoryGroup.hidden = removeMode && action !== 'tag';
  if (dom.removeFacePersonGroup) dom.removeFacePersonGroup.hidden = !removeMode || action !== 'face';
  if (dom.batchRemoveGpsDescription) dom.batchRemoveGpsDescription.hidden = !removeMode || action !== 'gps';

  setBulkRemoveStatus();
  if (!removeMode) return;
  if (dom.tagModalHeading) {
    dom.tagModalHeading.textContent = action === 'tag'
      ? t('remove_tag_modal_title_n', { count: pendingTagTargetMediaIds.length })
      : t('batch_remove_title');
  }
  if (dom.createTagSubmitBtn) dom.createTagSubmitBtn.textContent = t(bulkRemoveLabels[action]);

  if (action === 'face') {
    if (pendingRemoveFacePeople) {
      renderBulkFacePeople();
      if (!pendingRemoveFacePeople.size) setBulkRemoveStatus(t('batch_remove_face_empty'));
    } else {
      loadBulkRemovePeople();
    }
  } else {
    cancelBulkFaceLoad();
    if (action === 'tag' && !pendingRemoveTagOptions.length) setBulkRemoveStatus(t('batch_remove_tag_empty'));
  }
  updateRemoveTagSubmitState();
}

function renderRemoveTagOptions() {
  if (pendingTagModalMode !== 'remove' || !dom.removeTagSelect) return;
  const category = dom.tagCategorySelect ? dom.tagCategorySelect.value.toLowerCase() : 'keyword';
  const options = pendingRemoveTagOptions.filter(tag => tag.category === category);
  const previousValue = dom.removeTagSelect.value;
  dom.removeTagSelect.innerHTML = `<option value="">${escapeHtml(t('remove_tag_select_placeholder'))}</option>` + options
    .map(tag => `<option value="${tag.id}">${escapeHtml(tag.name)}</option>`)
    .join('');
  if (options.some(tag => String(tag.id) === previousValue)) {
    dom.removeTagSelect.value = previousValue;
  }
  updateRemoveTagSubmitState();
}

export function openTagModal(targetMediaIds = null, mode = 'add') {
  if (!dom.newTagModal || bulkRemoveBusy) return;

  cancelBulkFaceLoad();
  pendingRemoveFacePeople = null;
  if (dom.batchRemoveAction) dom.batchRemoveAction.value = 'tag';
  if (dom.removeTagSelect) dom.removeTagSelect.value = '';
  pendingTagModalMode = mode === 'remove' ? 'remove' : 'add';

  if (targetMediaIds === null) {
    pendingTagTargetMediaIds = state.selectedIds.size > 0 ? Array.from(state.selectedIds) : [];
  } else {
    pendingTagTargetMediaIds = Array.isArray(targetMediaIds) ? [...targetMediaIds] : [];
  }

  pendingRemoveTagOptions = pendingTagModalMode === 'remove'
    ? getRemoveTagOptions(pendingTagTargetMediaIds)
    : [];
  const selectedIds = new Set(pendingTagTargetMediaIds);
  pendingGpsPhotoIds = pendingTagModalMode === 'remove'
    ? state.mediaItems.filter(item => item.media_type === 'photo' && selectedIds.has(item.id)).map(item => item.id)
    : [];

  const hasTargets = pendingTagTargetMediaIds.length > 0;
  if (dom.tagModalPhotoTarget) {
    dom.tagModalPhotoTarget.style.display = hasTargets ? 'flex' : 'none';
  }
  if (dom.tagModalApplyGroup) {
    dom.tagModalApplyGroup.style.display = hasTargets ? 'block' : 'none';
  }
  if (dom.tagModalApplyToPhotoCheckbox) {
    dom.tagModalApplyToPhotoCheckbox.checked = true;
  }

  if (hasTargets) {
    const firstId = pendingTagTargetMediaIds[0];
    const firstItem = state.mediaItems.find(m => m.id === firstId);
    const count = pendingTagTargetMediaIds.length;

    if (dom.tagModalHeading && pendingTagModalMode === 'add') {
      dom.tagModalHeading.textContent = count === 1 ? t('tag_modal_title_single') : t('tag_modal_title_n', { count });
    }
    if (dom.createTagSubmitBtn && pendingTagModalMode === 'add') {
      dom.createTagSubmitBtn.textContent = count === 1 ? t('add_tag_btn_single') : t('add_tag_btn_n');
    }
    if (dom.tagModalApplyLabel) {
      dom.tagModalApplyLabel.textContent = count === 1
        ? t('tag_attach_single')
        : t('tag_attach_multi', { count });
    }

    if (firstItem) {
      if (dom.tagModalPhotoThumb) {
        const originalUrl = getOriginalMediaUrl(firstItem);
        const thumbUrl = firstItem.content_hash
          ? `/api/thumbnails/${encodeURIComponent(firstItem.content_hash)}/256`
          : originalUrl;
        dom.tagModalPhotoThumb.src = thumbUrl;
        dom.tagModalPhotoThumb.onerror = () => {
          dom.tagModalPhotoThumb.onerror = null;
          if (thumbUrl !== originalUrl) {
            dom.tagModalPhotoThumb.src = originalUrl;
          }
        };
      }
      if (dom.tagModalPhotoName) {
        dom.tagModalPhotoName.textContent = count === 1
          ? (firstItem.file_name || t('selected_photo'))
          : t('n_photos_selected', { count });
      }

      const tagsRow = dom.tagModalPhotoTagsRow || (dom.tagModalPhotoCurrentTags ? dom.tagModalPhotoCurrentTags.closest('.tag-target-tags-row') : null);

      if (count === 1) {
        if (dom.tagModalPhotoMeta) {
          dom.tagModalPhotoMeta.style.display = '';
          const metaParts = [];
          if (firstItem.date_taken) metaParts.push(formatDate(firstItem.date_taken));
          if (firstItem.width && firstItem.height) metaParts.push(`${firstItem.width} × ${firstItem.height}`);
          if (firstItem.file_size) metaParts.push(formatBytes(firstItem.file_size));
          dom.tagModalPhotoMeta.textContent = metaParts.join(' • ') || t('photo_details');
        }
        if (tagsRow) {
          tagsRow.style.display = '';
          if (dom.tagModalPhotoCurrentTags) {
            if (firstItem.tags && firstItem.tags.length > 0) {
              dom.tagModalPhotoCurrentTags.innerHTML = firstItem.tags
                .map(t => `<span class="tag-badge" data-category="${escapeHtml((t.category || 'keyword').toLowerCase())}">${escapeHtml(t.name)}</span>`)
                .join('');
            } else {
              dom.tagModalPhotoCurrentTags.innerHTML = `<span class="tag-target-no-tags">${escapeHtml(t('tag_target_no_tags_yet'))}</span>`;
            }
          }
        }
      } else {
        // Multiple photos selected: leave only one clean, translated line
        if (dom.tagModalPhotoMeta) {
          dom.tagModalPhotoMeta.style.display = 'none';
        }
        if (tagsRow) {
          tagsRow.style.display = 'none';
        }
      }
    }
    if (dom.tagModalPhotoCountBadge) {
      if (count > 1) {
        dom.tagModalPhotoCountBadge.style.display = 'inline-block';
        dom.tagModalPhotoCountBadge.textContent = `+${count - 1}`;
      } else {
        dom.tagModalPhotoCountBadge.style.display = 'none';
      }
    }
  } else {
    if (dom.tagModalHeading) dom.tagModalHeading.textContent = t('create_keyword_tag_title');
    if (dom.createTagSubmitBtn) dom.createTagSubmitBtn.textContent = t('create_tag_btn');
  }

  const removeMode = pendingTagModalMode === 'remove';
  if (dom.tagNameInputGroup) dom.tagNameInputGroup.style.display = removeMode ? 'none' : '';
  if (dom.tagSearchHelpBox) dom.tagSearchHelpBox.style.display = removeMode ? 'none' : '';
  if (dom.tagModalApplyGroup) dom.tagModalApplyGroup.style.display = removeMode ? 'none' : (hasTargets ? 'block' : 'none');
  if (dom.createTagSubmitBtn) {
    dom.createTagSubmitBtn.classList.toggle('btn-danger', removeMode);
    dom.createTagSubmitBtn.classList.toggle('btn-primary', !removeMode);
    dom.createTagSubmitBtn.disabled = removeMode;
  }

  // Reset inputs
  if (dom.tagNameInput) {
    dom.tagNameInput.value = '';
  }
  if (dom.tagModalClearInputBtn) {
    dom.tagModalClearInputBtn.style.display = 'none';
  }
  if (dom.tagDetectedBadge) {
    dom.tagDetectedBadge.style.display = 'none';
  }

  // Default category: active category tab if filtered, else 'keyword'
  let initialCat = 'keyword';
  if (['people', 'places', 'events', 'keyword'].includes(state.activeTab)) {
    initialCat = state.activeTab;
  }
  if (removeMode && !pendingRemoveTagOptions.some(tag => tag.category === initialCat)) {
    initialCat = ['people', 'places', 'events', 'keyword'].find(cat => pendingRemoveTagOptions.some(tag => tag.category === cat)) || 'keyword';
  }
  setModalCategory(initialCat, false);

  updateBulkRemoveAction();

  // Populate datalist suggestions
  updateModalTagSuggestions();

  // Render search help chips
  renderModalSearchHelp();

  const focusTarget = removeMode ? (dom.batchRemoveAction || dom.removeTagSelect) : dom.tagNameInput;
  showModal(dom.newTagModal, focusTarget);
}
export const openNewTagModal = openTagModal;

export function openRemoveTagModal(targetMediaIds = null) {
  openTagModal(targetMediaIds, 'remove');
}

export function closeTagModal() {
  if (bulkRemoveBusy) {
    dom.newTagModal?.focus();
    return;
  }
  cancelBulkFaceLoad();
  hideModal(dom.newTagModal);
  pendingTagTargetMediaIds = [];
  pendingGpsPhotoIds = [];
  pendingTagModalMode = 'add';
  pendingRemoveTagOptions = [];
  pendingRemoveFacePeople = null;
}

export function setModalCategory(category, chosen = true) {
  if (bulkRemoveBusy) return;
  tagCategoryChosen = chosen;
  const cat = (category || 'keyword').toLowerCase();
  if (dom.tagCategorySelect && dom.tagCategorySelect.value !== cat) {
    dom.tagCategorySelect.value = cat;
  }
  if (dom.tagCategoryCards) {
    dom.tagCategoryCards.querySelectorAll('.category-card').forEach(btn => {
      const btnCat = btn.getAttribute('data-cat');
      if (btn.getAttribute('data-cat') === cat) {
        btn.classList.add('active');
      } else {
        btn.classList.remove('active');
      }
      const available = pendingTagModalMode !== 'remove' || pendingRemoveTagOptions.some(tag => tag.category === btnCat);
      btn.disabled = !available;
      btn.setAttribute('aria-disabled', available ? 'false' : 'true');
    });
  }
  if (pendingTagModalMode === 'remove') renderRemoveTagOptions();
  renderModalSearchHelp();
}

export function updateModalTagSuggestions() {
  if (!dom.tagModalSuggestions) return;
  dom.tagModalSuggestions.innerHTML = state.tags
    .map(t => `<option value="${escapeHtml(t.name)}">`)
    .join('');
}

export function getCategoryColor(category) {
  switch ((category || '').toLowerCase()) {
    case 'people': return '#5cd65c';
    case 'events': return '#d966ff';
    case 'places': return '#4da6ff';
    default: return '#aaaaaa';
  }
}

export function getCategoryDisplayName(category) {
  switch ((category || '').toLowerCase()) {
    case 'people': return t('cat_people');
    case 'events': return t('cat_events');
    case 'places': return t('cat_places');
    default: return t('cat_keyword');
  }
}

export function renderModalSearchHelp() {
  if (pendingTagModalMode === 'remove') return;
  if (!dom.tagSearchHelpChips || !dom.tagNameInput) return;

  const query = dom.tagNameInput.value.trim().toLowerCase();
  const currentCat = dom.tagCategorySelect ? dom.tagCategorySelect.value.toLowerCase() : 'keyword';

  if (!query) {
    // Mode 1: No query -> Show quick pick tags from the active category
    const categoryTags = state.tags.filter(t => (t.category || 'keyword').toLowerCase() === currentCat);
    if (dom.tagSearchHelpTitle) {
      dom.tagSearchHelpTitle.textContent = `${getCategoryDisplayName(currentCat)} Tags (${categoryTags.length})`;
    }
    if (dom.tagSearchHelpSub) {
      dom.tagSearchHelpSub.textContent = t('search_help_sub');
    }
    if (dom.tagDetectedBadge) {
      dom.tagDetectedBadge.style.display = 'none';
    }

    if (categoryTags.length === 0) {
      dom.tagSearchHelpChips.innerHTML = `<div class="tag-help-empty">${escapeHtml(t('tag_help_empty_cat', { category: getCategoryDisplayName(currentCat) }))}</div>`;
    } else {
      dom.tagSearchHelpChips.innerHTML = categoryTags
        .map(t => `
          <button type="button" class="tag-badge tag-help-chip" data-category="${escapeHtml((t.category || 'keyword').toLowerCase())}" data-tag-name="${escapeHtml(t.name)}" title="Select ${escapeHtml(t.name)}">
            ${escapeHtml(t.name)}
            <span class="chip-count">(${t.media_count || 0})</span>
          </button>
        `).join('');
    }
  } else {
    // Mode 2: Query present -> Search help across all tags
    const matchingTags = state.tags.filter(t => t.name.toLowerCase().includes(query));
    const exactMatches = matchingTags.filter(tag => tag.name.toLowerCase() === query);
    const exactMatch = exactMatches.find(tag => tag.category.toLowerCase() === currentCat);
    if (!tagCategoryChosen && !exactMatch && exactMatches.length === 1) {
      setModalCategory(exactMatches[0].category, false);
      return;
    }

    if (exactMatch) {
      if (dom.tagDetectedBadge) {
        dom.tagDetectedBadge.style.display = 'inline-block';
        dom.tagDetectedBadge.textContent = t('tag_help_existing_in', { category: getCategoryDisplayName(exactMatch.category) });
        dom.tagDetectedBadge.style.borderLeft = `2px solid ${getCategoryColor(exactMatch.category)}`;
      }
    } else {
      if (dom.tagDetectedBadge) {
        dom.tagDetectedBadge.style.display = 'inline-block';
        dom.tagDetectedBadge.textContent = t('tag_help_new_in', { category: getCategoryDisplayName(currentCat) });
        dom.tagDetectedBadge.style.borderLeft = `2px solid ${getCategoryColor(currentCat)}`;
      }
    }

    if (dom.tagSearchHelpTitle) {
      dom.tagSearchHelpTitle.textContent = matchingTags.length > 0
        ? t('tag_help_matching_tags', { count: matchingTags.length })
        : t('tag_help_no_matches');
    }
    if (dom.tagSearchHelpSub) {
      dom.tagSearchHelpSub.textContent = matchingTags.length > 0 ? t('search_help_sub') : t('tag_help_will_create');
    }

    let html = '';
    if (matchingTags.length > 0) {
      html = matchingTags.map(t => {
        const isExact = t.name.toLowerCase() === query;
        return `
          <button type="button" class="tag-badge tag-help-chip ${isExact ? 'active-match' : ''}" data-category="${escapeHtml((t.category || 'keyword').toLowerCase())}" data-tag-name="${escapeHtml(t.name)}" title="Select ${escapeHtml(t.name)}">
            <span class="chip-cat-prefix">${getCategoryDisplayName(t.category)}:</span>
            <strong>${escapeHtml(t.name)}</strong>
            <span class="chip-count">(${t.media_count || 0})</span>
          </button>
        `;
      }).join('');
    }

    if (!exactMatch) {
      const buttonLabel = dom.createTagSubmitBtn ? dom.createTagSubmitBtn.textContent : t('create_tag_btn');
      html += `<div class="tag-help-create-prompt">${t('tag_help_create_prompt_html', {
        button: escapeHtml(buttonLabel),
        name: escapeHtml(dom.tagNameInput.value.trim()),
        category: escapeHtml(getCategoryDisplayName(currentCat))
      })}</div>`;
    }

    dom.tagSearchHelpChips.innerHTML = html;
  }

  // Attach click listeners to chips
  dom.tagSearchHelpChips.querySelectorAll('.tag-help-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      const tagName = chip.getAttribute('data-tag-name');
      const cat = chip.getAttribute('data-category');
      if (tagName && dom.tagNameInput) {
        dom.tagNameInput.value = tagName;
        if (dom.tagModalClearInputBtn) dom.tagModalClearInputBtn.style.display = 'inline-block';
      }
      if (cat) {
        setModalCategory(cat);
      }
      renderModalSearchHelp();
      if (dom.tagNameInput) dom.tagNameInput.focus();
    });
  });
}

export async function submitCreateTag() {
  if (pendingTagModalMode === 'remove') {
    return submitBulkRemoval();
  }
  const name = dom.tagNameInput ? dom.tagNameInput.value.trim() : '';
  if (!name) {
    showToast(t('tag_name_required'), 'error');
    try { alert('Tag name is required'); } catch (_) {}
    return;
  }
  const category = dom.tagCategorySelect ? dom.tagCategorySelect.value : 'keyword';

  if (dom.tagModalApplyToPhotoCheckbox && dom.tagModalApplyToPhotoCheckbox.checked && pendingTagTargetMediaIds.length > 0) {
    try {
      await api.post('/api/media/batch-tags', { ids: pendingTagTargetMediaIds, name, category });
    } catch (e) {
      console.warn('Failed to batch attach tag to photos:', e);
      showToast(t('toast_failed_batch_tags', { error: e.message || 'Server error' }), 'error');
      return;
    }
  } else {
    try {
      await api.post('/api/tags', {
        name,
        category
      });
    } catch (err) {
      if (!err.message || !err.message.includes('already exists')) {
        console.warn('Create tag API notice:', err);
        showToast(t('toast_failed_create_tag', { error: err.message || 'Server error' }), 'error');
        return;
      }
    }
  }

  closeTagModal();
  await loadMetadata();
  expandTagCategory(category);
  updateInspector();
  if (state.activeTab === category) {
    await loadMedia();
  }
}

async function submitBulkRemoval() {
  updateRemoveTagSubmitState();
  if (bulkRemoveBusy || !dom.createTagSubmitBtn || dom.createTagSubmitBtn.disabled) return;
  const action = getBulkRemoveAction();
  setBulkRemoveBusy(true);
  setBulkRemoveStatus(t('batch_remove_working'));

  let result;
  try {
    if (action === 'tag') {
      result = await api.del('/api/media/batch-tags', {
        ids: pendingTagTargetMediaIds,
        tag_id: Number(dom.removeTagSelect.value)
      });
    } else if (action === 'face') {
      result = await clearBulkFaceIdentities(api, pendingRemoveFacePeople.get(dom.removeFacePersonSelect.value));
    } else {
      result = await clearBulkGps(api, pendingGpsPhotoIds);
    }
  } catch (err) {
    setBulkRemoveBusy(false);
    updateBulkRemoveAction();
    dom.createTagSubmitBtn?.focus();
    const message = action === 'tag' ? t('remove_tag_failed') : t('batch_remove_failed');
    console.warn('Bulk removal failed:', err);
    showToast(message, 'error');
    return;
  }

  let refreshFailed = false;
  try {
    await loadMetadata();
    await loadMedia(false, { preserveScroll: true });
    if (action === 'face') {
      await refreshBulkFaceViews([...result.affectedMediaIds, ...result.failedMediaIds, ...result.uncertainMediaIds]);
    }
  } catch (err) {
    refreshFailed = true;
    console.warn('Failed to refresh after bulk removal:', err);
  } finally {
    setBulkRemoveBusy(false);
    closeTagModal();
  }

  if (action === 'tag') {
    const removedCount = Number(result?.removed_count) || 0;
    const failedCount = result?.failed_ids?.length || 0;
    if (failedCount > 0) {
      showToast(t('remove_tag_partial', { removed: removedCount, failed: failedCount }), 'info');
    } else {
      showToast(t('remove_tag_success', { count: removedCount }), 'success');
    }
  } else {
    const { updated, failed, unknown, unattempted } = result;
    const resultLabel = action === 'face' ? 'batch_remove_face_success' : 'batch_remove_gps_success';
    const completed = t(resultLabel, { count: updated });
    if (failed || unknown || unattempted) {
      showToast(t('batch_remove_result', { result: completed, failed, unknown, unattempted }), updated || unknown ? 'warning' : 'error');
    } else {
      showToast(completed, 'success');
    }
  }
  if (refreshFailed) showToast(t('batch_remove_refresh_failed'), 'error');
}

// --- Delete Media Modal ---
export function openDeleteMediaModal(mediaIds) {
  if (deletingMedia || !mediaIds || mediaIds.length === 0) return;
  pendingDeleteMediaIds = mediaIds;
  const count = mediaIds.length;
  if (dom.deleteMediaPromptText) {
    dom.deleteMediaPromptText.textContent = count === 1
      ? t('delete_media_prompt_single')
      : t('delete_media_prompt_multi', { count });
  }
  if (dom.deleteFromDiskCheckbox) {
    dom.deleteFromDiskCheckbox.checked = false;
  }
  if (dom.deleteMediaWarningText) {
    dom.deleteMediaWarningText.textContent = t('delete_media_warning');
    dom.deleteMediaWarningText.style.color = 'var(--text-dim)';
  }
  if (dom.confirmDeleteMediaBtn) {
    dom.confirmDeleteMediaBtn.textContent = t('delete_from_catalog');
  }
  showModal(dom.deleteMediaModal, dom.deleteFromDiskCheckbox || dom.cancelDeleteMediaBtn);
}

export function closeDeleteMediaModal() {
  if (deletingMedia) return;
  hideModal(dom.deleteMediaModal);
  if (dom.deleteFromDiskCheckbox) {
    dom.deleteFromDiskCheckbox.checked = false;
  }
  if (dom.deleteMediaWarningText) {
    dom.deleteMediaWarningText.textContent = t('delete_media_warning');
    dom.deleteMediaWarningText.style.color = 'var(--text-dim)';
  }
  if (dom.confirmDeleteMediaBtn) {
    dom.confirmDeleteMediaBtn.textContent = t('delete_from_catalog');
  }
  pendingDeleteMediaIds = [];
}

export async function submitDeleteMedia() {
  if (deletingMedia) return;
  if (pendingDeleteMediaIds.length === 0) {
    closeDeleteMediaModal();
    return;
  }

  const idsToDelete = [...pendingDeleteMediaIds];
  const deleteFromDisk = !!(dom.deleteFromDiskCheckbox && dom.deleteFromDiskCheckbox.checked);
  const failedIds = new Set();
  const diskDeletedIds = new Set();
  const diskFailedIds = new Set();
  const controls = [
    dom.confirmDeleteMediaBtn, dom.cancelDeleteMediaBtn, dom.closeDeleteMediaModalBtn, dom.deleteFromDiskCheckbox
  ].filter(Boolean);
  deletingMedia = true;
  controls.forEach(control => { control.disabled = true; });
  try {
    const result = await api.post('/api/media/batch-delete', { ids: idsToDelete, delete_from_disk: deleteFromDisk });
    for (const id of result?.failed_ids || []) failedIds.add(Number(id));
    if (deleteFromDisk) {
      const diskIds = result?.disk_deleted_ids ?? (result?.deleted_from_disk === false ? [] : idsToDelete);
      for (const id of diskIds) diskDeletedIds.add(Number(id));
      for (const failure of result?.disk_failures || []) diskFailedIds.add(Number(failure.id));
    }
  } catch (e) {
    if (idsToDelete.length > 25) {
      console.error('Batch delete failed:', e);
      showToast(t('toast_batch_delete_failed', { error: e.message || 'Server error' }), 'error');
      pendingDeleteMediaIds = idsToDelete;
      return;
    }
    for (const id of idsToDelete) {
      try {
        const result = await api.del(`/api/media/${id}${deleteFromDisk ? '?delete_from_disk=true' : ''}`);
        if (deleteFromDisk && result?.deleted_from_disk !== false) diskDeletedIds.add(id);
        if (result?.disk_error) diskFailedIds.add(id);
      } catch (err) {
        console.warn('Failed to delete media', id, err);
        failedIds.add(id);
      }
    }
  } finally {
    deletingMedia = false;
    controls.forEach(control => { control.disabled = false; });
  }

  pendingDeleteMediaIds = [];

  const actuallyDeletedIds = new Set(idsToDelete.filter(id => !failedIds.has(id)));
  if (failedIds.size > 0) {
    showToast(t('toast_photos_not_deleted', { count: failedIds.size }), 'error');
  }
  if (deleteFromDisk) {
    const diskDeletedCount = [...actuallyDeletedIds].filter(id => diskDeletedIds.has(id) && !diskFailedIds.has(id)).length;
    if (diskDeletedCount > 0) {
      showToast(diskDeletedCount === 1 ? t('toast_deleted_photo_disk') : t('toast_deleted_photos_disk', { count: diskDeletedCount }), 'success');
    }
    const incompleteDiskCount = actuallyDeletedIds.size - diskDeletedCount;
    if (incompleteDiskCount > 0) {
      showToast(t('toast_disk_delete_incomplete', { count: incompleteDiskCount }), 'error');
    }
  }

  actuallyDeletedIds.forEach(id => state.selectedIds.delete(id));
  closeDeleteMediaModal();
  if (actuallyDeletedIds.size === 0 || modalLoupeDeleteHandler?.(actuallyDeletedIds)) return;

  await loadMedia();
  await loadMetadata();
  updateBatchBar();
  updateInspector();
}

// --- Delete Tag Modal ---
export function openDeleteTagModal(tag) {
  if (!tag || !dom.deleteTagModal) return;
  if (typeof tag === 'number' || typeof tag === 'string') {
    const found = (state.tags || []).find(t => t.id === tag || t.id === Number(tag));
    pendingDeleteTag = found || { id: tag, name: String(tag) };
  } else {
    pendingDeleteTag = tag;
  }
  const tagName = pendingDeleteTag.name || 'this tag';
  if (dom.deleteTagPromptText) {
    dom.deleteTagPromptText.textContent = t('delete_tag_prompt', { name: tagName });
  }
  if (dom.deleteTagWarningText) {
    dom.deleteTagWarningText.textContent = t('delete_tag_warning');
  }
  showModal(dom.deleteTagModal, dom.cancelDeleteTagBtn || dom.confirmDeleteTagBtn);
}

export function closeDeleteTagModal() {
  hideModal(dom.deleteTagModal);
  pendingDeleteTag = null;
}

export async function submitDeleteTag() {
  if (!pendingDeleteTag) {
    closeDeleteTagModal();
    return;
  }

  const tag = pendingDeleteTag;
  closeDeleteTagModal();

  try {
    await api.del(`/api/tags/${tag.id}`);
    if (state.activeTagIds && state.activeTagIds.has(tag.id)) {
      state.activeTagIds.delete(tag.id);
    } else if (state.activeTagId === tag.id) {
      state.activeTagId = null;
    }
    await loadMetadata();
    loadMedia();
    updateInspector();
    showToast(t('toast_tag_deleted_named', { name: tag.name }), 'info');
  } catch (err) {
    console.error('Failed to delete tag:', err);
    showToast(t('toast_failed_delete_tag', { error: err.message || 'Server error' }), 'error');
  }
}

// --- Change Date (Batch Date) Modal Dialog ---
let pendingBatchDateIds = [];
let batchDateRefTs = null;

export function formatUtcToDatetimeLocal(timestamp) {
  if (timestamp === null || timestamp === undefined || isNaN(timestamp)) return '';
  const d = new Date(timestamp * 1000);
  const yyyy = String(d.getUTCFullYear()).padStart(4, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}T${hh}:${min}`;
}

export function parseDatetimeLocalToUtc(val) {
  if (!val) return null;
  const parts = val.split('T');
  if (parts.length < 1 || !parts[0]) return null;
  const dateParts = parts[0].split('-').map(Number);
  const timeParts = (parts[1] || '00:00').split(':').map(Number);
  const y = dateParts[0];
  const m = dateParts[1];
  const d = dateParts[2];
  const hh = timeParts[0] || 0;
  const min = timeParts[1] || 0;
  const sec = timeParts[2] || 0;
  const ts = Math.floor(Date.UTC(y, m - 1, d, hh, min, sec) / 1000);
  return isNaN(ts) ? null : ts;
}

export function updateBatchDatePreview() {
  if (!dom.batchDatePreview) return;
  const isShiftMode = dom.batchDateModeShift ? dom.batchDateModeShift.checked : true;
  const shiftHours = dom.batchDateShiftHours ? parseFloat(dom.batchDateShiftHours.value) || 0 : 0;
  const inputTs = dom.batchDateInput ? parseDatetimeLocalToUtc(dom.batchDateInput.value) : null;
  const count = pendingBatchDateIds.length;
  const previewPrefix = `<strong>${t('preview_label')}:</strong> `;

  if (isShiftMode) {
    const sign = shiftHours > 0 ? '+' : '';
    const unit = Math.abs(shiftHours) === 1 ? t('hour_singular') : t('hour_plural');
    const formattedShift = `${sign}${shiftHours} ${unit}`;
    const newRefTs = batchDateRefTs ? (batchDateRefTs + Math.round(shiftHours * 3600)) : inputTs;
    const reference = state.mediaItems.find(item => item.id === pendingBatchDateIds[0]);
    const newDateStr = reference?.date_taken ? formatDateTime(newRefTs) : t('no_date_set');

    if (Math.abs(shiftHours) < 0.001) {
      const text = count === 1 ? t('preview_no_shift_single') : t('preview_no_shift_n', { count });
      dom.batchDatePreview.innerHTML = `${previewPrefix}${escapeHtml(text)}`;
    } else {
      const text = t('preview_shift_first', {
        date: newDateStr,
        shift: formattedShift,
        count
      });
      dom.batchDatePreview.innerHTML = `${previewPrefix}${escapeHtml(text)}`;
    }
  } else {
    const targetDateStr = inputTs ? formatDateTime(inputTs) : t('unknown_date');
    const text = t('preview_exact', { count, date: targetDateStr });
    dom.batchDatePreview.innerHTML = `${previewPrefix}${escapeHtml(text)}`;
  }
}

export function onBatchDateInputChange() {
  if (!batchDateRefTs || !dom.batchDateInput) return;
  const newTs = parseDatetimeLocalToUtc(dom.batchDateInput.value);
  if (newTs !== null) {
    const diffHours = (newTs - batchDateRefTs) / 3600;
    if (dom.batchDateShiftHours) {
      dom.batchDateShiftHours.value = (Math.round(diffHours * 100) / 100).toString();
    }
    if (dom.batchDateTimezoneSelect) {
      const match = Array.from(dom.batchDateTimezoneSelect.options).find(opt => parseFloat(opt.value) === diffHours);
      dom.batchDateTimezoneSelect.value = match ? match.value : '0';
    }
  }
  updateBatchDatePreview();
}

export function onBatchDateShiftHoursChange() {
  if (!batchDateRefTs || !dom.batchDateShiftHours) return;
  const shiftHours = parseFloat(dom.batchDateShiftHours.value) || 0;
  const newTs = batchDateRefTs + Math.round(shiftHours * 3600);
  if (dom.batchDateInput) {
    dom.batchDateInput.value = formatUtcToDatetimeLocal(newTs);
  }
  if (dom.batchDateTimezoneSelect) {
    const match = Array.from(dom.batchDateTimezoneSelect.options).find(opt => parseFloat(opt.value) === shiftHours);
    dom.batchDateTimezoneSelect.value = match ? match.value : '0';
  }
  updateBatchDatePreview();
}

export function adjustBatchDateShift(deltaHours) {
  if (!dom.batchDateShiftHours) return;
  const current = parseFloat(dom.batchDateShiftHours.value) || 0;
  dom.batchDateShiftHours.value = (Math.round((current + deltaHours) * 100) / 100).toString();
  onBatchDateShiftHoursChange();
}

export function onBatchDateTimezoneSelectChange() {
  if (!dom.batchDateTimezoneSelect || !dom.batchDateShiftHours) return;
  const offsetHours = parseFloat(dom.batchDateTimezoneSelect.value) || 0;
  dom.batchDateShiftHours.value = offsetHours.toString();
  onBatchDateShiftHoursChange();
}

export function onBatchDateTzCalcChange() {
  if (!dom.batchDateTzFrom || !dom.batchDateTzTo || !dom.batchDateShiftHours) return;
  const fromTz = parseFloat(dom.batchDateTzFrom.value) || 0;
  const toTz = parseFloat(dom.batchDateTzTo.value) || 0;
  const diffHours = toTz - fromTz;
  dom.batchDateShiftHours.value = diffHours.toString();
  if (dom.batchDateTimezoneSelect) {
    const match = Array.from(dom.batchDateTimezoneSelect.options).find(opt => parseFloat(opt.value) === diffHours);
    dom.batchDateTimezoneSelect.value = match ? match.value : '0';
  }
  onBatchDateShiftHoursChange();
}

export function openBatchDateModal(mediaIds = null) {
  if (!dom.batchDateModal) return;

  const ids = (mediaIds && mediaIds.length > 0)
    ? mediaIds
    : Array.from(state.selectedIds);

  if (ids.length === 0) {
    showToast(t('no_photos_selected'), 'info');
    return;
  }

  const selectedItems = state.mediaItems.filter(m => ids.includes(m.id));
  if (selectedItems.length === 0) {
    pendingBatchDateIds = ids;
  } else {
    pendingBatchDateIds = selectedItems.map(m => m.id);
  }

  const count = pendingBatchDateIds.length;
  if (dom.batchDateTargetCount) {
    dom.batchDateTargetCount.textContent = count === 1
      ? t('adjust_date_target_single')
      : t('adjust_date_target_n', { count });
  }

  const firstItem = selectedItems[0] || state.mediaItems.find(m => m.id === pendingBatchDateIds[0]);
  const initialTs = (firstItem && firstItem.date_taken && firstItem.date_taken > 0)
    ? firstItem.date_taken
    : null;

  if (dom.batchDateRefName) {
    dom.batchDateRefName.textContent = firstItem ? (firstItem.file_name || `ID #${firstItem.id}`) : `Photo #${pendingBatchDateIds[0]}`;
  }
  if (dom.batchDateRefOriginal) {
    dom.batchDateRefOriginal.textContent = initialTs ? formatDateTime(initialTs) : t('no_date_set');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  batchDateRefTs = initialTs || nowSec;

  if (dom.batchDateInput) {
    dom.batchDateInput.value = formatUtcToDatetimeLocal(batchDateRefTs);
  }
  if (dom.batchDateShiftHours) {
    dom.batchDateShiftHours.value = '0';
  }
  if (dom.batchDateTimezoneSelect) {
    dom.batchDateTimezoneSelect.value = '0';
  }
  if (dom.batchDateTzFrom) {
    dom.batchDateTzFrom.value = '0';
  }
  if (dom.batchDateTzTo) {
    dom.batchDateTzTo.value = '0';
  }
  if (dom.batchDateModeShift) {
    dom.batchDateModeShift.checked = true;
  }

  updateBatchDatePreview();
  showModal(dom.batchDateModal, dom.batchDateInput);
}

export function closeBatchDateModal() {
  hideModal(dom.batchDateModal);
  pendingBatchDateIds = [];
  batchDateRefTs = null;
}

export async function submitBatchDateChange() {
  if (!pendingBatchDateIds || pendingBatchDateIds.length === 0) {
    closeBatchDateModal();
    return;
  }

  const isShiftMode = dom.batchDateModeShift ? dom.batchDateModeShift.checked : true;
  const shiftHours = dom.batchDateShiftHours ? parseFloat(dom.batchDateShiftHours.value) || 0 : 0;
  const shiftSeconds = Math.round(shiftHours * 3600);

  const inputTs = dom.batchDateInput ? parseDatetimeLocalToUtc(dom.batchDateInput.value) : null;
  if (inputTs === null || isNaN(inputTs)) {
    showToast(t('toast_specify_valid_datetime'), 'error');
    return;
  }

  if (dom.confirmBatchDateBtn) dom.confirmBatchDateBtn.disabled = true;

  try {
    const ids = pendingBatchDateIds;
    const result = await batchUpdateDates(isShiftMode
      ? { ids, shift_seconds: shiftSeconds }
      : { ids, date_taken: inputTs });
    await Promise.all([loadMedia(false, { preserveScroll: true }), loadMetadata()]);
    if (result.failed_ids.length) {
      showToast(t('toast_updated_date_partial', { count: result.updated_count, failed: result.failed_ids.length }), 'error');
    } else {
      showToast(result.updated_count === 1 ? t('toast_updated_date_single') : t('toast_updated_date_count', { count: result.updated_count }), 'success');
    }
    if (pendingBatchDateIds === ids) closeBatchDateModal();
  } catch (err) {
    console.error('Failed to change dates:', err);
    showToast(t('toast_failed_change_dates', { error: err.message || 'Server error' }), 'error');
  } finally {
    if (dom.confirmBatchDateBtn) dom.confirmBatchDateBtn.disabled = false;
  }
}

// --- Move Media Modal Dialog ---
export function openBatchMoveModal(mediaIds = null) {
  if (!dom.batchMoveModal) return;

  const ids = (mediaIds && mediaIds.length > 0)
    ? mediaIds
    : Array.from(state.selectedIds);

  if (ids.length === 0) {
    if (state.lastSelectedId) {
      ids.push(state.lastSelectedId);
    } else {
      showToast(t('no_photos_selected'), 'info');
      return;
    }
  }

  pendingBatchMoveIds = ids;
  const count = ids.length;
  if (dom.batchMoveTargetCount) {
    dom.batchMoveTargetCount.textContent = count === 1
      ? t('move_target_single')
      : t('move_target_n', { count });
  }
  if (dom.batchMoveModalTitle) {
    dom.batchMoveModalTitle.textContent = count === 1
      ? t('move_photo_single')
      : t('move_photo_n');
  }

  if (dom.batchMoveFolderSuggestions && state.allFolders) {
    dom.batchMoveFolderSuggestions.innerHTML = Array.from(state.allFolders)
      .filter(Boolean)
      .map(f => `<option value="${escapeHtml(f)}">`)
      .join('');
  }

  if (dom.batchMovePathInput) {
    dom.batchMovePathInput.value = '';
  }

  showModal(dom.batchMoveModal, dom.batchMovePathInput);
}

export function closeBatchMoveModal() {
  hideModal(dom.batchMoveModal);
  pendingBatchMoveIds = [];
}

export async function submitBatchMove() {
  if (!pendingBatchMoveIds || pendingBatchMoveIds.length === 0) {
    closeBatchMoveModal();
    return;
  }

  const destPath = dom.batchMovePathInput ? dom.batchMovePathInput.value.trim() : '';
  if (!destPath) {
    showToast(t('toast_dest_path_required'), 'error');
    if (dom.batchMovePathInput) dom.batchMovePathInput.focus();
    return;
  }

  if (dom.confirmBatchMoveBtn) dom.confirmBatchMoveBtn.disabled = true;

  try {
    const res = await api.post('/api/media/batch-move', {
      ids: pendingBatchMoveIds,
      destination_path: destPath
    });

    const movedCount = res.moved_count !== undefined ? res.moved_count : 0;
    const failedIds = Array.isArray(res.failed_ids) ? res.failed_ids : [];

    if (movedCount === 0 && failedIds.length > 0) {
      // Move failed: keep modal open, do not reload media, do not clear selection
      const errMsg = (res.errors && res.errors.length > 0) ? `: ${res.errors[0]}` : '';
      showToast(failedIds.length > 1 ? t('toast_failed_move_photos_err', { error: errMsg }) : t('toast_failed_move_photo_err', { error: errMsg }), 'error');
      if (dom.batchMovePathInput) {
        dom.batchMovePathInput.focus();
        dom.batchMovePathInput.select();
      }
      return;
    }

    closeBatchMoveModal();

    const prevScroll = dom.gridScrollContainer ? dom.gridScrollContainer.scrollTop : 0;
    await loadMetadata();
    await loadMedia(false, { preserveScroll: true });
    if (dom.gridScrollContainer) dom.gridScrollContainer.scrollTop = prevScroll;
    updateInspector();

    if (movedCount > 0) {
      showToast(movedCount === 1 ? t('toast_moved_photo_to', { path: destPath }) : t('toast_moved_photos_to', { count: movedCount, path: destPath }), 'success');
    }

    if (failedIds.length > 0) {
      const errMsg = (res.errors && res.errors.length > 0) ? `: ${res.errors[0]}` : '';
      showToast(t('toast_failed_move_n_photos', { count: failedIds.length, error: errMsg }), 'error');
    }
  } catch (err) {
    console.error('Failed to move media:', err);
    showToast(t('toast_failed_move_photos', { error: err.message || 'Server error' }), 'error');
  } finally {
    if (dom.confirmBatchMoveBtn) dom.confirmBatchMoveBtn.disabled = false;
  }
}

export { openDeduplicateModal, closeDeduplicateModal, isDeduplicateOpen } from './deduplicate.js';



async function offerAnalysis(ids) {
  const dialog = document.getElementById('importAnalysis');
  const run = document.getElementById('analysisRun');
  const dismiss = document.getElementById('analysisDismiss');
  const inputs = Array.from(dialog.querySelectorAll('input'));
  const tasks = inputs.map(input => input.value);
  const notes = Object.fromEntries(inputs.map(input =>
    [input.value, input.closest('p').querySelector('small')]));
  const status = task => api.get('/api/' + task + '/status').catch(() => ({}));
  const available = availableTasks(...await Promise.all(tasks.map(status)));
  document.getElementById('analysisTitle').textContent = t('import_analysis_title', { count: ids.length });
  configureChoices(inputs, available, run);
  for (const task of tasks) {
    notes[task].textContent = available[task] ? '' : t('import_analysis_unavailable');
  }

  const close = () => {
    hideModal(dialog);
    run.onclick = dismiss.onclick = dialog.onkeydown = null;
  };
  dismiss.textContent = t('import_analysis_skip');
  dismiss.disabled = false;
  dismiss.onclick = close;
  dialog.onkeydown = event => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      dismiss.click();
    }
  };
  run.hidden = false;
  run.onclick = async () => {
    const selected = inputs.filter(input => input.checked).map(input => input.value);
    const controller = new AbortController();
    run.disabled = true;
    run.hidden = true;
    inputs.forEach(input => { input.disabled = true; });
    dismiss.textContent = t('cancel');
    dismiss.onclick = () => {
      dismiss.disabled = true;
      controller.abort();
    };
    dismiss.focus();
    for (const task of selected) notes[task].textContent = t('import_analysis_pending');
    const prefixes = { semantic: 'semantic_job', faces: 'face_job', 'smart-tags': 'smart_tags_job' };
    let faceOffset = 0;
    let faceMessage = '';
    await runTasks(ids, selected, async (task, batch) => {
      if (controller.signal.aborted) return false;
      const prefix = prefixes[task];
      const key = prefix + (task === 'smart-tags' ? '_' : '_state_');
      let latest;
      const report = job => {
        latest = job;
        const range = task === 'faces' && ids.length > 1000
          ? (faceOffset + 1) + '–' + (faceOffset + batch.length) + ' / ' + ids.length + ' · ' : '';
        const counts = job.total ? ' ' + t(prefix + '_counts', job) : '';
        notes[task].textContent = range + t(key + job.state) + counts;
      };
      report({ state: 'running' });
      try {
        const job = await submitJob(api, task, batch, controller.signal, report);
        if (task === 'faces') {
          faceOffset += batch.length;
          if (job.state !== 'completed') faceMessage = t(key + job.state);
          return job;
        }
        return job.state === 'completed' && !controller.signal.aborted;
      } catch (error) {
        await status(task);
        const rejected = !latest.id && error.status >= 400 && error.status < 500;
        notes[task].textContent = rejected
          ? t(key + 'failed') + ' ' + error.message : t('import_analysis_unknown');
        if (task === 'faces') {
          faceMessage = notes.faces.textContent;
          if (!rejected) return { ...latest, state: 'unknown' };
        }
        return false;
      }
    }, totals => {
      notes.faces.textContent = [faceMessage, t('import_face_summary', totals)].filter(Boolean).join(' · ');
    });
    dismiss.disabled = false;
    dismiss.textContent = t('close');
    dismiss.onclick = close;
    dismiss.focus();
    await Promise.allSettled([checkSemanticStatus(), refreshFaceStatus({ autoOpen: false }), loadMetadata(), loadMedia()]);
  };
  showModal(dialog, dismiss);
}
