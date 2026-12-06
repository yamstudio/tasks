# The Tasks image for union (docs/hosting.md). Build for the host's architecture:
#   podman build --platform linux/arm64 -t localhost/tasks:TAG .
#   podman save --format docker-archive localhost/tasks:TAG | gzip > tasks.tar.gz
# Everything that does not depend on the CPU (the UI, the WebAssembly core, the managed code) is built on the build machine's own
# architecture, so cross-building needs no emulation; only the final runtime layer is the target's.

# --- WebAssembly core: needs the .NET SDK and zsh (scripts/publish-wasm.zsh) ---
FROM --platform=$BUILDPLATFORM mcr.microsoft.com/dotnet/sdk:11.0 AS wasm
RUN apt-get update && apt-get install -y --no-install-recommends zsh && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY Directory.Build.props Directory.Packages.props global.json ./
COPY src/Core src/Core
COPY src/Wasm src/Wasm
COPY scripts/publish-wasm.zsh scripts/
RUN zsh scripts/publish-wasm.zsh

# --- UI: the Svelte app, with the core copied in (the service worker precaches it) ---
FROM --platform=$BUILDPLATFORM docker.io/library/node:24-slim AS ui
WORKDIR /src/src/UI
COPY src/UI/package.json src/UI/package-lock.json ./
RUN npm ci
COPY src/UI ./
COPY src/WebApi/openapi.json ../WebApi/openapi.json
COPY --from=wasm /src/src/Wasm/bin/Release/net11.0-netwasm/publish/browser /wasm
RUN TASKS_WASM_DIR=/wasm node scripts/copy-wasm.mjs && npm run build

# --- API and migrate executable, published for the target architecture ---
FROM --platform=$BUILDPLATFORM mcr.microsoft.com/dotnet/sdk:11.0 AS publish
ARG TARGETARCH
WORKDIR /src
COPY Theseus.slnx Directory.Build.props Directory.Packages.props global.json ./
COPY src/Core src/Core
COPY src/WebApi src/WebApi
COPY src/Migrate src/Migrate
RUN arch="$([ "$TARGETARCH" = amd64 ] && echo x64 || echo "$TARGETARCH")" \
 && dotnet publish src/WebApi -c Release -a "$arch" --no-self-contained -o /out/app \
 && dotnet publish src/Migrate -c Release -a "$arch" --no-self-contained -o /out/migrate

# --- Runtime ---
FROM mcr.microsoft.com/dotnet/aspnet:11.0
WORKDIR /app
COPY --from=publish /out/app /app
COPY --from=publish /out/migrate /migrate
COPY --from=ui /src/src/UI/dist /app/static

# The platform sets APP_SOCKET, APP_DATA, APP_PUBLIC_URL and the PG* variables; the app listens on the socket, so the base image's
# default HTTP port is cleared. The root filesystem is read-only and /tmp is small: no diagnostics socket, no concurrent GC thread.
ENV ASPNETCORE_HTTP_PORTS= \
    DOTNET_EnableDiagnostics=0 \
    DOTNET_gcConcurrent=0 \
    DOTNET_TieredPGO=0

# The descriptor (yamstudio/union docs/APP-CONTRACT.md). The label is the hostname label and the unix user; set it at build time.
ARG UNION_LABEL=tasks
LABEL union.label="$UNION_LABEL" \
      union.port-kind="unix" \
      union.database="postgres" \
      union.health-path="/health" \
      union.migrate='["/migrate/YamStudio.Theseus.Migrate"]' \
      union.public-paths="/manifest.webmanifest,/favicon.svg,/favicon.ico,/apple-touch-icon.png,/logo192.png,/logo512.png,/logo-maskable512.png"

# No USER line on purpose: the platform runs the container with --userns=keep-id, which makes the process the app's own unix user
# (a uid in 20000 to 29999). An image USER can override that on some Podman versions, and the socket and /data would then belong to a
# uid the host side cannot use. The files above are world-readable, so any uid can run the app.
ENTRYPOINT ["/app/YamStudio.Theseus.WebApi"]
