#pragma once

#include <string>
#include <vector>
#include <unordered_map>
#include <unordered_set>
#include <memory>
#include <mutex>
#include <shared_mutex>
#include <optional>
#include "imagine/common/types.hpp"
#include "imagine/common/error.hpp"
#include "imagine/db/catalog_db.hpp"
#include "imagine/thumbnail/cache.hpp"
#include "imagine/concurrency/thread_pool.hpp"
#include "imagine/core/query.hpp"
#include "imagine/core/importer.hpp"

namespace imagine::core {

struct ReviewedMedia {
    MediaId id;
    std::string content_hash;
};

struct DeleteResult {
    bool deleted_from_disk{false};
    int64_t freed_bytes{0};
    std::string disk_error;
    std::string recovery_path;
};

class Catalog {
public:
    explicit Catalog(size_t threadPoolThreads = std::max(1u, std::thread::hardware_concurrency()));
    ~Catalog();

    Catalog(const Catalog&) = delete;
    Catalog& operator=(const Catalog&) = delete;
    Catalog(Catalog&&) = delete;
    Catalog& operator=(Catalog&&) = delete;

    // Lifecycle
    Status open(const std::string& dbPath, const std::string& cacheDir = "", const std::string& photosDir = "");
    void close();
    bool isOpen() const;

    // Photos Directory & Path Resolution
    void setPhotosDir(std::string photosDir);
    const std::string& photosDir() const;
    std::string resolvePhotoPath(const std::string& recordedPath) const;
    Result<int64_t> makePathsRelative(const std::string& photosDir, const std::string& thumbsDir = "");

    // Importer
    Result<ImportProgress> importDirectory(
        const std::string& path,
        bool recursive = true,
        Importer::ProgressCallback progressCb = nullptr,
        bool useDirectoryAsRoot = true
    );
    Result<MediaItem> importFile(const std::string& path);
    void cancelImport();

    // Query
    Result<QueryResult> query(const QueryCriteria& criteria);

    // Media Items
    Result<MediaItem> getMedia(MediaId id);
    Result<MediaItem> getMediaByPath(const std::string& path);
    Result<MediaItem> getMediaByHash(const std::string& hash);
    Status setRating(MediaId id, int32_t rating);
    Status setFlag(MediaId id, FlagState flag);
    Status setCaption(MediaId id, const std::string& caption);
    Status renameMedia(MediaId id, const std::string& newFileName, std::string* outNewFilePath = nullptr, std::string* outNewFileName = nullptr);
    Status moveMedia(MediaId id, const std::string& destinationPath, std::string* outNewFilePath = nullptr);
    Status setDateTaken(MediaId id, int64_t dateTaken, const std::string& dateTakenStr = "");
    Status setGps(MediaId id, bool hasGps, double latitude, double longitude, double altitude = 0.0);
    Status deleteMedia(MediaId id, bool deleteFromDisk = false);
    Result<DeleteResult> deleteMediaWithResult(MediaId id, bool deleteFromDisk);
    Result<std::vector<DeleteResult>> resolveDuplicateGroup(
        const ReviewedMedia& keeper, const std::vector<ReviewedMedia>& remove,
        bool deleteFromDisk, bool mergeMetadata);
    Result<size_t> clearThumbnailCache(bool dryRun = false);
    Result<size_t> clearVideoThumbnailCache(bool dryRun = false);

    // Tags
    Status addTag(MediaId id, const std::string& tagName, const std::string& category = "keyword");
    Status addTag(MediaId id, TagId tagId);
    Status removeTag(MediaId id, TagId tagId);
    Status setTagCover(TagId tagId, MediaId mediaId);
    Status renameTag(TagId tagId, const std::string& name);
    Status deleteTag(TagId tagId);
    Result<TagId> createOrGetTag(const std::string& name, const std::string& category = "keyword");
    Result<std::vector<Tag>> getTags();
    Result<std::vector<Tag>> getTagsForMedia(MediaId id);
    Result<std::unordered_map<MediaId, std::vector<Tag>>> getTagsForMediaBatch(const std::vector<MediaId>& mediaIds);

    // Albums
    Result<AlbumId> createAlbum(const std::string& name, const std::string& description = "", bool is_smart = false, const std::string& query_json = "");
    Result<std::vector<Album>> getAlbums();
    Result<Album> getAlbum(AlbumId id);
    Status deleteAlbum(AlbumId id);
    Status addMediaToAlbum(AlbumId albumId, MediaId mediaId, int position = 0);
    Status reorderAlbumMedia(AlbumId albumId, const std::vector<MediaId>& mediaIds);
    Status setAlbumCover(AlbumId albumId, MediaId mediaId);
    Status removeMediaFromAlbum(AlbumId albumId, MediaId mediaId);
    Result<std::vector<MediaItem>> getMediaInAlbum(AlbumId albumId);

    // Timeline, Stats & Folders
    Result<std::vector<TimelineEntry>> getTimeline();
    Result<CatalogStats> getStats();
    Result<std::vector<std::string>> getFolders();

    Status runInTransaction(std::function<Status()> fn);
    using PhotoPathResolver = std::function<std::string(const std::string&)>;
    Status runWithExclusiveAccess(std::function<Status(db::CatalogDb&, const PhotoPathResolver&)> fn);

    // Component accessors
    // Note: Component accessors return direct references to underlying subsystem instances
    // whose lifetimes are bound to the open Catalog. Callers must ensure Catalog remains open
    // while holding or using these references and synchronize with close() calls.
    db::CatalogDb& db();
    const db::CatalogDb& db() const;
    thumbnail::Cache& cache();
    const thumbnail::Cache& cache() const;
    concurrency::ThreadPool& threadPool();
    Importer& importer();

private:
    struct OriginalPathIndex;
    struct ImportResources;

    std::shared_ptr<ImportResources> closeInternal();
    void syncPhotosDirFromImporter(const std::shared_ptr<ImportResources>& resources);
    void setPhotosDirInternal(std::string photosDir);
    std::string resolvePhotoPathInternal(const std::string& recordedPath) const;
    std::string resolveRecordedPathInternal(const std::string& recordedPath) const;
    Status checkOriginalCanMove(MediaId id, const std::filesystem::path& source);
    Status excludeReferencedPaths(std::unordered_set<std::filesystem::path>& pathsToRemove,
                                  const std::unordered_set<MediaId>& removedIds,
                                  const std::filesystem::path& rootPath);
    Result<std::vector<DeleteResult>> removeMedia(
        const ReviewedMedia* keeper, const std::vector<ReviewedMedia>& remove,
        bool deleteFromDisk, bool mergeMetadata);

    size_t threadCount_{1};
    std::shared_ptr<db::CatalogDb> db_;
    std::shared_ptr<thumbnail::Cache> cache_;
    std::shared_ptr<concurrency::ThreadPool> threadPool_;
    std::shared_ptr<Importer> importer_;
    std::shared_ptr<ImportResources> importResources_;
    std::unique_ptr<OriginalPathIndex> originalPaths_;
    std::string photosDir_;
    std::string dbPath_;
    bool isOpen_{false};
    mutable std::shared_mutex rwMutex_;
};

} // namespace imagine::core

namespace imagine {
using core::Catalog;
}
