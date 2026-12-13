/**
 * IMAGINE Photo Organizer - Category View (People, Places, Events)
 * Photoshop Elements Organizer style grid views and tag selection drilldown.
 */

import { state } from './state.js';
import { dom } from './dom.js';
import { escapeHtml, api } from './api.js';
import { t } from './i18n.js';
import { icon } from './icons.js';
import { enterAlbumOrderMode, clearTimelineSelection } from './media-params.js';
import { saveActiveTagIdsPreference } from './persistence.js';
import { clearCardMap } from './media-cards.js';
import { cancelMapMove } from './map-view.js';
import { timelinePeriodContainsMonth } from './timeline-range.js';

const TIMELINE_TAG_FIELDS = new Map([
  ['events', 'event_tag_ids'],
  ['places', 'place_tag_ids'],
]);

let categoryActionHooks = {
  updateSidebarActive: () => {},
  updateInspectorCoverAction: () => {},
  loadMedia: () => {},
  updateFilterLabel: () => {},
  openTagModal: () => {},
  openAlbumModal: () => {},
};

export function setCategoryViewActionHooks(hooks) {
  categoryActionHooks = { ...categoryActionHooks, ...hooks };
}

export function getCategoryConfig(cat) {
  const c = (cat || 'people').toLowerCase();
  if (c === 'places') {
    return {
      category: 'places',
      title: t('tab_places'),
      singular: t('place_singular'),
      plural: t('place_plural'),
      addLabel: t('add_place'),
      emptyTitle: t('no_places_found'),
      emptyText: t('tag_places_prompt'),
      timelineEmptyText: t('places_timeline_empty'),
      iconSvg: icon('map-pin', { width: 48, height: 48, strokeWidth: 1.5 }),
      thumbPlaceholderSvg: icon('map-pin', { width: 36, height: 36, strokeWidth: 1.5 })
    };
  }
  if (c === 'events') {
    return {
      category: 'events',
      title: t('tab_events'),
      singular: t('event_singular'),
      plural: t('event_plural'),
      addLabel: t('add_event'),
      emptyTitle: t('no_events_found'),
      emptyText: t('tag_events_prompt'),
      timelineEmptyText: t('events_timeline_empty'),
      iconSvg: icon('calendar', { width: 48, height: 48, strokeWidth: 1.5 }),
      thumbPlaceholderSvg: icon('calendar', { width: 36, height: 36, strokeWidth: 1.5 })
    };
  }
  if (c === 'albums') {
    return {
      category: 'albums',
      title: t('tab_albums'),
      singular: t('album_singular'),
      plural: t('album_plural'),
      addLabel: t('add_album'),
      emptyTitle: t('no_albums_found'),
      emptyText: t('create_albums_prompt'),
      iconSvg: icon('book', { width: 48, height: 48, strokeWidth: 1.5 }),
      thumbPlaceholderSvg: icon('book', { width: 36, height: 36, strokeWidth: 1.5 })
    };
  }
  // Default: People
  return {
    category: 'people',
    title: t('tab_people'),
    singular: t('person_singular'),
    plural: t('person_plural'),
    addLabel: t('add_person'),
    emptyTitle: t('no_people_found'),
    emptyText: t('tag_people_prompt'),
    iconSvg: icon('users', { width: 48, height: 48, strokeWidth: 1.5 }),
    thumbPlaceholderSvg: icon('users', { width: 36, height: 36, strokeWidth: 1.5 })
  };
}

export function getTagCoverUrl(tag) {
  if (tag.cover_hash) {
    return `/api/thumbnails/${encodeURIComponent(tag.cover_hash)}/256`;
  }
  if (tag.cover_media_id) {
    return `/api/photos/${tag.cover_media_id}/original`;
  }
  // Fallback: search in state.mediaItems (prefer photos over videos/audio)
  const matchingPhoto = (state.mediaItems || []).find(m =>
    (!m.media_type || m.media_type === 'photo') &&
    m.tags && m.tags.some(t => t.id === tag.id || (t.name && tag.name && t.name.toLowerCase() === tag.name.toLowerCase()))
  );
  const matching = matchingPhoto || (state.mediaItems || []).find(m =>
    m.tags && m.tags.some(t => t.id === tag.id || (t.name && tag.name && t.name.toLowerCase() === tag.name.toLowerCase()))
  );
  if (matching) {
    if (matching.content_hash) {
      return `/api/thumbnails/${encodeURIComponent(matching.content_hash)}/256`;
    }
    return `/api/photos/${matching.id}/original`;
  }
  return null;
}

export const albumCoverCache = new Map();
const albumCoverInFlight = new Map();

function getAlbumCoverKey(album) {
  if (typeof album === 'object' && album !== null) {
    return `${album.id}:${album.item_count || 0}`;
  }
  return String(album);
}

export function getAlbumCoverUrl(album) {
  if (album.cover_hash) {
    return `/api/thumbnails/${encodeURIComponent(album.cover_hash)}/256`;
  }
  if (album.cover_media_id) {
    return `/api/photos/${album.cover_media_id}/original`;
  }
  const cacheKey = getAlbumCoverKey(album);
  if (albumCoverCache.has(cacheKey)) {
    return albumCoverCache.get(cacheKey);
  }
  return null;
}

export async function fetchAlbumCover(album) {
  const albumId = typeof album === 'object' && album !== null ? album.id : album;
  const cacheKey = getAlbumCoverKey(album);
  if (albumCoverCache.has(cacheKey)) {
    return albumCoverCache.get(cacheKey);
  }
  if (albumCoverInFlight.has(cacheKey)) {
    return albumCoverInFlight.get(cacheKey);
  }
  const promise = (async () => {
    try {
      const res = await api.get(`/api/media?album_id=${albumId}&limit=1`);
      const items = res && res.items ? res.items : (Array.isArray(res) ? res : []);
      const item = items[0];
      if (item) {
        const url = item.content_hash
          ? `/api/thumbnails/${encodeURIComponent(item.content_hash)}/256`
          : `/api/photos/${item.id}/original`;
        if (albumCoverCache.size >= 200) {
          albumCoverCache.delete(albumCoverCache.keys().next().value);
        }
        albumCoverCache.set(cacheKey, url);
        return url;
      }
      if (albumCoverCache.size >= 200) {
        albumCoverCache.delete(albumCoverCache.keys().next().value);
      }
      albumCoverCache.set(cacheKey, null);
    } catch (_) {
      // Transient failure: do not cache null so it can be retried
    } finally {
      albumCoverInFlight.delete(cacheKey);
    }
    return null;
  })();
  albumCoverInFlight.set(cacheKey, promise);
  return promise;
}

export const DEFAULT_CATEGORY_SORTS = {
  people: 'count-desc',
  places: 'name-asc',
  events: 'last_date-desc',
  albums: 'name-asc'
};

export function getCategorySort(category) {
  const cat = (category || state.activeTab || 'people').toLowerCase();
  if (state.categorySort && state.categorySort[cat]) {
    return state.categorySort[cat];
  }
  try {
    const saved = localStorage.getItem(`imagine_category_sort_${cat}`);
    if (saved) return saved;
  } catch (_) {}
  return DEFAULT_CATEGORY_SORTS[cat] || 'name-asc';
}

export function setCategorySort(category, sortKey) {
  const cat = (category || state.activeTab || 'people').toLowerCase();
  if (!state.categorySort) {
    state.categorySort = { ...DEFAULT_CATEGORY_SORTS };
  }
  state.categorySort[cat] = sortKey;
  try {
    localStorage.setItem(`imagine_category_sort_${cat}`, sortKey);
  } catch (_) {}
}

export function getTagDates(tag) {
  let first = (tag.first_date != null && Number.isFinite(Number(tag.first_date)) && Number(tag.first_date) > 0)
    ? Number(tag.first_date)
    : null;
  let last = (tag.last_date != null && Number.isFinite(Number(tag.last_date)) && Number(tag.last_date) > 0)
    ? Number(tag.last_date)
    : null;

  // Fallback to inspecting state.mediaItems if first or last is missing
  if ((first === null || last === null) && Array.isArray(state.mediaItems) && state.mediaItems.length > 0) {
    const matching = state.mediaItems.filter(m =>
      m.tags && m.tags.some(t => t.id === tag.id || (t.name && tag.name && t.name.toLowerCase() === tag.name.toLowerCase()))
    );
    for (const m of matching) {
      const dt = m.date_taken || m.created_at || m.file_modified_time;
      if (dt && Number.isFinite(dt) && dt > 0) {
        if (first === null || dt < first) first = dt;
        if (last === null || dt > last) last = dt;
      }
    }
  }

  return { firstDate: first, lastDate: last };
}

export function getAlbumDates(album) {
  let created = (album.created_at != null && Number.isFinite(Number(album.created_at)) && Number(album.created_at) > 0)
    ? Number(album.created_at)
    : null;
  return { firstDate: created, lastDate: created };
}

export function sortCategoryItems(items, sortKey, isAlbum = false) {
  const mapped = items.map(item => {
    const dates = isAlbum ? getAlbumDates(item) : getTagDates(item);
    return {
      raw: item,
      firstDate: dates.firstDate,
      lastDate: dates.lastDate,
      count: Number(isAlbum ? item.item_count : item.media_count) || 0,
      name: String(item.name || '')
    };
  });

  mapped.sort((a, b) => {
    switch (sortKey) {
      case 'date':
      case 'date-desc':
      case 'last_date-desc':
      case 'last_date_desc':
      case 'date_last_desc': {
        if (a.lastDate !== null && b.lastDate !== null) {
          if (b.lastDate !== a.lastDate) return b.lastDate - a.lastDate;
        } else if (a.lastDate !== null) {
          return -1;
        } else if (b.lastDate !== null) {
          return 1;
        }
        return a.name.localeCompare(b.name);
      }
      case 'last_date-asc':
      case 'last_date_asc':
      case 'date_last_asc': {
        if (a.lastDate !== null && b.lastDate !== null) {
          if (a.lastDate !== b.lastDate) return a.lastDate - b.lastDate;
        } else if (a.lastDate !== null) {
          return -1;
        } else if (b.lastDate !== null) {
          return 1;
        }
        return a.name.localeCompare(b.name);
      }
      case 'first_date-desc':
      case 'first_date_desc':
      case 'date_first_desc': {
        if (a.firstDate !== null && b.firstDate !== null) {
          if (b.firstDate !== a.firstDate) return b.firstDate - a.firstDate;
        } else if (a.firstDate !== null) {
          return -1;
        } else if (b.firstDate !== null) {
          return 1;
        }
        return a.name.localeCompare(b.name);
      }
      case 'date-asc':
      case 'first_date-asc':
      case 'first_date_asc':
      case 'date_first_asc': {
        if (a.firstDate !== null && b.firstDate !== null) {
          if (a.firstDate !== b.firstDate) return a.firstDate - b.firstDate;
        } else if (a.firstDate !== null) {
          return -1;
        } else if (b.firstDate !== null) {
          return 1;
        }
        return a.name.localeCompare(b.name);
      }
      case 'count-desc':
      case 'count_desc':
      case 'images-desc': {
        if (b.count !== a.count) return b.count - a.count;
        return a.name.localeCompare(b.name);
      }
      case 'count-asc':
      case 'count_asc':
      case 'images-asc': {
        if (a.count !== b.count) return a.count - b.count;
        return a.name.localeCompare(b.name);
      }
      case 'name-desc':
      case 'name_desc': {
        return b.name.localeCompare(a.name);
      }
      case 'name-asc':
      case 'name_asc':
      default: {
        return a.name.localeCompare(b.name);
      }
    }
  });

  for (let i = 0; i < mapped.length; i++) {
    items[i] = mapped[i].raw;
  }
  return items;
}

export function sortCategoryTags(tags, sortKey) {
  return sortCategoryItems(tags, sortKey, false);
}

export function renderCategoryView(category) {
  if (!dom.categoryViewContainer || !dom.categoryCardsGrid) return;
  categoryActionHooks.updateInspectorCoverAction();

  const cat = (category || state.activeTab || 'people').toLowerCase();
  const config = getCategoryConfig(cat);
  const isAlbum = cat === 'albums';

  const facePeopleActions = document.getElementById('facePeopleActions');
  if (facePeopleActions) facePeopleActions.style.display = cat === 'people' ? 'flex' : 'none';

  // Switch display containers and toolbars
  dom.categoryViewContainer.style.display = 'flex';
  dom.categoryViewContainer.scrollTop = 0;
  dom.categoryViewContainer.scrollLeft = 0;
  if (dom.contentToolbar) dom.contentToolbar.style.display = 'none';
  if (dom.categoryToolbar) dom.categoryToolbar.style.display = 'flex';
  if (dom.gridScrollContainer) dom.gridScrollContainer.style.display = 'none';
  cancelMapMove();
  if (dom.mapViewContainer) dom.mapViewContainer.style.display = 'none';
  if (dom.emptyState) dom.emptyState.style.display = 'none';
  if (dom.categoryBackBtn) dom.categoryBackBtn.style.display = 'none';
  if (dom.mediaGrid) {
    dom.mediaGrid.innerHTML = '';
    clearCardMap();
  }

  // Filter items by category (albums vs tags)
  let items = isAlbum
    ? [...(state.albums || [])]
    : (state.tags || []).filter(t => (t.category || 'keyword').toLowerCase() === cat);

  const timelineTagField = TIMELINE_TAG_FIELDS.get(cat);
  const timelinePeriod = timelineTagField ? state.activeTimelinePeriod : null;
  if (timelinePeriod) {
    const matchingTagIds = new Set(state.timelineData
      .filter(({ year, month }) => timelinePeriodContainsMonth(timelinePeriod, year, month))
      .flatMap(entry => entry[timelineTagField] ?? []));
    items = items.filter(item => matchingTagIds.has(item.id));
  }

  // Search query filtering
  if (state.searchText) {
    const q = state.searchText.toLowerCase().trim();
    items = items.filter(t => (t.name || '').toLowerCase().includes(q));
  }

  // Update combobox selection to reflect active sort for this category
  const currentSort = getCategorySort(cat);
  if (dom.categorySortSelect && dom.categorySortSelect.value !== currentSort) {
    dom.categorySortSelect.value = currentSort;
  }

  // Sort items using active sort
  sortCategoryItems(items, currentSort, isAlbum);

  // Update header labels
  if (dom.categoryViewTitle) {
    dom.categoryViewTitle.textContent = config.title;
  }
  if (dom.categoryViewSubtitle) {
    dom.categoryViewSubtitle.textContent = `${items.length} ${items.length === 1 ? config.singular : config.plural}`;
  }
  if (dom.categoryAddBtnLabel) {
    dom.categoryAddBtnLabel.textContent = config.addLabel;
  }

  // If no items found
  if (items.length === 0) {
    if (dom.categoryCardsGrid) {
      dom.categoryCardsGrid.innerHTML = '';
      dom.categoryCardsGrid.style.display = 'none';
    }
    if (dom.categoryEmptyState) {
      dom.categoryEmptyState.style.display = 'flex';
      if (dom.categoryEmptyIcon) dom.categoryEmptyIcon.innerHTML = config.iconSvg;
      if (dom.categoryEmptyTitle) dom.categoryEmptyTitle.textContent = config.emptyTitle;
      if (dom.categoryEmptyText) {
        dom.categoryEmptyText.textContent = timelinePeriod ? config.timelineEmptyText : config.emptyText;
      }
      if (dom.categoryEmptyActionBtn) {
        dom.categoryEmptyActionBtn.hidden = Boolean(timelinePeriod);
        dom.categoryEmptyActionBtn.textContent = config.addLabel;
      }
    }
    return;
  }

  // Items exist: hide empty state, populate grid
  if (dom.categoryEmptyState) {
    dom.categoryEmptyState.style.display = 'none';
  }
  dom.categoryCardsGrid.style.display = 'grid';
  dom.categoryCardsGrid.innerHTML = '';

  items.forEach(item => {
    const card = document.createElement('div');
    card.className = 'category-card-item';
    card.dataset.id = String(item.id);
    card.dataset.category = cat;
    card.tabIndex = 0;
    card.setAttribute('role', 'button');

    const safeName = escapeHtml(item.name || 'Unnamed');
    const count = isAlbum ? (item.item_count || 0) : (item.media_count || 0);
    const photoNoun = count === 1 ? t('photo_singular') : t('photo_plural');
    const countText = `${count} ${photoNoun}`;
    card.setAttribute('aria-label', `${item.name} (${countText})`);

    const coverUrl = isAlbum ? getAlbumCoverUrl(item) : getTagCoverUrl(item);

    card.innerHTML = `
      <div class="category-card-thumb-wrapper">
        ${coverUrl ? `<img src="${escapeHtml(coverUrl)}" alt="${safeName}" class="category-card-thumb" loading="lazy">` : ''}
        <div class="category-card-placeholder" style="${coverUrl ? 'display:none;' : ''}">
          ${config.thumbPlaceholderSvg}
        </div>
        <span class="category-card-badge">${countText}</span>
      </div>
      <div class="category-card-footer">
        <span class="category-card-name" title="${safeName}">${safeName}</span>
      </div>
    `;

    // Handle image fallback on loading error
    const img = card.querySelector('.category-card-thumb');
    if (img) {
      img.addEventListener('error', () => {
        img.style.display = 'none';
        const placeholder = card.querySelector('.category-card-placeholder');
        if (placeholder) placeholder.style.display = 'flex';
      });
    }

    // Dynamic cover loading for albums without explicit cover
    if (isAlbum && count > 0 && !coverUrl) {
      fetchAlbumCover(item).then(url => {
        if (!url || card.dataset.id !== String(item.id)) return;
        const placeholder = card.querySelector('.category-card-placeholder');
        let cardImg = card.querySelector('.category-card-thumb');
        if (!cardImg) {
          cardImg = document.createElement('img');
          cardImg.className = 'category-card-thumb';
          cardImg.alt = safeName;
          cardImg.loading = 'lazy';
          cardImg.addEventListener('error', () => {
            cardImg.style.display = 'none';
            if (placeholder) placeholder.style.display = 'flex';
          });
          const wrapper = card.querySelector('.category-card-thumb-wrapper');
          if (wrapper) wrapper.prepend(cardImg);
        }
        cardImg.src = url;
        cardImg.style.display = 'block';
        if (placeholder) placeholder.style.display = 'none';
      }).catch(() => {});
    }

    // Click handler: select category item / album and show its photos
    card.addEventListener('click', () => {
      if (isAlbum) {
        selectCategoryAlbum(item);
      } else {
        selectCategoryItem(item);
      }
    });

    // Keyboard accessibility
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (isAlbum) {
          selectCategoryAlbum(item);
        } else {
          selectCategoryItem(item);
        }
      }
    });

    dom.categoryCardsGrid.appendChild(card);
  });
}

export function selectCategoryAlbum(album) {
  if (!album) return;

  state.activeAlbumId = album.id;
  enterAlbumOrderMode();
  state.activeTagIds.clear();
  saveActiveTagIdsPreference(state.activeTagIds);
  state.activeFolders.clear();
  clearTimelineSelection();
  state.activeMediaType = 'all';
  state.activeStatusFilter = null;
  state.activeLastImported = false;

  // Clear previous grid contents immediately so previous photos don't flash
  if (dom.mediaGrid) {
    dom.mediaGrid.innerHTML = '';
    clearCardMap();
  }
  if (dom.emptyState) dom.emptyState.style.display = 'none';

  // Transition from category view to photo grid / map
  if (dom.categoryViewContainer) dom.categoryViewContainer.style.display = 'none';
  if (dom.categoryToolbar) dom.categoryToolbar.style.display = 'none';
  if (dom.contentToolbar) dom.contentToolbar.style.display = 'flex';
  if (state.viewMode === 'map') {
    if (dom.gridScrollContainer) dom.gridScrollContainer.style.display = 'none';
    if (dom.mapViewContainer) dom.mapViewContainer.style.display = 'flex';
  } else {
    if (dom.gridScrollContainer) {
      dom.gridScrollContainer.style.display = 'block';
      dom.gridScrollContainer.scrollTop = 0;
      dom.gridScrollContainer.scrollLeft = 0;
    }
    if (dom.mapViewContainer) dom.mapViewContainer.style.display = 'none';
  }

  categoryActionHooks.updateSidebarActive();
  categoryActionHooks.updateFilterLabel();
  categoryActionHooks.loadMedia();
}

export function selectCategoryItem(tag) {
  if (!tag) return;

  state.activeTagIds.clear();
  saveActiveTagIdsPreference(state.activeTagIds);
  state.activeTagIds.add(Number(tag.id));
  state.activeFolders.clear();
  if (!TIMELINE_TAG_FIELDS.has(state.activeTab)) clearTimelineSelection();
  state.activeAlbumId = null;
  state.activeMediaType = 'all';
  state.activeStatusFilter = null;
  state.activeLastImported = false;
  saveActiveTagIdsPreference(state.activeTagIds);

  // Clear previous grid contents immediately so previous person's photos don't flash
  if (dom.mediaGrid) {
    dom.mediaGrid.innerHTML = '';
    clearCardMap();
  }
  if (dom.emptyState) dom.emptyState.style.display = 'none';

  // Transition from category view to photo grid / map
  if (dom.categoryViewContainer) dom.categoryViewContainer.style.display = 'none';
  if (dom.categoryToolbar) dom.categoryToolbar.style.display = 'none';
  if (dom.contentToolbar) dom.contentToolbar.style.display = 'flex';
  if (state.viewMode === 'map') {
    if (dom.gridScrollContainer) dom.gridScrollContainer.style.display = 'none';
    if (dom.mapViewContainer) dom.mapViewContainer.style.display = 'flex';
  } else {
    if (dom.gridScrollContainer) {
      dom.gridScrollContainer.style.display = 'block';
      dom.gridScrollContainer.scrollTop = 0;
      dom.gridScrollContainer.scrollLeft = 0;
    }
    if (dom.mapViewContainer) dom.mapViewContainer.style.display = 'none';
  }

  categoryActionHooks.updateSidebarActive();
  categoryActionHooks.updateFilterLabel();
  categoryActionHooks.loadMedia();
}

export function navigateBackToCategory() {
  state.activeTagIds.clear();
  saveActiveTagIdsPreference(state.activeTagIds);
  state.activeFolders.clear();
  state.activeAlbumId = null;
  saveActiveTagIdsPreference(state.activeTagIds);
  if (dom.mediaGrid) {
    dom.mediaGrid.innerHTML = '';
    clearCardMap();
  }
  if (dom.emptyState) dom.emptyState.style.display = 'none';
  categoryActionHooks.updateSidebarActive();
  categoryActionHooks.updateFilterLabel();
  renderCategoryView();
}

let categoryViewInitialized = false;

export function initCategoryView() {
  if (categoryViewInitialized) return;
  categoryViewInitialized = true;
  if (dom.categoryBackBtn) {
    dom.categoryBackBtn.addEventListener('click', () => {
      navigateBackToCategory();
    });
  }

  if (dom.categoryAddBtn) {
    dom.categoryAddBtn.addEventListener('click', () => {
      if (state.activeTab === 'albums') {
        categoryActionHooks.openAlbumModal();
      } else {
        categoryActionHooks.openTagModal();
      }
    });
  }

  if (dom.categoryEmptyActionBtn) {
    dom.categoryEmptyActionBtn.addEventListener('click', () => {
      if (state.activeTab === 'albums') {
        categoryActionHooks.openAlbumModal();
      } else {
        categoryActionHooks.openTagModal();
      }
    });
  }

  if (dom.categorySortSelect) {
    dom.categorySortSelect.addEventListener('change', (e) => {
      const val = e.target.value;
      const cat = (state.activeTab || 'people').toLowerCase();
      setCategorySort(cat, val);
      renderCategoryView(cat);
    });
  }
}
