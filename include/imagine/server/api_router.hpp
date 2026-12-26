#pragma once

#include <string>
#include <memory>
#include "imagine/common/types.hpp"
#include "imagine/common/error.hpp"
#include "imagine/db/catalog_db.hpp"
#include "imagine/thumbnail/cache.hpp"
#include "imagine/faces/service.hpp"
#include "imagine/clip/service.hpp"

#include <thread>
#include <mutex>
#include <atomic>

namespace httplib {
class Server;
struct Request;
struct Response;
}

namespace imagine::core {
class Catalog;
}

namespace imagine::server {

struct FallbackImportState;

class ApiRouter {
public:
    explicit ApiRouter(core::Catalog& catalog);
    ApiRouter(db::CatalogDb& db, thumbnail::Cache& cache);
    ~ApiRouter();

    void registerRoutes(httplib::Server& server);

    core::Catalog* catalog() const { return catalog_; }
    db::CatalogDb& db() const;
    thumbnail::Cache& cache() const;

    void stop();
    void stopImport();
    bool isImportRunning() const;
    std::string resolvePhotoPath(const std::string& recordedPath) const;

    void setApiToken(std::string token);
    std::string apiToken() const;

    void setAllowedOrigin(std::string origin);
    std::string allowedOrigin() const;

    clip::Service* clipService() const { return clipService_.get(); }

private:
    void registerCorsHandler(httplib::Server& server);
    void registerMediaRoutes(httplib::Server& server);
    void registerTagRoutes(httplib::Server& server);
    void registerAlbumRoutes(httplib::Server& server);
    void registerThumbnailRoutes(httplib::Server& server);
    void registerTimelineRoutes(httplib::Server& server);
    void registerStatsRoutes(httplib::Server& server);
    void registerFolderRoutes(httplib::Server& server);
    void registerImportRoutes(httplib::Server& server);
    void registerGeocodeRoutes(httplib::Server& server);
    void registerFaceRoutes(httplib::Server& server);
    void registerSemanticRoutes(httplib::Server& server);
    void registerDuplicateRoutes(httplib::Server& server);
    void registerSmartTagRoutes(httplib::Server& server);
    void registerAccessLog(httplib::Server& server);

    bool checkAuth(const httplib::Request& req, httplib::Response& res) const;
    void initFromEnvironment();
    Status moveMedia(MediaId id, const std::string& destinationPath, std::string* outNewFilePath = nullptr);

    core::Catalog* catalog_{nullptr};
    db::CatalogDb* db_{nullptr};
    thumbnail::Cache* cache_{nullptr};
    std::unique_ptr<faces::Service> faceService_;
    std::unique_ptr<clip::Service> clipService_;

    std::jthread importThread_;
    uint64_t importId_{0};
    mutable std::mutex importThreadMutex_;
    std::atomic<bool> isImporting_{false};
    std::atomic<bool> cancelFallbackImport_{false};
    std::unique_ptr<FallbackImportState> fallbackImportState_;
    mutable std::mutex configMutex_;
    std::string apiToken_;
    std::string allowedOrigin_{"*"};
};

} // namespace imagine::server
