#include "imagine/db/schema.hpp"
#include "imagine/common/logger.hpp"

namespace imagine::db {

Result<int> Schema::getCurrentVersion(Connection& conn) {
    Status s = conn.execute("CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY);");
    if (!s.isOk()) {
        return Result<int>::failure(s);
    }

    auto stmtResult = conn.prepare("SELECT MAX(version) FROM schema_version;");
    if (!stmtResult.isOk()) {
        return Result<int>::failure(stmtResult.status());
    }

    auto stmt = std::move(stmtResult.value());
    if (stmt.step() == StepResult::Row && !stmt.isNull(0)) {
        return stmt.getInt(0);
    }
    return 0;
}

Status Schema::applyMigrationV1(Connection& conn) {
    const char* v1_sql = R"SQL(
        CREATE TABLE IF NOT EXISTS media_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            file_path TEXT UNIQUE NOT NULL,
            file_name TEXT NOT NULL,
            file_size INTEGER NOT NULL,
            file_modified_time INTEGER NOT NULL,
            content_hash TEXT NOT NULL,
            width INTEGER DEFAULT 0,
            height INTEGER DEFAULT 0,
            date_taken INTEGER NOT NULL,
            date_taken_str TEXT DEFAULT '',
            rating INTEGER DEFAULT 0,
            flag INTEGER DEFAULT 0,
            camera_make TEXT DEFAULT '',
            camera_model TEXT DEFAULT '',
            lens TEXT DEFAULT '',
            exposure_time REAL DEFAULT 0.0,
            f_number REAL DEFAULT 0.0,
            iso INTEGER DEFAULT 0,
            focal_length REAL DEFAULT 0.0,
            orientation INTEGER DEFAULT 1,
            has_gps INTEGER DEFAULT 0,
            latitude REAL DEFAULT 0.0,
            longitude REAL DEFAULT 0.0,
            altitude REAL DEFAULT 0.0,
            thumb_small TEXT DEFAULT '',
            thumb_large TEXT DEFAULT '',
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_media_hash ON media_items(content_hash);
        CREATE INDEX IF NOT EXISTS idx_media_date ON media_items(date_taken DESC);
        CREATE INDEX IF NOT EXISTS idx_media_rating ON media_items(rating);
        CREATE INDEX IF NOT EXISTS idx_media_flag ON media_items(flag);
        CREATE INDEX IF NOT EXISTS idx_media_camera ON media_items(camera_make, camera_model);

        CREATE TABLE IF NOT EXISTS tags (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            category TEXT NOT NULL DEFAULT 'keyword',
            parent_id INTEGER REFERENCES tags(id) ON DELETE SET NULL,
            UNIQUE(name, category)
        );

        CREATE INDEX IF NOT EXISTS idx_tags_category ON tags(category);

        CREATE TABLE IF NOT EXISTS media_tags (
            media_id INTEGER NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
            tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
            PRIMARY KEY(media_id, tag_id)
        );

        CREATE INDEX IF NOT EXISTS idx_media_tags_tag ON media_tags(tag_id);

        CREATE TABLE IF NOT EXISTS albums (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL UNIQUE,
            description TEXT DEFAULT '',
            is_smart INTEGER DEFAULT 0,
            query_json TEXT DEFAULT '',
            cover_media_id INTEGER REFERENCES media_items(id) ON DELETE SET NULL,
            created_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS album_media (
            album_id INTEGER NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
            media_id INTEGER NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
            position INTEGER DEFAULT 0,
            PRIMARY KEY(album_id, media_id)
        );

        CREATE INDEX IF NOT EXISTS idx_album_media_media ON album_media(media_id);
    )SQL";

    Transaction tx(conn);
    Status s = conn.execute(v1_sql);
    if (!s.isOk()) return s;

    s = conn.execute("INSERT INTO schema_version (version) VALUES (1);");
    if (!s.isOk()) return s;

    return tx.commit();
}

Status Schema::applyMigrationV2(Connection& conn) {
    const char* v2_sql = R"SQL(
        ALTER TABLE media_items ADD COLUMN caption TEXT DEFAULT '';
        CREATE INDEX IF NOT EXISTS idx_media_caption ON media_items(caption);
    )SQL";

    Transaction tx(conn);
    Status s = conn.execute(v2_sql);
    if (!s.isOk()) return s;

    s = conn.execute("INSERT INTO schema_version (version) VALUES (2);");
    if (!s.isOk()) return s;

    return tx.commit();
}

Status Schema::applyMigrationV3(Connection& conn) {
    const char* v3_sql = R"SQL(
        ALTER TABLE media_items ADD COLUMN media_type TEXT DEFAULT 'photo';
        ALTER TABLE media_items ADD COLUMN duration REAL DEFAULT 0.0;
        ALTER TABLE media_items ADD COLUMN audio_artist TEXT DEFAULT '';
        ALTER TABLE media_items ADD COLUMN audio_title TEXT DEFAULT '';
        ALTER TABLE media_items ADD COLUMN audio_album TEXT DEFAULT '';
        ALTER TABLE media_items ADD COLUMN audio_genre TEXT DEFAULT '';
        ALTER TABLE media_items ADD COLUMN codec TEXT DEFAULT '';
        ALTER TABLE media_items ADD COLUMN bitrate INTEGER DEFAULT 0;
        ALTER TABLE media_items ADD COLUMN channels INTEGER DEFAULT 0;
        ALTER TABLE media_items ADD COLUMN sample_rate INTEGER DEFAULT 0;

        CREATE INDEX IF NOT EXISTS idx_media_type ON media_items(media_type);
    )SQL";

    Transaction tx(conn);
    Status s = conn.execute(v3_sql);
    if (!s.isOk()) return s;

    s = conn.execute("INSERT INTO schema_version (version) VALUES (3);");
    if (!s.isOk()) return s;

    return tx.commit();
}

Status Schema::applyMigrationV4(Connection& conn) {
    const char* v4_sql = R"SQL(
        UPDATE media_items SET
            media_type = 'video',
            thumb_small = CASE WHEN (thumb_small = '' OR thumb_small IS NULL)
                          THEN substr(content_hash, 1, 2) || '/' || substr(content_hash, 3, 2) || '/' || content_hash || '_256.jpg'
                          ELSE thumb_small END,
            thumb_large = CASE WHEN (thumb_large = '' OR thumb_large IS NULL)
                          THEN substr(content_hash, 1, 2) || '/' || substr(content_hash, 3, 2) || '/' || content_hash || '_1024.jpg'
                          ELSE thumb_large END
        WHERE media_type = 'photo' AND (
            lower(file_name) LIKE '%.mp4' OR
            lower(file_name) LIKE '%.mov' OR
            lower(file_name) LIKE '%.avi' OR
            lower(file_name) LIKE '%.mkv' OR
            lower(file_name) LIKE '%.webm' OR
            lower(file_name) LIKE '%.m4v' OR
            lower(file_name) LIKE '%.mts' OR
            lower(file_name) LIKE '%.m2ts' OR
            lower(file_name) LIKE '%.m2t' OR
            lower(file_name) LIKE '%.mpg' OR
            lower(file_name) LIKE '%.mpeg' OR
            lower(file_name) LIKE '%.wmv' OR
            lower(file_name) LIKE '%.flv' OR
            lower(file_name) LIKE '%.3gp'
        );

        UPDATE media_items SET
            media_type = 'audio',
            thumb_small = CASE WHEN (thumb_small = '' OR thumb_small IS NULL)
                          THEN substr(content_hash, 1, 2) || '/' || substr(content_hash, 3, 2) || '/' || content_hash || '_256.jpg'
                          ELSE thumb_small END,
            thumb_large = CASE WHEN (thumb_large = '' OR thumb_large IS NULL)
                          THEN substr(content_hash, 1, 2) || '/' || substr(content_hash, 3, 2) || '/' || content_hash || '_1024.jpg'
                          ELSE thumb_large END
        WHERE media_type = 'photo' AND (
            lower(file_name) LIKE '%.mp3' OR
            lower(file_name) LIKE '%.wav' OR
            lower(file_name) LIKE '%.flac' OR
            lower(file_name) LIKE '%.ogg' OR
            lower(file_name) LIKE '%.m4a' OR
            lower(file_name) LIKE '%.aac' OR
            lower(file_name) LIKE '%.wma'
        );

        UPDATE media_items SET
            thumb_small = substr(content_hash, 1, 2) || '/' || substr(content_hash, 3, 2) || '/' || content_hash || '_256.jpg',
            thumb_large = substr(content_hash, 1, 2) || '/' || substr(content_hash, 3, 2) || '/' || content_hash || '_1024.jpg'
        WHERE media_type IN ('video', 'audio') AND (thumb_small = '' OR thumb_small IS NULL);
    )SQL";

    Transaction tx(conn);
    Status s = conn.execute(v4_sql);
    if (!s.isOk()) return s;

    s = conn.execute("INSERT INTO schema_version (version) VALUES (4);");
    if (!s.isOk()) return s;

    return tx.commit();
}

Status Schema::applyMigrationV5(Connection& conn) {
    const char* v5_sql = R"SQL(
        CREATE TABLE IF NOT EXISTS face_analysis_jobs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            state TEXT NOT NULL,
            scope TEXT NOT NULL,
            total INTEGER NOT NULL DEFAULT 0,
            processed INTEGER NOT NULL DEFAULT 0,
            skipped INTEGER NOT NULL DEFAULT 0,
            failed INTEGER NOT NULL DEFAULT 0,
            remaining INTEGER NOT NULL DEFAULT 0,
            error TEXT NOT NULL DEFAULT '',
            force INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_face_one_active_job
            ON face_analysis_jobs((1)) WHERE state IN ('running','cancelling');

        CREATE TABLE IF NOT EXISTS face_media_analysis (
            media_id INTEGER PRIMARY KEY REFERENCES media_items(id) ON DELETE CASCADE,
            state TEXT NOT NULL,
            error TEXT NOT NULL DEFAULT '',
            source_hash TEXT NOT NULL DEFAULT '',
            width INTEGER NOT NULL DEFAULT 0,
            height INTEGER NOT NULL DEFAULT 0,
            detector_checksum TEXT NOT NULL DEFAULT '',
            recognizer_checksum TEXT NOT NULL DEFAULT '',
            pipeline_version TEXT NOT NULL DEFAULT '',
            detector_provider TEXT NOT NULL DEFAULT '',
            recognizer_provider TEXT NOT NULL DEFAULT '',
            device TEXT NOT NULL DEFAULT '',
            runtime_version TEXT NOT NULL DEFAULT '',
            fallback_reason TEXT NOT NULL DEFAULT '',
            confidence REAL NOT NULL DEFAULT 0.5,
            nms_threshold REAL NOT NULL DEFAULT 0.4,
            analyzed_at INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS faces (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            media_id INTEGER NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
            x REAL NOT NULL,
            y REAL NOT NULL,
            width REAL NOT NULL,
            height REAL NOT NULL,
            score REAL NOT NULL,
            landmarks TEXT NOT NULL,
            embedding BLOB,
            embedding_size INTEGER NOT NULL DEFAULT 0,
            embedding_error TEXT NOT NULL DEFAULT '',
            person_tag_id INTEGER REFERENCES tags(id) ON DELETE SET NULL,
            dismissed INTEGER NOT NULL DEFAULT 0,
            revision INTEGER NOT NULL DEFAULT 1,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_faces_media ON faces(media_id, id);
        CREATE INDEX IF NOT EXISTS idx_faces_person ON faces(person_tag_id, dismissed);

        CREATE TABLE IF NOT EXISTS face_rejections (
            face_id INTEGER NOT NULL REFERENCES faces(id) ON DELETE CASCADE,
            tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
            rejected_at INTEGER NOT NULL,
            PRIMARY KEY(face_id, tag_id)
        );
        CREATE INDEX IF NOT EXISTS idx_face_rejections_tag ON face_rejections(tag_id);

        CREATE TABLE IF NOT EXISTS media_tag_provenance (
            media_id INTEGER NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
            tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
            manual INTEGER NOT NULL DEFAULT 1,
            PRIMARY KEY(media_id, tag_id)
        );
        INSERT OR IGNORE INTO media_tag_provenance(media_id, tag_id, manual)
            SELECT media_id, tag_id, 1 FROM media_tags;
        CREATE INDEX IF NOT EXISTS idx_media_tag_provenance_tag ON media_tag_provenance(tag_id, manual);
    )SQL";

    Transaction tx(conn);
    Status s = conn.execute(v5_sql);
    if (!s.isOk()) return s;
    s = conn.execute("INSERT INTO schema_version (version) VALUES (5);");
    if (!s.isOk()) return s;
    return tx.commit();
}

Status Schema::applyMigrationV6(Connection& conn) {
    const char* v6_sql = R"SQL(
        CREATE TABLE IF NOT EXISTS face_analysis_job_media (
            job_id INTEGER NOT NULL REFERENCES face_analysis_jobs(id) ON DELETE CASCADE,
            media_id INTEGER NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
            PRIMARY KEY(job_id, media_id)
        );
        CREATE INDEX IF NOT EXISTS idx_face_job_media_media ON face_analysis_job_media(media_id);
    )SQL";

    Transaction tx(conn);
    Status s = conn.execute(v6_sql);
    if (!s.isOk()) return s;
    s = conn.execute("INSERT INTO schema_version (version) VALUES (6);");
    if (!s.isOk()) return s;
    return tx.commit();
}

Status Schema::applyMigrationV7(Connection& conn) {
    const char* v7_sql = R"SQL(
        CREATE TABLE IF NOT EXISTS semantic_models (
            model_id          TEXT PRIMARY KEY,
            revision          TEXT NOT NULL,
            image_model_path  TEXT NOT NULL,
            text_model_path   TEXT NOT NULL,
            vector_dim        INTEGER NOT NULL,
            preprocess_json   TEXT NOT NULL,
            tokenizer_json    TEXT NOT NULL,
            created_at        INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS semantic_index_state (
            media_id       INTEGER PRIMARY KEY REFERENCES media_items(id) ON DELETE CASCADE,
            content_hash   TEXT NOT NULL,
            model_id       TEXT NOT NULL,
            model_revision TEXT NOT NULL,
            preprocess_id  TEXT NOT NULL,
            vector_dim     INTEGER NOT NULL,
            embedding      BLOB,
            indexed_at     INTEGER NOT NULL,
            error_text     TEXT DEFAULT ''
        );

        CREATE INDEX IF NOT EXISTS idx_semantic_state_model
            ON semantic_index_state(model_id, model_revision);

        CREATE TABLE IF NOT EXISTS semantic_jobs (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            state       TEXT NOT NULL,
            scope       TEXT NOT NULL,
            model_id    TEXT NOT NULL DEFAULT '',
            total       INTEGER NOT NULL DEFAULT 0,
            processed   INTEGER NOT NULL DEFAULT 0,
            skipped     INTEGER NOT NULL DEFAULT 0,
            failed      INTEGER NOT NULL DEFAULT 0,
            remaining   INTEGER NOT NULL DEFAULT 0,
            error       TEXT NOT NULL DEFAULT '',
            created_at  INTEGER NOT NULL,
            updated_at  INTEGER NOT NULL
        );

        CREATE UNIQUE INDEX IF NOT EXISTS idx_semantic_one_active_job
            ON semantic_jobs((1)) WHERE state IN ('running','cancelling');
    )SQL";

    Transaction tx(conn);
    Status s = conn.execute(v7_sql);
    if (!s.isOk()) return s;
    s = conn.execute("INSERT INTO schema_version (version) VALUES (7);");
    if (!s.isOk()) return s;
    return tx.commit();
}

static bool columnExists(Connection& conn, const std::string& table, const std::string& column) {
    auto stmtRes = conn.prepare("PRAGMA table_info(" + table + ");");
    if (!stmtRes.isOk()) return false;
    auto stmt = std::move(stmtRes.value());
    while (stmt.step() == StepResult::Row) {
        if (stmt.getString(1) == column) {
            return true;
        }
    }
    return false;
}

Status Schema::applyMigrationV8(Connection& conn) {
    Transaction tx(conn);

    if (!columnExists(conn, "media_tag_provenance", "source")) {
        Status s = conn.execute("ALTER TABLE media_tag_provenance ADD COLUMN source TEXT NOT NULL DEFAULT 'manual';");
        if (!s.isOk()) return s;
    }

    Status s = conn.execute(R"SQL(
        UPDATE media_tag_provenance SET source = 'face' WHERE manual = 0 AND source = 'manual';
        CREATE INDEX IF NOT EXISTS idx_media_tag_provenance_source
            ON media_tag_provenance(source, media_id);
    )SQL");
    if (!s.isOk()) return s;

    if (!columnExists(conn, "semantic_jobs", "kind")) {
        s = conn.execute("ALTER TABLE semantic_jobs ADD COLUMN kind TEXT NOT NULL DEFAULT 'index';");
        if (!s.isOk()) return s;
    }

    const char* v8_sql = R"SQL(
        CREATE INDEX IF NOT EXISTS idx_semantic_jobs_kind ON semantic_jobs(kind, state);

        CREATE TABLE IF NOT EXISTS smart_tag_state (
            media_id         INTEGER PRIMARY KEY REFERENCES media_items(id) ON DELETE CASCADE,
            content_hash     TEXT NOT NULL,
            model_id         TEXT NOT NULL,
            model_revision   TEXT NOT NULL,
            taxonomy_version TEXT NOT NULL,
            label_count      INTEGER NOT NULL DEFAULT 0,
            updated_at       INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_smart_tag_state_lookup ON smart_tag_state(model_id, model_revision, taxonomy_version, content_hash);

        CREATE TABLE IF NOT EXISTS smart_tag_rejections (
            media_id    INTEGER NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
            tag_id      INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
            rejected_at INTEGER NOT NULL,
            PRIMARY KEY(media_id, tag_id)
        );
    )SQL";

    s = conn.execute(v8_sql);
    if (!s.isOk()) return s;
    s = conn.execute("INSERT INTO schema_version (version) VALUES (8);");
    if (!s.isOk()) return s;
    return tx.commit();
}

Status Schema::applyMigrationV9(Connection& conn) {
    // V9 adds a partial index idx_media_content_hash to accelerate exact duplicate scans
    // by skipping empty-hash legacy rows.
    // The existing idx_media_hash from V1 on media_items(content_hash) is retained alongside it
    // so that unbound parameter lookups (e.g. getMediaByHash) remain indexed.
    const char* v9_sql = R"SQL(
        CREATE INDEX IF NOT EXISTS idx_media_content_hash
            ON media_items(content_hash) WHERE content_hash != '';

        CREATE TABLE IF NOT EXISTS duplicate_dismissals (
            media_id_a   INTEGER NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
            media_id_b   INTEGER NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
            dismissed_at INTEGER NOT NULL,
            PRIMARY KEY (media_id_a, media_id_b),
            CHECK (media_id_a < media_id_b)
        );

        CREATE INDEX IF NOT EXISTS idx_dup_dismissals_b
            ON duplicate_dismissals(media_id_b);
    )SQL";

    Transaction tx(conn);
    Status s = conn.execute(v9_sql);
    if (!s.isOk()) return s;
    s = conn.execute("INSERT INTO schema_version (version) VALUES (9);");
    if (!s.isOk()) return s;
    return tx.commit();
}

Status Schema::applyMigrationV10(Connection& conn) {
    Transaction tx(conn);
    if (!tx.isActive()) {
        return Status::databaseError("Failed to start schema migration: " + conn.lastErrorMessage());
    }
    Status s = conn.execute(R"SQL(
        CREATE TABLE IF NOT EXISTS tag_covers (
            tag_id INTEGER PRIMARY KEY,
            media_id INTEGER NOT NULL,
            FOREIGN KEY (media_id, tag_id) REFERENCES media_tags(media_id, tag_id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_tag_covers_media ON tag_covers(media_id);

        CREATE TRIGGER IF NOT EXISTS clear_tag_covers_for_non_photo
        AFTER UPDATE OF media_type ON media_items
        WHEN NEW.media_type IS NOT 'photo' AND OLD.media_type IS 'photo'
        BEGIN
            DELETE FROM tag_covers WHERE media_id = NEW.id;
        END;

        INSERT INTO schema_version (version) VALUES (10);
    )SQL");
    if (!s.isOk()) return s;
    return tx.commit();
}

Status Schema::migrate(Connection& conn) {
    auto verResult = getCurrentVersion(conn);
    if (!verResult.isOk()) {
        return verResult.status();
    }

    int current = verResult.value();
    if (current > CurrentVersion) {
        return Status::databaseError(
            "Database schema version (" + std::to_string(current) +
            ") is newer than supported version (" + std::to_string(CurrentVersion) + ")"
        );
    }
    if (current < 1) {
        IMAGINE_LOG_INFO("Applying database migration v1...");
        Status s = applyMigrationV1(conn);
        if (!s.isOk()) return s;
        current = 1;
    }
    if (current < 2) {
        IMAGINE_LOG_INFO("Applying database migration v2...");
        Status s = applyMigrationV2(conn);
        if (!s.isOk()) return s;
        current = 2;
    }
    if (current < 3) {
        IMAGINE_LOG_INFO("Applying database migration v3...");
        Status s = applyMigrationV3(conn);
        if (!s.isOk()) return s;
        current = 3;
    }
    if (current < 4) {
        IMAGINE_LOG_INFO("Applying database migration v4...");
        Status s = applyMigrationV4(conn);
        if (!s.isOk()) return s;
        current = 4;
    }
    if (current < 5) {
        IMAGINE_LOG_INFO("Applying database migration v5...");
        Status s = applyMigrationV5(conn);
        if (!s.isOk()) return s;
        current = 5;
    }
    if (current < 6) {
        IMAGINE_LOG_INFO("Applying database migration v6...");
        Status s = applyMigrationV6(conn);
        if (!s.isOk()) return s;
        current = 6;
    }
    if (current < 7) {
        IMAGINE_LOG_INFO("Applying database migration v7...");
        Status s = applyMigrationV7(conn);
        if (!s.isOk()) return s;
        current = 7;
    }
    if (current < 8) {
        IMAGINE_LOG_INFO("Applying database migration v8...");
        Status s = applyMigrationV8(conn);
        if (!s.isOk()) return s;
        current = 8;
    }
    if (current < 9) {
        IMAGINE_LOG_INFO("Applying database migration v9...");
        Status s = applyMigrationV9(conn);
        if (!s.isOk()) return s;
        current = 9;
    }
    if (current < 10) {
        IMAGINE_LOG_INFO("Applying database migration v10...");
        Status s = applyMigrationV10(conn);
        if (!s.isOk()) return s;
        current = 10;
    }
    conn.execute("CREATE INDEX IF NOT EXISTS idx_face_rejections_tag ON face_rejections(tag_id);");
    conn.execute("CREATE INDEX IF NOT EXISTS idx_face_job_media_media ON face_analysis_job_media(media_id);");
    conn.execute("CREATE INDEX IF NOT EXISTS idx_media_tag_provenance_source ON media_tag_provenance(source, media_id);");
    conn.execute("CREATE INDEX IF NOT EXISTS idx_semantic_jobs_kind ON semantic_jobs(kind, state);");
    conn.execute("CREATE INDEX IF NOT EXISTS idx_smart_tag_state_lookup ON smart_tag_state(model_id, model_revision, taxonomy_version, content_hash);");

    IMAGINE_LOG_INFO("Database schema up to date at version " + std::to_string(current));
    return Status::ok();
}

} // namespace imagine::db
