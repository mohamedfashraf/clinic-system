// swift-tools-version: 6.0

import PackageDescription

// Clinic Manager for iPhone and iPad. Built with xtool (see ../README.md).
// CNative/sqlite3.c and Sources/ClinicManager/Web are copied in by ../build.sh (not in git).
let sqliteDefines: [CSetting] = [
    "HAVE_INT16_T=1", "HAVE_INT32_T=1", "HAVE_INT8_T=1", "HAVE_STDINT_H=1", "HAVE_UINT16_T=1", "HAVE_UINT32_T=1", "HAVE_UINT8_T=1",
    "HAVE_USLEEP=1",
    "SQLITE_DEFAULT_CACHE_SIZE=-16000", "SQLITE_DEFAULT_FOREIGN_KEYS=1", "SQLITE_DEFAULT_MEMSTATUS=0", "SQLITE_DEFAULT_WAL_SYNCHRONOUS=1",
    "SQLITE_DQS=0", "SQLITE_ENABLE_COLUMN_METADATA", "SQLITE_ENABLE_DBSTAT_VTAB", "SQLITE_ENABLE_DESERIALIZE", "SQLITE_ENABLE_FTS3",
    "SQLITE_ENABLE_FTS3_PARENTHESIS", "SQLITE_ENABLE_FTS4", "SQLITE_ENABLE_FTS5", "SQLITE_ENABLE_GEOPOLY", "SQLITE_ENABLE_JSON1",
    "SQLITE_ENABLE_MATH_FUNCTIONS", "SQLITE_ENABLE_PERCENTILE", "SQLITE_ENABLE_RTREE", "SQLITE_ENABLE_STAT4",
    "SQLITE_ENABLE_UPDATE_DELETE_LIMIT", "SQLITE_LIKE_DOESNT_MATCH_BLOBS", "SQLITE_OMIT_DEPRECATED", "SQLITE_OMIT_PROGRESS_CALLBACK",
    "SQLITE_OMIT_SHARED_CACHE", "SQLITE_OMIT_TCL_VARIABLE", "SQLITE_SOUNDEX", "SQLITE_THREADSAFE=2", "SQLITE_TRACE_SIZE_LIMIT=32",
    "SQLITE_USER_AUTHENTICATION=0", "SQLITE_USE_URI=0",
].map { d -> CSetting in
    let p = d.split(separator: "=", maxSplits: 1).map(String.init)
    return p.count == 2 ? .define(p[0], to: p[1]) : .define(p[0])
}

let package = Package(
    name: "ClinicManager",
    platforms: [
        .iOS(.v17),
        .macOS(.v14),
    ],
    products: [
        // An xtool project should contain exactly one library product, representing the main app.
        .library(name: "ClinicManager", targets: ["ClinicManager"]),
    ],
    targets: [
        .target(
            name: "CNative",
            cSettings: sqliteDefines + [.unsafeFlags(["-w", "-O2"])],
            linkerSettings: [.linkedLibrary("z")]
        ),
        .target(
            name: "ClinicManager",
            dependencies: ["CNative"],
            resources: [.copy("Web")],
            // The engine runs on its own queue and UIKit on the main one, handed over by hand: Swift 5 checking.
            swiftSettings: [.swiftLanguageMode(.v5)],
            // An ad-hoc signature, like every distributed .ipa: SideStore refuses a completely unsigned app
            // (with a misleading "certificate was revoked" message) and replaces this signature with its own.
            linkerSettings: [.unsafeFlags(["-Xlinker", "-adhoc_codesign"])]
        ),
    ]
)
