# The dashboard is built first and embedded into the Go binary (web/dist).
FROM node:24.23.0-alpine AS ui
RUN npm install --global pnpm@12.18.0
WORKDIR /src/ui
COPY ui/package.json ui/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY ui ./
RUN pnpm build

FROM golang:1.27.5-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd ./cmd
COPY internal ./internal
COPY web ./web
COPY --from=ui /src/web/dist ./web/dist
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/webrerun ./cmd/webrerun

FROM alpine:3.24
RUN addgroup -S -g 10001 webrerun && adduser -S -D -H -u 10001 -G webrerun webrerun \
    && mkdir -p /var/lib/webrerun/blobs /var/lib/webrerun/spool \
    && chown -R 10001:10001 /var/lib/webrerun
COPY --from=build /out/webrerun /usr/local/bin/webrerun
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/webrerun"]
