#pragma once

#include "imagine/core/importer.hpp"

namespace imagine::server {

struct FallbackImportState {
    std::mutex mutex;
    core::ImportProgress progress;
    std::atomic<bool> isImporting{false};

    void begin() {
        std::lock_guard lock(mutex);
        progress = core::ImportProgress{};
        isImporting.store(true);
    }
};

} // namespace imagine::server
