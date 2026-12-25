param(
    [string]$Version = "v1.0",
    [string]$BuildNumber = "2026.12.24"
)

$ErrorActionPreference = "Stop"
function Assert-LastExit($step) { if ($LASTEXITCODE -ne 0) { throw "$step failed with exit code $LASTEXITCODE" } }

Write-Host "=== Building Project-Rv1-1.0 ($Version | Build $BuildNumber) ===" -ForegroundColor Cyan

# 1. Rust workspace (Release)
cargo build --release --workspace
Assert-LastExit "cargo build"

# 2. .NET 10 Backport Studio
dotnet publish project-r-backporter/project-r-backporter.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -p:DebugType=none -p:DebugSymbols=false -o dist/backporter
Assert-LastExit "dotnet publish"

# 3. C++20 GameServer DLL (/MT static runtime)
msbuild project-r-gameserver/project-r-gameserver.sln /p:Configuration=Release /p:Platform=x64
Assert-LastExit "msbuild"

# 4. Web Portal static bundle
npm run build
Assert-LastExit "npm run build"

# 5. Stage release package
if (Test-Path "release_pkg") { Remove-Item -Recurse -Force "release_pkg" }
New-Item -ItemType Directory -Path "release_pkg/ProjectR_Data" -Force | Out-Null
New-Item -ItemType Directory -Path "release_pkg/portal" -Force | Out-Null

Copy-Item "target/release/ProjectR-Launcher.exe" "release_pkg/"
Copy-Item "target/release/ProjectR-Backend.exe" "release_pkg/"
Copy-Item "target/release/ProjectR_Hook.dll" "release_pkg/"
Copy-Item "target/release/ProjectR-Bot.exe" "release_pkg/"
Copy-Item "project-r-gameserver/x64/Release/ProjectR_GS.dll" "release_pkg/"
Copy-Item -Recurse "dist/backporter/*" "release_pkg/"
if (Test-Path "dist/index.html") {
    Copy-Item -Recurse "dist/*" "release_pkg/portal/" -Exclude "backporter"
}
Copy-Item "ProjectR.example.toml" "release_pkg/ProjectR.toml"
Copy-Item "eras.toml" "release_pkg/"
Copy-Item "installers/Install-ProjectR.bat" "release_pkg/"
Copy-Item "LICENSE", "DISCLAIMER.md", "THIRD_PARTY_NOTICES.md" "release_pkg/"
Copy-Item "README.md" "release_pkg/"
Copy-Item "TROUBLESHOOTING.md" "release_pkg/"
if (Test-Path "LAUNCH_ANNOUNCEMENT.md") {
    Copy-Item "LAUNCH_ANNOUNCEMENT.md" "release_pkg/"
}

# 6. Generate SHA-256 checksums for clean-machine verification
Get-ChildItem -Path "release_pkg" -File | ForEach-Object {
    $hash = (Get-FileHash -Path $_.FullName -Algorithm SHA256).Hash
    "$hash  $($_.Name)"
} | Out-File -FilePath "release_pkg/SHA256SUMS.txt" -Encoding utf8

# 7. Zip final artifact
# The launcher's updater looks for this exact asset name.
$zipName = "ProjectR-Windows-x64.zip"
if (Test-Path $zipName) { Remove-Item -Force $zipName }
Compress-Archive -Path "release_pkg/*" -DestinationPath $zipName -Force

Write-Host "[OK] Created $zipName for release $Version (Build $BuildNumber)" -ForegroundColor Green
Write-Host "[OK] SHA-256 hashes written to release_pkg/SHA256SUMS.txt" -ForegroundColor Green
