#include "imagine/core/importer.hpp"
#include "imagine/core/import_tags.hpp"
#include "imagine/metadata/hasher.hpp"
#include "imagine/metadata/exif_reader.hpp"
#include "imagine/metadata/media_reader.hpp"
#include "imagine/thumbnail/generator.hpp"
#include "imagine/common/logger.hpp"
#include <fstream>
#include <filesystem>
#include <chrono>
#include <cctype>
#include <exception>

namespace imagine::core {

namespace {

void applyGpsPlaceTagsBestEffort(db::CatalogDb& db, const MediaItem& item) {
    if (item.id <= 0) {
        return;
    }
    try {
        const Status status = db.applyGpsPlaceTags(
            item.id, item.exif.has_gps, item.exif.latitude, item.exif.longitude);
        if (!status.isOk()) {
            IMAGINE_LOG_WARN("Failed to apply GPS place tags for " + item.file_path + ": " + status.message());
        }
    } catch (const std::exception& e) {
        IMAGINE_LOG_WARN("GPS place tagging threw for " + item.file_path + ": " + e.what());
    } catch (...) {
        IMAGINE_LOG_WARN("GPS place tagging threw an unknown exception for " + item.file_path);
    }
}

} // namespace

void to_json(nlohmann::json& j, const ImportProgress& p) {
    j = nlohmann::json{
        {"total_files", p.total_files.load()},
        {"processed_files", p.processed_files.load()},
        {"imported_files", p.imported_files.load()},
        {"skipped_files", p.skipped_files.load()},
        {"failed_files", p.failed_files.load()},
        {"cancelled_files", p.cancelled_files.load()},
        {"current_file", sanitizeUtf8(p.current_file)},
        {"new_photo_ids", p.new_photo_ids},
        {"is_running", p.is_running}
    };
}

void from_json(const nlohmann::json& j, ImportProgress& p) {
    if (j.contains("total_files") && j["total_files"].is_number()) {
        p.total_files.store(j["total_files"].get<int64_t>());
    }
    if (j.contains("processed_files") && j["processed_files"].is_number()) {
        p.processed_files.store(j["processed_files"].get<int64_t>());
    }
    if (j.contains("imported_files") && j["imported_files"].is_number()) {
        p.imported_files.store(j["imported_files"].get<int64_t>());
    }
    if (j.contains("skipped_files") && j["skipped_files"].is_number()) {
        p.skipped_files.store(j["skipped_files"].get<int64_t>());
    }
    if (j.contains("failed_files") && j["failed_files"].is_number()) {
        p.failed_files.store(j["failed_files"].get<int64_t>());
    }
    if (j.contains("cancelled_files") && j["cancelled_files"].is_number()) {
        p.cancelled_files.store(j["cancelled_files"].get<int64_t>());
    }
    if (j.contains("current_file") && j["current_file"].is_string()) {
        p.current_file = j["current_file"].get<std::string>();
    }
    if (j.contains("is_running") && j["is_running"].is_boolean()) {
        p.is_running = j["is_running"].get<bool>();
    }
}

Importer::Importer(db::CatalogDb& db, thumbnail::Cache& cache, concurrency::ThreadPool* pool, std::string photosDir)
    : db_(db), cache_(cache), pool_(pool), photosDir_(std::move(photosDir)) {}

bool Importer::isInsideRootDir(const std::filesystem::path& target, const std::filesystem::path& rootDir) {
    if (rootDir.empty() || target.empty()) {
        return false;
    }
    std::error_code ec;
    auto canTarget = stripExtendedPrefix(target).lexically_normal();
    auto canRoot = stripExtendedPrefix(rootDir).lexically_normal();

    auto rel = canTarget.lexically_relative(canRoot);
    if (!rel.empty()) {
        std::string relStr = pathToUtf8(rel);
        std::replace(relStr.begin(), relStr.end(), '\\', '/');
        if (!relStr.empty() && relStr != "." && relStr != ".." && relStr.rfind("../", 0) != 0) {
            return true;
        }
    }

    canTarget = stripExtendedPrefix(std::filesystem::weakly_canonical(target, ec));
    if (ec) canTarget = stripExtendedPrefix(target).lexically_normal();
    canRoot = stripExtendedPrefix(std::filesystem::weakly_canonical(rootDir, ec));
    if (ec) canRoot = stripExtendedPrefix(rootDir).lexically_normal();

    rel = std::filesystem::relative(canTarget, canRoot, ec);
    if (!ec && !rel.empty()) {
        std::string relStr = pathToUtf8(rel);
        std::replace(relStr.begin(), relStr.end(), '\\', '/');
        if (!relStr.empty() && relStr != "." && relStr != ".." && relStr.rfind("../", 0) != 0) {
            return true;
        }
    }

#if defined(_WIN32)
    std::string sTarget = pathToUtf8(canTarget);
    std::replace(sTarget.begin(), sTarget.end(), '\\', '/');
    std::string sRoot = pathToUtf8(canRoot);
    std::replace(sRoot.begin(), sRoot.end(), '\\', '/');
    while (sTarget.size() > 1 && sTarget.back() == '/') sTarget.pop_back();
    while (sRoot.size() > 1 && sRoot.back() == '/') sRoot.pop_back();
    auto toLower = [](std::string s) {
        for (char& c : s) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
        return s;
    };
    std::string lTarget = toLower(sTarget);
    std::string lRoot = toLower(sRoot);
    if (lTarget.size() > lRoot.size() && lTarget.rfind(lRoot + "/", 0) == 0) {
        return true;
    }
#endif
    return false;
}

std::string Importer::toRelativePath(const std::filesystem::path& fullPath, const std::filesystem::path& baseDir) {
    auto toGeneric = [](const std::filesystem::path& p) -> std::string {
        std::string s = pathToUtf8(stripExtendedPrefix(p).lexically_normal());
        std::replace(s.begin(), s.end(), '\\', '/');
        return s;
    };

    if (baseDir.empty()) {
        return toGeneric(fullPath);
    }
    std::error_code ec;
    auto canTarget = stripExtendedPrefix(fullPath).lexically_normal();
    auto canRoot = stripExtendedPrefix(baseDir).lexically_normal();

    auto rel = canTarget.lexically_relative(canRoot);
    if (!rel.empty()) {
        std::string relStr = pathToUtf8(rel);
        std::replace(relStr.begin(), relStr.end(), '\\', '/');
        if (relStr != ".." && relStr.rfind("../", 0) != 0) {
            return relStr;
        }
    }

    canTarget = stripExtendedPrefix(std::filesystem::weakly_canonical(fullPath, ec));
    if (ec) canTarget = stripExtendedPrefix(fullPath).lexically_normal();
    canRoot = stripExtendedPrefix(std::filesystem::weakly_canonical(baseDir, ec));
    if (ec) canRoot = stripExtendedPrefix(baseDir).lexically_normal();

    rel = std::filesystem::relative(canTarget, canRoot, ec);
    if (!ec && !rel.empty()) {
        std::string relStr = pathToUtf8(rel);
        std::replace(relStr.begin(), relStr.end(), '\\', '/');
        if (relStr.rfind("../", 0) != 0 && relStr != "..") {
            return relStr;
        }
    }

#if defined(_WIN32)
    std::string sTarget = pathToUtf8(canTarget);
    std::replace(sTarget.begin(), sTarget.end(), '\\', '/');
    std::string sRoot = pathToUtf8(canRoot);
    std::replace(sRoot.begin(), sRoot.end(), '\\', '/');
    while (sRoot.size() > 1 && sRoot.back() == '/') sRoot.pop_back();
    auto toLower = [](std::string s) {
        for (char& c : s) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
        return s;
    };
    std::string lTarget = toLower(sTarget);
    std::string lRoot = toLower(sRoot);
    if (lTarget.size() > lRoot.size() && lTarget.rfind(lRoot + "/", 0) == 0) {
        return sTarget.substr(sRoot.size() + 1);
    }
#endif

    return toGeneric(fullPath);
}

bool Importer::isSupportedExtension(const std::string& path) {
    return metadata::MediaReader::isSupportedExtension(path);
}

std::string Importer::normalizePath(const std::string& path) {
    std::error_code ec;
    auto p = pathFromUtf8(path);
    // Preserve symlink rejection: do not follow or normalize symlink paths
    if (std::filesystem::is_symlink(std::filesystem::symlink_status(p, ec))) {
        return path;
    }
    auto absolute = std::filesystem::absolute(p, ec);
    if (ec) absolute = p;
    auto weakly = std::filesystem::weakly_canonical(absolute, ec);
    if (!ec) {
        return pathToUtf8(stripExtendedPrefix(weakly));
    }
    return pathToUtf8(stripExtendedPrefix(absolute.lexically_normal()));
}

void Importer::cancel() noexcept {
    {
        std::lock_guard lock(memory_mutex_);
        cancelled_.store(true);
    }
    memory_cv_.notify_all();
}

void Importer::retire() noexcept {
    // Synchronize with persistence so no old job can write after close returns.
    std::lock_guard commitLock(commit_mutex_);
    std::lock_guard memoryLock(memory_mutex_);
    retired_.store(true);
    cancelled_.store(true);
    memory_cv_.notify_all();
}

bool Importer::tryStartJob() {
    std::lock_guard lock(memory_mutex_);
    if (retired_.load() || running_.load()) return false;
    cancelled_.store(false);
    running_.store(true);
    return true;
}

bool Importer::isCancelled() const noexcept {
    return cancelled_.load();
}

bool Importer::isRunning() const noexcept {
    return running_.load();
}

ImportProgress Importer::currentProgress() const {
    std::lock_guard<std::mutex> lock(progress_mutex_);
    return current_progress_;
}

Importer::ProcessStatus Importer::processFileInternal(
    const std::string& filePath, PreparedFile& prepared, bool cancellable) {
    std::error_code ec;
    auto fPath = pathFromUtf8(filePath);

    // Symlink restriction: disallow importing symlink files
    if (std::filesystem::is_symlink(std::filesystem::symlink_status(fPath, ec))) {
        IMAGINE_LOG_ERROR("Symlink file rejected for security: " + filePath);
        return ProcessStatus::Failed;
    }

    if (!std::filesystem::exists(fPath, ec) || !std::filesystem::is_regular_file(fPath, ec)) {
        IMAGINE_LOG_ERROR("File does not exist or is not a regular file: " + filePath);
        return ProcessStatus::Failed;
    }

    // Supported file extension check
    if (!isSupportedExtension(filePath)) {
        IMAGINE_LOG_ERROR("Unsupported file type: " + filePath);
        return ProcessStatus::Failed;
    }

    // Path normalization for deduplication and consistent DB querying
    std::string normalizedPath = normalizePath(filePath);

    // Root containment check: if photosDir_ is set, file must be inside photosDir_
    std::string curPhotosDir = photosDir();
    if (!curPhotosDir.empty()) {
        if (!isInsideRootDir(normalizedPath, curPhotosDir)) {
            IMAGINE_LOG_ERROR("File rejected: must be located inside photos root directory (" + curPhotosDir + "): " + filePath);
            return ProcessStatus::Failed;
        }
    }

    std::string storedPath = !curPhotosDir.empty() ? toRelativePath(normalizedPath, curPhotosDir) : normalizedPath;

    auto fsize = std::filesystem::file_size(fPath, ec);
    if (ec) {
        IMAGINE_LOG_ERROR("Failed to get file size for " + filePath + ": " + ec.message());
        return ProcessStatus::Failed;
    }

    std::string mediaType = metadata::MediaReader::detectMediaType(filePath);

    // File size limit: reject 0-byte files or files exceeding limits (500MB photo, 10GB video/audio)
    constexpr uintmax_t kMaxPhotoFileSize = 500ULL * 1024ULL * 1024ULL; // 500 MB
    constexpr uintmax_t kMaxMediaFileSize = 10ULL * 1024ULL * 1024ULL * 1024ULL; // 10 GB
    uintmax_t maxAllowed = (mediaType == "photo") ? kMaxPhotoFileSize : kMaxMediaFileSize;
    if (fsize == 0 || fsize > maxAllowed) {
        IMAGINE_LOG_ERROR("File size invalid or exceeds limit: " + filePath);
        return ProcessStatus::Failed;
    }

    auto lwt = std::filesystem::last_write_time(fPath, ec);
    if (ec) {
        IMAGINE_LOG_ERROR("Failed to get modified time for " + filePath + ": " + ec.message());
        return ProcessStatus::Failed;
    }

    const int64_t modifiedTime = fileTimeToUnixSeconds(lwt);
    prepared.source = pathFromUtf8(normalizedPath);
    prepared.write_time = lwt;

    // Check existing file by relative stored path (or normalized absolute path fallback for legacy DBs)
    auto existingRes = db_.getMediaByPath(storedPath);
    if (existingRes.status().code() == StatusCode::NotFound && storedPath != normalizedPath) {
        existingRes = db_.getMediaByPath(normalizedPath);
    }
    if (existingRes.isOk()) {
        const auto& existing = existingRes.value();
        if (existing.file_modified_time == modifiedTime && existing.file_size == static_cast<int64_t>(fsize)
            && existing.media_type == mediaType) {
            prepared.item = existing;
            return ProcessStatus::Skipped;
        }
        prepared.item = existing;
        prepared.previous = std::move(existingRes.value());
    } else if (existingRes.status().code() != StatusCode::NotFound) {
        IMAGINE_LOG_ERROR("Failed to look up media for " + storedPath + ": " + existingRes.status().message());
        return ProcessStatus::Failed;
    }

    auto& item = prepared.item;
    if (mediaType == "photo") {
        // Memory throttling: limit aggregate in-flight memory allocation across workers.
    // Files larger than kMaxInFlightBytes are allowed to proceed as a single exclusive
    // allocation when in_flight_bytes_ == 0.
    const size_t requiredBudget = std::min<size_t>(static_cast<size_t>(fsize), kMaxInFlightBytes);
    {
        std::unique_lock<std::mutex> memLock(memory_mutex_);
        memory_cv_.wait(memLock, [&]() {
            return (cancellable && cancelled_.load()) || in_flight_bytes_ == 0 ||
                   (in_flight_bytes_ + requiredBudget <= kMaxInFlightBytes);
        });
        if (cancellable && cancelled_.load()) {
            return ProcessStatus::Failed;
        }
        in_flight_bytes_ += requiredBudget;
    }

    // RAII guard to guarantee memory permits are released
    struct MemoryGuard {
        std::mutex& mtx;
        std::condition_variable& cv;
        size_t& tracker;
        size_t bytes;
        bool released{false};

        void release() {
            if (!released && bytes > 0) {
                std::lock_guard<std::mutex> lock(mtx);
                tracker -= bytes;
                released = true;
                cv.notify_all();
            }
        }

        ~MemoryGuard() {
            release();
        }
    } memGuard{memory_mutex_, memory_cv_, in_flight_bytes_, requiredBudget};

    // Read file once into memory buffer
    std::ifstream file(pathFromUtf8(filePath), std::ios::binary);
    if (!file.is_open()) {
        IMAGINE_LOG_ERROR("Unable to open file for import: " + filePath);
        return ProcessStatus::Failed;
    }

    std::vector<uint8_t> fileBytes(static_cast<size_t>(fsize));
    file.read(reinterpret_cast<char*>(fileBytes.data()), static_cast<std::streamsize>(fsize));
    size_t bytesRead = static_cast<size_t>(file.gcount());
    if (bytesRead == 0) {
        IMAGINE_LOG_ERROR("Failed to read file content (0 bytes read): " + filePath);
        return ProcessStatus::Failed;
    }
    if (bytesRead != static_cast<size_t>(fsize)) {
        IMAGINE_LOG_WARN("File size changed during read for " + filePath);
        return ProcessStatus::Failed;
    }

    // Extract SHA-256 hash using in-memory bytes
    std::string hash = metadata::Hasher::computeBytesSha256(fileBytes.data(), fileBytes.size());
    if (hash.empty()) {
        IMAGINE_LOG_ERROR("Failed to compute SHA-256 for " + filePath);
        return ProcessStatus::Failed;
    }

    // Extract EXIF data using in-memory buffer
    ExifData exif;
    auto exifRes = metadata::ExifReader::readFromBuffer(fileBytes.data(), fileBytes.size());
    if (exifRes.isOk()) {
        exif = exifRes.value();
    }

    // Date taken fallback
    int64_t dateTaken = exif.date_taken;
    if (dateTaken == 0) {
        dateTaken = modifiedTime;
    }

    // Thumbnails & dimensions via cache
    int width = 0;
    int height = 0;
    std::string thumbSmall;
    std::string thumbLarge;
    auto thumbRes = cache_.ensureDualThumbnailsFromMemory(
        fileBytes.data(), fileBytes.size(), hash, exif.orientation, &width, &height
    );
    if (thumbRes.isOk()) {
        thumbSmall = thumbRes.value().first;
        thumbLarge = thumbRes.value().second;
    } else {
        IMAGINE_LOG_WARN("Failed to generate thumbnails for " + filePath + ": " + thumbRes.status().message());
    }

    // Deallocate in-memory image buffer immediately and release memory permit
    std::vector<uint8_t>().swap(fileBytes);
    memGuard.release();

        // Populate media item
        item.media_type = "photo";
        item.file_path = storedPath;
        item.file_name = pathToUtf8(pathFromUtf8(normalizedPath).filename());
        item.file_size = static_cast<int64_t>(fsize);
        item.file_modified_time = modifiedTime;
        item.content_hash = hash;
        item.width = width;
        item.height = height;
        item.duration = 0.0;
        item.date_taken = dateTaken;
        item.exif = exif;
        item.thumb_small = !thumbSmall.empty() ? thumbnail::Cache::getRelativeThumbnailPath(hash, thumbnail::Cache::SmallSize) : "";
        item.thumb_large = !thumbLarge.empty() ? thumbnail::Cache::getRelativeThumbnailPath(hash, thumbnail::Cache::LargeSize) : "";
    } else {
        // Video or Audio file processing (streamed hashing, parser metadata, procedural/embedded thumbnail)
        auto hashRes = metadata::Hasher::computeFileSha256(filePath);
        if (!hashRes.isOk() || hashRes.value().empty()) {
            IMAGINE_LOG_ERROR("Failed to compute SHA-256 for " + filePath + ": " + hashRes.status().message());
            return ProcessStatus::Failed;
        }
        std::string hash = hashRes.value();

        metadata::MediaFileInfo mediaInfo;
        auto metaRes = metadata::MediaReader::readMetadata(filePath);
        if (metaRes.isOk()) {
            mediaInfo = metaRes.value();
        } else {
            IMAGINE_LOG_WARN("Failed to extract metadata for " + filePath + ": " + metaRes.status().message());
        }

        int64_t dateTaken = mediaInfo.date_taken;
        if (dateTaken == 0) {
            dateTaken = modifiedTime;
        }

        int width = mediaInfo.width;
        int height = mediaInfo.height;
        std::string thumbSmall;
        std::string thumbLarge;

        // Try embedded cover art first (for audio tags or MP4 poster)
        if (!mediaInfo.cover_art.empty()) {
            int coverW = 0, coverH = 0;
            auto thumbRes = cache_.ensureDualThumbnailsFromMemory(
                mediaInfo.cover_art.data(), mediaInfo.cover_art.size(), hash, 1, &coverW, &coverH
            );
            if (thumbRes.isOk()) {
                thumbSmall = thumbRes.value().first;
                thumbLarge = thumbRes.value().second;
                cache_.clearPlaceholderMarker(hash);
            }
        }

        // Try video frame extraction if ffmpeg is available
        if (thumbSmall.empty() && mediaType == "video" && !cache_.cacheDir().empty() && metadata::FfmpegHelper::isAvailable()) {
            static std::atomic<uint64_t> tmpCounter{0};
            std::string tmpThumb = cache_.cacheDir() + "/tmp_" + hash + "_" + std::to_string(++tmpCounter) + ".jpg";
            double captureTime = std::min(1.0, mediaInfo.duration > 0 ? mediaInfo.duration / 2.0 : 0.0);
            auto ffRes = metadata::FfmpegHelper::extractVideoFrame(filePath, captureTime, tmpThumb);
            if (ffRes.isOk()) {
                auto dualRes = cache_.ensureDualThumbnails(tmpThumb, hash);
                if (dualRes.isOk()) {
                    thumbSmall = dualRes.value().first;
                    thumbLarge = dualRes.value().second;
                    cache_.clearPlaceholderMarker(hash);
                }
            }
            std::filesystem::remove(pathFromUtf8(tmpThumb), ec);
        }

        // Fall back to procedural thumbnail
        if (thumbSmall.empty()) {
            std::string label;
            if (mediaType == "audio" && !mediaInfo.audio_artist.empty()) {
                label = mediaInfo.audio_artist + (!mediaInfo.audio_title.empty() ? " - " + mediaInfo.audio_title : "");
            }
            auto procRes = cache_.ensureProceduralThumbnails(hash, mediaType, label);
            if (procRes.isOk()) {
                thumbSmall = procRes.value().first;
                thumbLarge = procRes.value().second;
                if (mediaType == "video") {
                    // Record that this video still needs a real frame so the server
                    // can retry once FFmpeg becomes available.
                    cache_.setPlaceholderMarker(hash);
                }
            } else {
                IMAGINE_LOG_WARN("Failed to generate procedural thumbnail for " + filePath + ": " + procRes.status().message());
            }
        }

        item.media_type = mediaType;
        item.file_path = storedPath;
        item.file_name = pathToUtf8(pathFromUtf8(normalizedPath).filename());
        item.file_size = static_cast<int64_t>(fsize);
        item.file_modified_time = modifiedTime;
        item.content_hash = hash;
        item.width = width;
        item.height = height;
        item.duration = mediaInfo.duration;
        item.date_taken = dateTaken;
        item.audio_artist = mediaInfo.audio_artist;
        item.audio_title = mediaInfo.audio_title;
        item.audio_album = mediaInfo.audio_album;
        item.audio_genre = mediaInfo.audio_genre;
        item.codec = mediaInfo.codec;
        item.bitrate = mediaInfo.bitrate;
        item.channels = mediaInfo.channels;
        item.sample_rate = mediaInfo.sample_rate;
        if (mediaInfo.has_gps) {
            item.exif.has_gps = true;
            item.exif.latitude = mediaInfo.latitude;
            item.exif.longitude = mediaInfo.longitude;
            item.exif.altitude = mediaInfo.altitude;
        } else {
            item.exif.has_gps = false;
            item.exif.latitude = 0.0;
            item.exif.longitude = 0.0;
            item.exif.altitude = 0.0;
        }
        item.exif.orientation = mediaInfo.orientation;
        item.thumb_small = !thumbSmall.empty() ? thumbnail::Cache::getRelativeThumbnailPath(hash, thumbnail::Cache::SmallSize) : "";
        item.thumb_large = !thumbLarge.empty() ? thumbnail::Cache::getRelativeThumbnailPath(hash, thumbnail::Cache::LargeSize) : "";
    }

    return ProcessStatus::Imported;
}

bool Importer::sourceUnchanged(const PreparedFile& prepared) {
    std::error_code ec;
    const auto status = std::filesystem::symlink_status(prepared.source, ec);
    if (ec || !std::filesystem::is_regular_file(status)) return false;
    const auto modified = std::filesystem::last_write_time(prepared.source, ec);
    if (ec || modified != prepared.write_time) return false;
    const auto size = std::filesystem::file_size(prepared.source, ec);
    return !ec && size == static_cast<uintmax_t>(prepared.item.file_size);
}

// The caller holds the database lock from validation through persistence.
Status Importer::validatePreparedFile(PreparedFile& prepared, MediaItem& expected) {
    if (!sourceUnchanged(prepared)) {
        return Status::alreadyExists("Original changed during import: " + pathToUtf8(prepared.source));
    }
    if (!prepared.previous) return Status::ok();

    const auto& previous = *prepared.previous;
    auto currentResult = db_.getMediaById(previous.id);
    if (!currentResult.isOk()) return currentResult.status();
    const auto& current = currentResult.value();
    if (current.file_path != previous.file_path || current.file_name != previous.file_name ||
        current.content_hash != previous.content_hash || current.file_size != previous.file_size ||
        current.file_modified_time != previous.file_modified_time) {
        return Status::alreadyExists("Catalog file changed during import: " + previous.file_path);
    }

    auto& item = prepared.item;
    item.id = current.id;
    item.file_path = current.file_path;
    item.file_name = current.file_name;
    item.rating = current.rating;
    item.flag = current.flag;
    item.caption = current.caption;
    if (item.content_hash == current.content_hash || current.date_taken != previous.date_taken ||
        current.exif.date_taken_str != previous.exif.date_taken_str) {
        item.date_taken = current.date_taken;
        item.exif.date_taken_str = current.exif.date_taken_str;
    }
    if (item.content_hash == current.content_hash || current.exif.has_gps != previous.exif.has_gps || current.exif.latitude != previous.exif.latitude ||
        current.exif.longitude != previous.exif.longitude || current.exif.altitude != previous.exif.altitude) {
        item.exif.has_gps = current.exif.has_gps;
        item.exif.latitude = current.exif.latitude;
        item.exif.longitude = current.exif.longitude;
        item.exif.altitude = current.exif.altitude;
    }
    item.created_at = current.created_at;
    expected = std::move(currentResult.value());
    return Status::ok();
}

Result<MediaItem> Importer::importFile(const std::string& filePath) {
    if (!tryStartJob()) {
        return Status::alreadyExists("Importer is already running");
    }
    struct RunningGuard {
        std::atomic<bool>& flag;
        ~RunningGuard() { flag.store(false); }
    } runningGuard{running_};
    if (!isSupportedExtension(filePath)) {
        return Status::invalidArgument("Unsupported media extension: " + filePath);
    }
    std::string normPath = normalizePath(filePath);
    std::string currentPhotosDir = photosDir();
    bool autoAssignedRoot = false;
    if (currentPhotosDir.empty()) {
        setPhotosDir(pathToUtf8(pathFromUtf8(normPath).parent_path()));
        currentPhotosDir = photosDir();
        autoAssignedRoot = true;
    }
    if (!isInsideRootDir(normPath, currentPhotosDir)) {
        return Status::invalidArgument("File is outside photos root directory (" + currentPhotosDir + "): " + filePath);
    }
    PreparedFile prepared;
    ProcessStatus st = processFileInternal(filePath, prepared, false);
    if (st != ProcessStatus::Failed && file_hook_ && !retired_.load()) file_hook_(filePath);
    if (st == ProcessStatus::Failed) {
        if (autoAssignedRoot) {
            setPhotosDir("");
        }
        return Status::internal("Failed to import media file: " + filePath);
    }
    if (retired_.load()) return Status::internal("Catalog closed during import");
    if (st == ProcessStatus::Skipped) return prepared.item;

    std::lock_guard commitLock(commit_mutex_);
    if (retired_.load()) return Status::internal("Catalog closed during import");
    std::lock_guard lock(db_.mutex());
    MediaItem expected;
    auto status = validatePreparedFile(prepared, expected);
    if (status.isOk()) {
        if (prepared.previous) {
            const db::ImportedMediaUpdate update{prepared.item, std::move(expected)};
            status = db_.updateImportedMediaBatch({&update, 1}).status();
        } else {
            status = db_.insertMedia(prepared.item).status();
        }
    }
    if (!status.isOk()) {
        if (autoAssignedRoot) setPhotosDir("");
        return status;
    }
    applyGpsPlaceTagsBestEffort(db_, prepared.item);
    return prepared.item;
}

Result<ImportProgress> Importer::importDirectory(
    const std::string& directoryPath,
    bool recursive,
    ProgressCallback progressCb,
    bool useDirectoryAsRoot
) {
    if (!tryStartJob()) {
        return Status::alreadyExists("Importer is already running");
    }

    // RAII guard ensuring running_ is always reset on exit or exceptions
    struct RunningGuard {
        std::atomic<bool>& flag;
        std::mutex& mtx;
        ImportProgress& prog;
        ~RunningGuard() {
            {
                std::lock_guard<std::mutex> lock(mtx);
                prog.is_running = false;
            }
            flag.store(false);
        }
    } runningGuard{running_, progress_mutex_, current_progress_};

    {
        std::lock_guard<std::mutex> lock(progress_mutex_);
        current_progress_.total_files = 0;
        current_progress_.processed_files = 0;
        current_progress_.new_photo_ids.clear();
        current_progress_.imported_files = 0;
        current_progress_.skipped_files = 0;
        current_progress_.failed_files = 0;
        current_progress_.cancelled_files = 0;
        current_progress_.current_file = "Scanning folder...";
        current_progress_.is_running = true;
    }

    std::error_code ec;
    auto dirP = pathFromUtf8(directoryPath);
    if (!std::filesystem::exists(dirP, ec) || !std::filesystem::is_directory(dirP, ec)) {
        return Status::notFound("Directory does not exist: " + directoryPath);
    }

    std::string normDir = normalizePath(directoryPath);
    std::string currentPhotosDir = photosDir();
    if (currentPhotosDir.empty()) {
        if (useDirectoryAsRoot) setPhotosDir(normDir);
    } else {
        std::string normRoot = normalizePath(currentPhotosDir);
        if (normDir != normRoot && !isInsideRootDir(normDir, normRoot)) {
            return Status::invalidArgument("Directory is outside photos root directory (" + currentPhotosDir + "): " + directoryPath);
        }
    }

    std::string cacheDirPath;
    if (!cache_.cacheDir().empty()) {
        cacheDirPath = normalizePath(cache_.cacheDir());
    }

    std::vector<std::string> files;
    if (recursive) {
        std::filesystem::recursive_directory_iterator it(
            dirP,
            std::filesystem::directory_options::skip_permission_denied,
            ec
        );
        if (ec) {
            IMAGINE_LOG_ERROR("Failed to open directory for recursive scan: " + directoryPath + " (" + ec.message() + ")");
            return Status::ioError("Directory iteration failed: " + ec.message());
        }
        std::filesystem::recursive_directory_iterator end;
        while (it != end) {
            if (cancelled_.load()) {
                break;
            }
            if (ec) {
                IMAGINE_LOG_WARN("Skipping directory with error: " + ec.message());
                ec.clear();
                it.increment(ec);
                continue;
            }
            const auto& entry = *it;
            std::error_code entryEc;
            if (entry.is_directory(entryEc)) {
                std::string fname = pathToUtf8(entry.path().filename());
                std::string fnameLower;
                fnameLower.reserve(fname.size());
                for (char c : fname) fnameLower.push_back(static_cast<char>(std::tolower(static_cast<unsigned char>(c))));
                if (!fname.empty() && (fname[0] == '.' || fnameLower == "$recycle.bin" || fnameLower == "system volume information")) {
                    it.disable_recursion_pending();
                } else if (!cacheDirPath.empty()) {
                    std::string entryNorm = normalizePath(pathToUtf8(entry.path()));
                    if (entryNorm == cacheDirPath || isInsideRootDir(entryNorm, cacheDirPath)) {
                        it.disable_recursion_pending();
                    }
                }
            } else if (entry.is_regular_file(entryEc) && !entry.is_symlink(entryEc)) {
                std::string pathStr = pathToUtf8(entry.path());
                if (isSupportedExtension(pathStr)) {
                    if (cacheDirPath.empty() || !isInsideRootDir(pathStr, cacheDirPath)) {
                        files.push_back(std::move(pathStr));
                    }
                }
            }
            it.increment(ec);
        }
    } else {
        std::filesystem::directory_iterator it(
            dirP,
            std::filesystem::directory_options::skip_permission_denied,
            ec
        );
        if (ec) {
            IMAGINE_LOG_ERROR("Failed to open directory for scan: " + directoryPath + " (" + ec.message() + ")");
            return Status::ioError("Directory iteration failed: " + ec.message());
        }
        std::filesystem::directory_iterator end;
        while (it != end) {
            if (cancelled_.load()) {
                break;
            }
            if (ec) {
                IMAGINE_LOG_WARN("Skipping entry with error: " + ec.message());
                ec.clear();
                it.increment(ec);
                continue;
            }
            const auto& entry = *it;
            std::error_code entryEc;
            if (entry.is_regular_file(entryEc) && !entry.is_symlink(entryEc)) {
                std::string pathStr = pathToUtf8(entry.path());
                if (isSupportedExtension(pathStr)) {
                    if (cacheDirPath.empty() || !isInsideRootDir(pathStr, cacheDirPath)) {
                        files.push_back(std::move(pathStr));
                    }
                }
            }
            it.increment(ec);
        }
    }

    files.shrink_to_fit();

    {
        std::lock_guard<std::mutex> lock(progress_mutex_);
        current_progress_.total_files = static_cast<int64_t>(files.size());
        current_progress_.processed_files = 0;
        current_progress_.new_photo_ids.clear();
        current_progress_.imported_files = 0;
        current_progress_.skipped_files = 0;
        current_progress_.failed_files = 0;
        current_progress_.cancelled_files = 0;
        current_progress_.current_file.clear();
        current_progress_.is_running = true;
    }

    // Progress callback serialization and throttling
    std::mutex callbackMutex;
    auto lastCallbackTime = std::chrono::steady_clock::time_point::min();
    constexpr auto kProgressThrottleInterval = std::chrono::milliseconds(100);

    auto emitProgress = [&](bool force = false) {
        if (!progressCb || retired_.load()) return;

        std::unique_lock<std::mutex> cbLock(callbackMutex, std::defer_lock);
        if (force) {
            cbLock.lock();
        } else {
            if (!cbLock.try_lock()) {
                return;
            }
            auto now = std::chrono::steady_clock::now();
            if (now - lastCallbackTime < kProgressThrottleInterval) {
                return;
            }
        }

        ImportProgress snapshot;
        {
            std::lock_guard<std::mutex> pLock(progress_mutex_);
            snapshot = current_progress_;
        }

        lastCallbackTime = std::chrono::steady_clock::now();
        if (!retired_.load()) progressCb(snapshot);
    };

    emitProgress(true); // Emit initial state

    // Batch persistence structures
    std::mutex batchMutex;
    std::vector<PreparedFile> pendingFiles;
    std::vector<MediaId> newlyInsertedIds;
    std::vector<MediaId> photoIds;
    auto recordInsert = [&](const MediaItem& media) {
        newlyInsertedIds.push_back(media.id);
        if (media.media_type == "photo") photoIds.push_back(media.id);
    };
    constexpr size_t kBatchSize = 64;
    pendingFiles.reserve(kBatchSize);

    auto flushBatch = [&]() -> BatchFlushResult {
        std::lock_guard<std::mutex> bLock(batchMutex);
        BatchFlushResult result;
        if (pendingFiles.empty()) return result;

        std::lock_guard commitLock(commit_mutex_);
        if (retired_.load()) {
            std::lock_guard<std::mutex> progressLock(progress_mutex_);
            current_progress_.cancelled_files += static_cast<int64_t>(pendingFiles.size());
            current_progress_.processed_files += static_cast<int64_t>(pendingFiles.size());
            pendingFiles.clear();
            return result;
        }
        std::lock_guard dbLock(db_.mutex());
        std::vector<db::ImportedMediaUpdate> updates;
        std::vector<MediaItem> inserts;
        const auto recordFailure = [&](const std::string& path, const Status& status) {
            ++result.failed_count;
            IMAGINE_LOG_WARN("Failed to import " + path + ": " + status.message());
        };
        for (auto& file : pendingFiles) {
            MediaItem expected;
            auto status = validatePreparedFile(file, expected);
            if (!status.isOk()) {
                recordFailure(file.item.file_path, status);
            } else if (file.previous) {
                updates.push_back({std::move(file.item), std::move(expected)});
            } else {
                inserts.push_back(std::move(file.item));
            }
        }
        pendingFiles.clear();

        if (!updates.empty()) {
            auto updated = db_.updateImportedMediaBatch(updates);
            if (updated.isOk()) {
                result.persisted_count += updated.value();
                for (const auto& update : updates) applyGpsPlaceTagsBestEffort(db_, update.item);
            } else {
                result.batch_transaction_failed = true;
                IMAGINE_LOG_WARN("Batch update failed (" + updated.status().message() + "), falling back to individual updates");
                for (const auto& update : updates) {
                    auto status = db_.updateImportedMediaBatch({&update, 1});
                    if (status.isOk()) {
                        ++result.persisted_count;
                        applyGpsPlaceTagsBestEffort(db_, update.item);
                    } else {
                        recordFailure(update.item.file_path, status.status());
                    }
                }
            }
        }

        if (!inserts.empty()) {
            auto inserted = db_.insertMediaBatch(inserts);
            if (inserted.isOk()) {
                result.persisted_count += inserted.value();
                for (const auto& item : inserts) {
                    recordInsert(item);
                    applyGpsPlaceTagsBestEffort(db_, item);
                }
            } else {
                result.batch_transaction_failed = true;
                IMAGINE_LOG_WARN("Batch insert failed (" + inserted.status().message() + "), falling back to individual inserts");
                for (auto& item : inserts) {
                    auto status = db_.insertMedia(item);
                    if (status.isOk()) {
                        ++result.persisted_count;
                        recordInsert(item);
                        applyGpsPlaceTagsBestEffort(db_, item);
                    } else {
                        recordFailure(item.file_path, status.status());
                    }
                }
            }
        }

        std::lock_guard<std::mutex> progressLock(progress_mutex_);
        current_progress_.imported_files += static_cast<int64_t>(result.persisted_count);
        current_progress_.failed_files += static_cast<int64_t>(result.failed_count);
        current_progress_.processed_files += static_cast<int64_t>(result.persisted_count + result.failed_count);
        return result;
    };

    auto processOne = [&](const std::string& file) {
        if (cancelled_.load()) {
            {
                std::lock_guard<std::mutex> lock(progress_mutex_);
                ++current_progress_.cancelled_files;
                ++current_progress_.processed_files;
            }
            emitProgress();
            return;
        }

        {
            std::lock_guard<std::mutex> lock(progress_mutex_);
            current_progress_.current_file = sanitizeUtf8(file);
        }

        PreparedFile prepared;
        ProcessStatus st = processFileInternal(file, prepared, true);
        switch (st) {
            case ProcessStatus::Imported: {
                bool needFlush = false;
                {
                    std::lock_guard<std::mutex> bLock(batchMutex);
                    pendingFiles.push_back(std::move(prepared));
                    needFlush = pendingFiles.size() >= kBatchSize;
                }
                if (needFlush) {
                    auto fRes = flushBatch();
                    if (fRes.failed_count > 0 || fRes.batch_transaction_failed) {
                        IMAGINE_LOG_WARN("Batch flush completed with " + std::to_string(fRes.failed_count) + " failures");
                    }
                    emitProgress();
                }
                break;
            }
            case ProcessStatus::Skipped: {
                std::lock_guard<std::mutex> lock(progress_mutex_);
                ++current_progress_.skipped_files;
                ++current_progress_.processed_files;
                break;
            }
            case ProcessStatus::Failed: {
                std::lock_guard<std::mutex> lock(progress_mutex_);
                ++current_progress_.failed_files;
                ++current_progress_.processed_files;
                break;
            }
        }

        if (file_hook_ && !retired_.load()) {
            file_hook_(file);
        }

        emitProgress();
    };

    if (pool_ != nullptr) {
        size_t remainingTasks = 0;
        std::mutex taskMutex;
        std::condition_variable taskCv;

        const size_t maxInFlight = std::max<size_t>(16, pool_->size() * 4);

        for (size_t i = 0; i < files.size(); ++i) {
            if (cancelled_.load()) {
                size_t remaining = files.size() - i;
                std::lock_guard<std::mutex> lock(progress_mutex_);
                current_progress_.cancelled_files += static_cast<int64_t>(remaining);
                current_progress_.processed_files += static_cast<int64_t>(remaining);
                break;
            }

            // Task queue backpressure
            {
                std::unique_lock<std::mutex> lock(taskMutex);
                taskCv.wait(lock, [&]() {
                    return cancelled_.load() || remainingTasks < maxInFlight;
                });
            }

            if (cancelled_.load()) {
                size_t remaining = files.size() - i;
                std::lock_guard<std::mutex> lock(progress_mutex_);
                current_progress_.cancelled_files += static_cast<int64_t>(remaining);
                current_progress_.processed_files += static_cast<int64_t>(remaining);
                break;
            }

            {
                std::lock_guard lock(taskMutex);
                ++remainingTasks;
            }
            try {
                pool_->enqueue([&, file = files[i]]() {
                    struct TaskCompletionGuard {
                        size_t& rem;
                        std::mutex& mtx;
                        std::condition_variable& cv;
                        ~TaskCompletionGuard() {
                            std::lock_guard<std::mutex> lock(mtx);
                            --rem;
                            cv.notify_all();
                        }
                    } tGuard{remainingTasks, taskMutex, taskCv};

                    try {
                        processOne(file);
                    } catch (const std::exception& ex) {
                        IMAGINE_LOG_ERROR("Exception while processing file " + file + ": " + ex.what());
                        std::lock_guard<std::mutex> lock(progress_mutex_);
                        ++current_progress_.failed_files;
                        ++current_progress_.processed_files;
                    } catch (...) {
                        IMAGINE_LOG_ERROR("Unknown exception while processing file " + file);
                        std::lock_guard<std::mutex> lock(progress_mutex_);
                        ++current_progress_.failed_files;
                        ++current_progress_.processed_files;
                    }
                });
            } catch (const std::exception& ex) {
                {
                    std::lock_guard lock(taskMutex);
                    --remainingTasks;
                }
                IMAGINE_LOG_ERROR("Failed to enqueue import task: " + std::string(ex.what()));
                std::lock_guard<std::mutex> lock(progress_mutex_);
                ++current_progress_.failed_files;
                ++current_progress_.processed_files;
            }
        }

        // Wait for all submitted tasks to complete
        {
            std::unique_lock<std::mutex> lock(taskMutex);
            taskCv.wait(lock, [&]() {
                return remainingTasks == 0;
            });
        }
    } else {
        for (size_t i = 0; i < files.size(); ++i) {
            if (cancelled_.load()) {
                size_t remaining = files.size() - i;
                std::lock_guard<std::mutex> lock(progress_mutex_);
                current_progress_.cancelled_files += static_cast<int64_t>(remaining);
                current_progress_.processed_files += static_cast<int64_t>(remaining);
                break;
            }
            try {
                processOne(files[i]);
            } catch (const std::exception& ex) {
                IMAGINE_LOG_ERROR("Exception while processing file " + files[i] + ": " + ex.what());
                std::lock_guard<std::mutex> lock(progress_mutex_);
                ++current_progress_.failed_files;
                ++current_progress_.processed_files;
            } catch (...) {
                IMAGINE_LOG_ERROR("Unknown exception while processing file " + files[i]);
                std::lock_guard<std::mutex> lock(progress_mutex_);
                ++current_progress_.failed_files;
                ++current_progress_.processed_files;
            }
        }
    }

    // Flush any remaining items in the batch
    auto finalFlushRes = flushBatch();
    if (finalFlushRes.failed_count > 0 || finalFlushRes.batch_transaction_failed) {
        IMAGINE_LOG_WARN("Final batch flush completed with " + std::to_string(finalFlushRes.failed_count) + " failures");
    }

    // Publish the completed import atomically. Empty rescans and cancelled imports
    // intentionally preserve the previous Last Imported tag assignments.
    {
        std::lock_guard commitLock(commit_mutex_);
        if (!retired_.load() && !cancelled_.load() && !newlyInsertedIds.empty()) {
            auto tagRes = db_.replaceTagAssignments(
                kLastImportedTagName,
                kLastImportedTagCategory,
                newlyInsertedIds
            );
            if (!tagRes.isOk()) {
                IMAGINE_LOG_ERROR("Failed to update Last Imported tag: " + tagRes.status().message());
                return tagRes.status();
            }
        }
    }

    {
        std::lock_guard<std::mutex> lock(progress_mutex_);
        if (!cancelled_.load() && !retired_.load()) current_progress_.new_photo_ids = std::move(photoIds);
        current_progress_.is_running = false;
        current_progress_.current_file.clear();
    }

    emitProgress(true); // Final progress callback

    ImportProgress finalProgress;
    {
        std::lock_guard<std::mutex> lock(progress_mutex_);
        finalProgress = current_progress_;
    }
    return finalProgress;
}

} // namespace imagine::core
