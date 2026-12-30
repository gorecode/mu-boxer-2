#!/bin/sh
# Run after package:pages. Only embed the staged game, never the source tree.
set -eu
cd "$(dirname "$0")/../../.."
test -f release/pages/release-manifest.json
cp scripts/release/player/launcher*.go release/
cd release
export CGO_ENABLED=0
go test launcher.go launcher_test.go
go vet launcher.go launcher_test.go
GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o MuBoxer2-linux-x64 launcher.go
GOOS=windows GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o MuBoxer2.exe launcher.go
