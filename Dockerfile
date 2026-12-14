FROM node:24.23.0-bookworm-slim AS frontend
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web ./web
RUN npm run build

FROM golang:1.26.12-bookworm AS backend
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd ./cmd
COPY internal ./internal
COPY --from=frontend /src/internal/site/bundle ./internal/site/bundle
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/kuruma ./cmd/kuruma

FROM debian:bookworm-slim
ARG WITH_QUIZ=0
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
    && if [ "$WITH_QUIZ" = 1 ]; then apt-get install -y --no-install-recommends chromium chromium-sandbox fonts-liberation; fi \
    && rm -rf /var/lib/apt/lists/*
COPY --from=backend /out/kuruma /usr/local/bin/kuruma
USER 11001:11001
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/kuruma"]
