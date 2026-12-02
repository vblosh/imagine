#pragma once

#include "imagine/db/connection.hpp"
#include "imagine/common/error.hpp"

namespace imagine::db {

class Schema {
public:
    static constexpr int CurrentVersion = 10;

    static Status migrate(Connection& conn);
    static Result<int> getCurrentVersion(Connection& conn);

private:
    static Status applyMigrationV1(Connection& conn);
    static Status applyMigrationV2(Connection& conn);
    static Status applyMigrationV3(Connection& conn);
    static Status applyMigrationV4(Connection& conn);
    static Status applyMigrationV5(Connection& conn);
    static Status applyMigrationV6(Connection& conn);
    static Status applyMigrationV7(Connection& conn);
    static Status applyMigrationV8(Connection& conn);
    static Status applyMigrationV9(Connection& conn);
    static Status applyMigrationV10(Connection& conn);
};

} // namespace imagine::db
